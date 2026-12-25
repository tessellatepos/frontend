import type { APIRequestContext, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import {
    addToCart,
    adminHttp,
    createCardDevice,
    createOrder,
    catalogFor,
    localLocationId,
    openTill,
    receiptOrderId,
    removeDevice,
    startCheckout,
    type DeviceRow,
    type WireOrder,
} from "./helpers/pos.ts";

// FLOWS.md section 9 (TERM) and 10 (MR). There are no Square credentials
// here, so these run against the `local` provider, which completes a card
// payment on request: the till UI, the polling and the bridge protocol are the
// real ones; the Square hardware is the part that is missing. A paired
// Terminal / Mobile Reader device (not a LOCAL till) is what makes the
// storefront offer the card buttons.

let http: APIRequestContext;
let terminal: DeviceRow;
let reader: DeviceRow;

test.beforeAll(async () => {
    http = await adminHttp();
    terminal = await createCardDevice(http, "TERMINAL");
    reader = await createCardDevice(http, "MOBILE_READER");
});

test.afterAll(async () => {
    await removeDevice(http, terminal.id);
    await removeDevice(http, reader.id);
    await http.dispose();
});

/** Coke + Mr. Noodles ($3.00) on the given device, at checkout. */
async function checkoutThreeDollars(page: Page, device: DeviceRow) {
    await openTill(page, device.id);
    await addToCart(page, "Coke");
    await addToCart(page, "Mr. Noodles");
    await startCheckout(page);
    await expect(page.getByText("Select payment method")).toBeVisible();
}

test.describe("Terminal tender (local provider stub)", () => {
    test("[TERM-1] choosing Card - Terminal starts a checkout and pays the order", async ({
        page,
    }) => {
        await checkoutThreeDollars(page, terminal);
        const started = page.waitForRequest(
            (r) =>
                /\/orders\/[^/]+\/checkout$/.test(r.url()) &&
                r.method() === "POST",
        );
        await page.getByRole("button", { name: "Card — Terminal" }).click();
        const request = await started;
        expect(request.postDataJSON()).toEqual({ deviceId: terminal.id });

        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        await expect(
            page.getByRole("heading", { name: "Order Confirmed" }),
        ).toBeVisible();
    });

    test("[TERM-1] the till shows Waiting for Terminal while the checkout is pending", async ({
        page,
    }) => {
        await checkoutThreeDollars(page, terminal);
        // The terminal has not been tapped yet: every poll says PENDING.
        await page.route("**/api/v1/orders/*/checkout", async (route) => {
            if (route.request().method() !== "POST") return route.fallback();
            await route.fulfill({
                json: { checkoutId: "co-pending", status: "PENDING" },
            });
        });
        await page.route("**/checkout/co-pending", (route) =>
            route.fulfill({ json: { status: "PENDING" } }),
        );
        await page.getByRole("button", { name: "Card — Terminal" }).click();
        await expect(page.getByText("Waiting for Terminal…")).toBeVisible();
        await expect(page).toHaveURL(/\/storefront\/cart$/);
    });

    test("[TERM-2] polling sees the payment complete and opens the receipt", async ({
        page,
    }) => {
        await checkoutThreeDollars(page, terminal);
        // The real backend takes the payment, but the answer to the first call
        // says "pending" so the till has to find out by polling.
        await page.route("**/api/v1/orders/*/checkout", async (route) => {
            if (route.request().method() !== "POST") return route.fallback();
            const real = await route.fetch();
            const body = (await real.json()) as { checkoutId: string };
            await route.fulfill({
                json: { checkoutId: body.checkoutId, status: "PENDING" },
            });
        });
        const polled = page.waitForResponse(
            (r) =>
                /\/orders\/[^/]+\/checkout\/[^/]+$/.test(r.url()) &&
                r.request().method() === "GET",
        );
        await page.getByRole("button", { name: "Card — Terminal" }).click();
        const status = (await (await polled).json()) as { status: string };
        expect(status.status).toBe("COMPLETED");

        await expect(page).toHaveURL(/\/storefront\/receipt$/, {
            timeout: 10_000,
        });
        await expect(
            page.getByText("Payment method", { exact: true }).locator(".."),
        ).toContainText("Card — Terminal");
        // A card sale has no change line.
        await expect(page.getByText("Change due")).toHaveCount(0);
    });

    test("[TERM-3] a cancelled terminal checkout shows the reason and offers a retry", async ({
        page,
    }) => {
        await checkoutThreeDollars(page, terminal);
        await page.route("**/api/v1/orders/*/checkout", async (route) => {
            if (route.request().method() !== "POST") return route.fallback();
            await route.fulfill({
                json: { checkoutId: "co-cancel", status: "PENDING" },
            });
        });
        await page.route("**/checkout/co-cancel", (route) =>
            route.fulfill({ json: { status: "CANCELED" } }),
        );
        await page.getByRole("button", { name: "Card — Terminal" }).click();
        await expect(
            page.getByText("Terminal checkout was canceled"),
        ).toBeVisible();
        await page.getByRole("button", { name: "Try again" }).click();
        await expect(page.getByText("Select payment method")).toBeVisible();
    });

    test("[TERM-4] an unreachable terminal is reported and can be retried", async ({
        page,
    }) => {
        await checkoutThreeDollars(page, terminal);
        await page.route("**/api/v1/orders/*/checkout", async (route) => {
            if (route.request().method() !== "POST") return route.fallback();
            await route.abort("connectionrefused");
        });
        await page.getByRole("button", { name: "Card — Terminal" }).click();
        await expect(
            page.getByText("Could not reach the Terminal device"),
        ).toBeVisible();
        await expect(
            page.getByRole("button", { name: "Try again" }),
        ).toBeVisible();
    });

    test("[TERM-4] losing contact while polling is reported", async ({
        page,
    }) => {
        await checkoutThreeDollars(page, terminal);
        await page.route("**/api/v1/orders/*/checkout", async (route) => {
            if (route.request().method() !== "POST") return route.fallback();
            await route.fulfill({
                json: { checkoutId: "co-lost", status: "PENDING" },
            });
        });
        await page.route("**/checkout/co-lost", (route) =>
            route.fulfill({ status: 502, json: { message: "bad gateway" } }),
        );
        await page.getByRole("button", { name: "Card — Terminal" }).click();
        await expect(
            page.getByText("Lost contact with the Terminal — try again"),
        ).toBeVisible();
    });

    test("[TERM-5] the card buttons are hidden on a LOCAL till", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await startCheckout(page);
        await expect(
            page.getByRole("button", { name: "Cash", exact: true }),
        ).toBeVisible();
        await expect(
            page.getByRole("button", { name: "Card — Terminal" }),
        ).toHaveCount(0);
        await expect(
            page.getByRole("button", { name: "Card — Mobile Reader" }),
        ).toHaveCount(0);
    });

    test("[TERM-5] a paired Terminal till offers all three tenders", async ({
        page,
    }) => {
        await checkoutThreeDollars(page, terminal);
        await expect(
            page.getByRole("button", { name: "Cash", exact: true }),
        ).toBeVisible();
        await expect(
            page.getByRole("button", { name: "Card — Terminal" }),
        ).toBeVisible();
        await expect(
            page.getByRole("button", { name: "Card — Mobile Reader" }),
        ).toBeVisible();
    });

    test("[TERM-6] a LOCAL till is refused a terminal checkout by the API", async ({
        till,
    }) => {
        const locationId = till.squareLocation!;
        const items = await catalogFor(http, locationId);
        const order = await createOrder(http, {
            deviceId: till.id,
            locationId,
            variationIds: [items[0].variations[0].itemId],
        });
        const res = await http.post(`/api/v1/orders/${order.id}/checkout`, {
            data: { deviceId: till.id },
        });
        expect(res.status()).toBe(400);
        expect((await res.json()).message).toBe("Local tills take cash only");
        // Nothing was paid.
        const after = (await (
            await http.get(`/api/v1/orders/${order.id}`)
        ).json()) as WireOrder;
        expect(after.state).toBe("OPEN");
    });

    test("[TERM-7] the checkout status endpoint reports a checkout's status", async () => {
        const locationId = await localLocationId(http);
        const items = await catalogFor(http, locationId);
        const order = await createOrder(http, {
            deviceId: terminal.id,
            locationId,
            variationIds: [items[0].variations[0].itemId],
        });
        const started = await http.post(`/api/v1/orders/${order.id}/checkout`, {
            data: { deviceId: terminal.id },
        });
        expect(started.ok(), await started.text()).toBeTruthy();
        const { checkoutId, status } = (await started.json()) as {
            checkoutId: string;
            status: string;
        };
        expect(status).toBe("COMPLETED");
        const polled = await http.get(
            `/api/v1/orders/${order.id}/checkout/${checkoutId}`,
        );
        expect(polled.status()).toBe(200);
        const body = (await polled.json()) as {
            status: string;
            order: WireOrder;
        };
        expect(body.status).toBe("COMPLETED");
        expect(body.order.state).toBe("COMPLETED");
        // Paying the same order a second time is a conflict, not a duplicate.
        const again = await http.post(`/api/v1/orders/${order.id}/checkout`, {
            data: { deviceId: terminal.id },
        });
        expect(again.ok()).toBeFalsy();
    });
});

/** Fakes the React Native WebView bridge and records what the till posts. */
async function installBridge(page: Page) {
    await page.addInitScript(() => {
        const w = window as unknown as {
            __posted: string[];
            ReactNativeWebView: { postMessage: (m: string) => void };
        };
        w.__posted = [];
        w.ReactNativeWebView = {
            postMessage: (m: string) => void w.__posted.push(m),
        };
    });
}

const posted = (page: Page) =>
    page.evaluate(() => (window as unknown as { __posted: string[] }).__posted);

/** What the mobile app does when the reader finishes (same-origin message). */
async function sendFromApp(page: Page, message: unknown) {
    await page.evaluate((m) => {
        window.postMessage(JSON.stringify(m), window.location.origin);
    }, message);
}

test.describe("Mobile reader tender (bridge)", () => {
    test("[MR-1] outside the mobile app the reader button reports a missing bridge", async ({
        page,
    }) => {
        await checkoutThreeDollars(page, reader);
        await page
            .getByRole("button", { name: "Card — Mobile Reader" })
            .click();
        await expect(
            page.getByText(/Mobile reader bridge not available/),
        ).toBeVisible();
        await page.getByRole("button", { name: "Try again" }).click();
        await expect(page.getByText("Select payment method")).toBeVisible();
    });

    test("[MR-2] the till posts START_PAYMENT to the app and waits", async ({
        page,
    }) => {
        await installBridge(page);
        await checkoutThreeDollars(page, reader);
        await page
            .getByRole("button", { name: "Card — Mobile Reader" })
            .click();
        await expect(
            page.getByText("Waiting for Mobile Reader…"),
        ).toBeVisible();
        const messages = (await posted(page)).map((m) => JSON.parse(m));
        expect(messages).toHaveLength(1);
        expect(messages[0]).toMatchObject({
            type: "START_PAYMENT",
            amount: "300",
        });
        expect(typeof messages[0].orderId).toBe("string");
    });

    test("[MR-3] PAYMENT_RESULT confirms the order and opens the receipt", async ({
        page,
    }) => {
        await installBridge(page);
        await checkoutThreeDollars(page, reader);
        await page
            .getByRole("button", { name: "Card — Mobile Reader" })
            .click();
        await expect(
            page.getByText("Waiting for Mobile Reader…"),
        ).toBeVisible();
        const orderId = JSON.parse((await posted(page))[0]).orderId as string;

        const confirmed = page.waitForRequest((r) =>
            r.url().endsWith(`/orders/${orderId}/pay-mobile-reader`),
        );
        await sendFromApp(page, {
            type: "PAYMENT_RESULT",
            paymentId: "sandbox-payment-1",
        });
        expect((await confirmed).postDataJSON()).toEqual({
            paymentId: "sandbox-payment-1",
            deviceId: reader.id,
        });

        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        await expect(
            page.getByText("Payment method", { exact: true }).locator(".."),
        ).toContainText("Card — Mobile Reader");
        expect(await receiptOrderId(page)).toBe(orderId);
        const order = (await (
            await http.get(`/api/v1/orders/${orderId}`)
        ).json()) as WireOrder;
        expect(order.state).toBe("COMPLETED");
        expect(order.tenders![0].type).toBe("CARD");
    });

    test("[audit] approval after native retry reaches receipt", async ({
        page,
    }) => {
        await installBridge(page);
        await checkoutThreeDollars(page, reader);
        await page
            .getByRole("button", { name: "Card — Mobile Reader" })
            .click();
        await expect(
            page.getByText("Waiting for Mobile Reader…"),
        ).toBeVisible();
        const orderId = JSON.parse((await posted(page))[0]).orderId;
        await sendFromApp(page, {
            type: "PAYMENT_FAILED",
            orderId,
            reason: "Card declined",
        });
        await expect(page.getByText("Card declined")).toBeVisible();
        await sendFromApp(page, {
            type: "PAYMENT_RESULT",
            orderId,
            paymentId: "sandbox-payment-1",
        });
        await expect(page).toHaveURL(/\/storefront\/receipt$/);
    });

    test("a late reader approval interrupts cash and can be confirmed", async ({
        page,
    }) => {
        await installBridge(page);
        await checkoutThreeDollars(page, reader);
        await page
            .getByRole("button", { name: "Card — Mobile Reader" })
            .click();
        const orderId = JSON.parse((await posted(page))[0]).orderId;
        await sendFromApp(page, {
            type: "PAYMENT_FAILED",
            orderId,
            reason: "Card declined",
        });
        await expect(page.getByText("Card declined")).toBeVisible();
        await page.getByRole("button", { name: "Try again" }).click();
        await expect(page.getByText("Select payment method")).toBeVisible();
        await page.getByRole("button", { name: "Cash", exact: true }).click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await sendFromApp(page, {
            type: "PAYMENT_RESULT",
            orderId,
            paymentId: "sandbox-payment-2",
        });
        await expect(page.getByText(/sandbox-payment-2/)).toBeVisible();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await page
            .getByRole("button", { name: "Confirm reader payment" })
            .click();
        await expect(page).toHaveURL(/\/storefront\/receipt$/);
    });

    test("checking Square after a timeout keeps the same order open for a late approval", async ({
        page,
    }) => {
        await installBridge(page);
        await checkoutThreeDollars(page, reader);
        await page
            .getByRole("button", { name: "Card — Mobile Reader" })
            .click();
        const orderId = JSON.parse((await posted(page))[0]).orderId;
        await sendFromApp(page, {
            type: "PAYMENT_FAILED",
            unknown: true,
            orderId,
            reason: "Payment status unknown. Check Square before charging again.",
        });
        await expect(page.getByText(/this order.*\$3\.00/)).toBeVisible();
        await page
            .getByRole("button", {
                name: "No charge in Square, choose another method",
            })
            .click();
        await page.getByRole("button", { name: "Cash", exact: true }).click();
        await expect(page.getByRole("dialog")).toBeVisible();
        await sendFromApp(page, {
            type: "PAYMENT_RESULT",
            orderId,
            paymentId: "sandbox-late",
        });
        await expect(page.getByText(/sandbox-late/)).toBeVisible();
        await expect(page.getByRole("dialog")).toHaveCount(0);
        await page
            .getByRole("button", { name: "Confirm reader payment" })
            .click();
        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        expect(await receiptOrderId(page)).toBe(orderId);
    });

    test("a lost confirmation response is recovered by repeating the same confirmation", async ({
        page,
    }) => {
        await installBridge(page);
        await checkoutThreeDollars(page, reader);
        await page
            .getByRole("button", { name: "Card — Mobile Reader" })
            .click();
        const orderId = JSON.parse((await posted(page))[0]).orderId;
        let requests = 0;
        await page.route("**/pay-mobile-reader", async (route) => {
            requests++;
            if (requests > 1) return route.continue();
            // The backend records the payment but the response never arrives.
            const result = await route.fetch();
            expect(result.ok()).toBeTruthy();
            await route.abort();
        });
        await sendFromApp(page, {
            type: "PAYMENT_RESULT",
            orderId,
            paymentId: "sandbox-payment-3",
        });
        await page.getByRole("button", { name: "Retry confirmation" }).click();
        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        // The first POST was recorded; the repeat is answered with that order.
        expect(requests).toBe(2);
        expect(await posted(page)).toHaveLength(1);
        const order = (await (
            await http.get(`/api/v1/orders/${await receiptOrderId(page)}`)
        ).json()) as WireOrder;
        expect(order.tenders).toHaveLength(1);
    });

    test("a 409 for a canceled order shows the backend reason and no retry", async ({
        page,
    }) => {
        await installBridge(page);
        await checkoutThreeDollars(page, reader);
        await page
            .getByRole("button", { name: "Card — Mobile Reader" })
            .click();
        const orderId = JSON.parse((await posted(page))[0]).orderId as string;
        // Cancellation is a gateway-only route; answer as the backend does.
        await page.route("**/pay-mobile-reader", (route) =>
            route.fulfill({
                status: 409,
                json: { message: "Order is canceled" },
            }),
        );
        await sendFromApp(page, {
            type: "PAYMENT_RESULT",
            orderId,
            paymentId: "sandbox-canceled",
        });
        await expect(page.getByText("Order is canceled")).toBeVisible();
        await expect(page.getByText(/sandbox-canceled/)).toBeVisible();
        await expect(page.getByText(/Do not charge again/)).toBeVisible();
        await expect(
            page.getByRole("button", { name: /Retry confirmation/ }),
        ).toHaveCount(0);
        await expect(
            page.getByText(/Another payment was recorded/),
        ).toHaveCount(0);
    });

    test("an order paid with another payment shows the backend reason and no retry", async ({
        page,
    }) => {
        await installBridge(page);
        await checkoutThreeDollars(page, reader);
        await page
            .getByRole("button", { name: "Card — Mobile Reader" })
            .click();
        const orderId = JSON.parse((await posted(page))[0]).orderId as string;
        const other = await http.post(
            `/api/v1/orders/${orderId}/pay-mobile-reader`,
            { data: { paymentId: "sandbox-first", deviceId: reader.id } },
        );
        expect(other.ok()).toBeTruthy();
        await sendFromApp(page, {
            type: "PAYMENT_RESULT",
            orderId,
            paymentId: "sandbox-second",
        });
        await expect(
            page.getByText("Order is already paid with another payment"),
        ).toBeVisible();
        await expect(page.getByText(/sandbox-second/)).toBeVisible();
        await expect(
            page.getByRole("button", { name: /Retry confirmation/ }),
        ).toHaveCount(0);
    });

    test("[MR-4] PAYMENT_FAILED shows the reason and Try again returns to the methods", async ({
        page,
    }) => {
        await installBridge(page);
        await checkoutThreeDollars(page, reader);
        await page
            .getByRole("button", { name: "Card — Mobile Reader" })
            .click();
        await expect(
            page.getByText("Waiting for Mobile Reader…"),
        ).toBeVisible();
        await sendFromApp(page, {
            type: "PAYMENT_FAILED",
            reason: "Card declined",
        });
        await expect(page.getByText("Card declined")).toBeVisible();
        await page.getByRole("button", { name: "Try again" }).click();
        await expect(page.getByText("Select payment method")).toBeVisible();
    });

    // react-native-webview answers with a synthetic MessageEvent whose origin
    // is "": on `document` on Android, on `window` on iOS. The till has to
    // accept both (fix for the Android bridge found by M1).
    for (const target of ["document", "window"] as const) {
        test(`[MR-3] the app's PAYMENT_RESULT with an empty origin on ${target} confirms the order`, async ({
            page,
        }) => {
            await installBridge(page);
            await checkoutThreeDollars(page, reader);
            await page
                .getByRole("button", { name: "Card — Mobile Reader" })
                .click();
            await expect(
                page.getByText("Waiting for Mobile Reader…"),
            ).toBeVisible();
            const orderId = JSON.parse((await posted(page))[0])
                .orderId as string;
            const confirmed = page.waitForRequest((r) =>
                r.url().endsWith(`/orders/${orderId}/pay-mobile-reader`),
            );
            await page.evaluate(
                ([where, id]) => {
                    const event = new MessageEvent("message", {
                        origin: "",
                        data: JSON.stringify({
                            type: "PAYMENT_RESULT",
                            orderId: id,
                            paymentId: "android-payment-1",
                        }),
                    });
                    (where === "document" ? document : window).dispatchEvent(
                        event,
                    );
                },
                [target, orderId],
            );
            expect((await confirmed).postDataJSON()).toEqual({
                paymentId: "android-payment-1",
                deviceId: reader.id,
            });
            await expect(page).toHaveURL(/\/storefront\/receipt$/);
            expect(await receiptOrderId(page)).toBe(orderId);
        });
    }

    test("[MR-4] the app's PAYMENT_FAILED with an empty origin on document shows the reason", async ({
        page,
    }) => {
        await installBridge(page);
        await checkoutThreeDollars(page, reader);
        await page
            .getByRole("button", { name: "Card — Mobile Reader" })
            .click();
        await expect(
            page.getByText("Waiting for Mobile Reader…"),
        ).toBeVisible();
        const orderId = JSON.parse((await posted(page))[0]).orderId as string;
        await page.evaluate((id) => {
            document.dispatchEvent(
                new MessageEvent("message", {
                    origin: "",
                    data: JSON.stringify({
                        type: "PAYMENT_FAILED",
                        orderId: id,
                        reason: "Reader timed out",
                    }),
                }),
            );
        }, orderId);
        await expect(page.getByText("Reader timed out")).toBeVisible();
        await expect(page.getByText("Waiting for Mobile Reader…")).toHaveCount(
            0,
        );
    });

    test("[MR-5] an empty origin outside the app, a sandboxed frame and another order's reply are ignored", async ({
        page,
    }) => {
        await installBridge(page);
        await checkoutThreeDollars(page, reader);
        await page
            .getByRole("button", { name: "Card — Mobile Reader" })
            .click();
        await expect(
            page.getByText("Waiting for Mobile Reader…"),
        ).toBeVisible();
        const orderId = JSON.parse((await posted(page))[0]).orderId as string;
        let confirmCalls = 0;
        page.on("request", (r) => {
            if (r.url().includes("/pay-mobile-reader")) confirmCalls++;
        });

        // A reply for some other order.
        await page.evaluate(() => {
            document.dispatchEvent(
                new MessageEvent("message", {
                    origin: "",
                    data: JSON.stringify({
                        type: "PAYMENT_RESULT",
                        orderId: "another-order",
                        paymentId: "late",
                    }),
                }),
            );
        });
        // A sandboxed frame has an opaque ("null") origin, never "".
        await page.evaluate((id) => {
            const frame = document.createElement("iframe");
            frame.setAttribute("sandbox", "allow-scripts");
            frame.srcdoc =
                '<script>parent.postMessage(JSON.stringify({type:"PAYMENT_RESULT",orderId:"' +
                id +
                '",paymentId:"from-frame"}),"*")</' +
                "script>";
            document.body.appendChild(frame);
        }, orderId);
        // An empty origin is only believed inside the POS app's WebView.
        await page.evaluate((id) => {
            delete (window as unknown as { ReactNativeWebView?: unknown })
                .ReactNativeWebView;
            document.dispatchEvent(
                new MessageEvent("message", {
                    origin: "",
                    data: JSON.stringify({
                        type: "PAYMENT_RESULT",
                        orderId: id,
                        paymentId: "no-bridge",
                    }),
                }),
            );
        }, orderId);
        await page.waitForTimeout(700);
        expect(confirmCalls).toBe(0);
        await expect(
            page.getByText("Waiting for Mobile Reader…"),
        ).toBeVisible();
    });

    test("[MR-5] messages from another origin are ignored", async ({
        page,
    }) => {
        await installBridge(page);
        await checkoutThreeDollars(page, reader);
        await page
            .getByRole("button", { name: "Card — Mobile Reader" })
            .click();
        await expect(
            page.getByText("Waiting for Mobile Reader…"),
        ).toBeVisible();
        let confirmCalls = 0;
        page.on("request", (r) => {
            if (r.url().includes("/pay-mobile-reader")) confirmCalls++;
        });
        await page.evaluate(() => {
            window.dispatchEvent(
                new MessageEvent("message", {
                    origin: "https://evil.example",
                    data: JSON.stringify({
                        type: "PAYMENT_RESULT",
                        paymentId: "forged",
                    }),
                }),
            );
            window.dispatchEvent(
                new MessageEvent("message", {
                    origin: "https://evil.example",
                    data: JSON.stringify({
                        type: "PAYMENT_FAILED",
                        reason: "forged failure",
                    }),
                }),
            );
        });
        await page.waitForTimeout(500);
        expect(confirmCalls).toBe(0);
        await expect(
            page.getByText("Waiting for Mobile Reader…"),
        ).toBeVisible();
        await expect(page.getByText("forged failure")).toHaveCount(0);
        // Garbage from the right origin is ignored as well.
        await page.evaluate(() =>
            window.postMessage("not json", window.location.origin),
        );
        await expect(
            page.getByText("Waiting for Mobile Reader…"),
        ).toBeVisible();
    });

    test("[MR-6] the backend refuses a missing payment id and a LOCAL till", async ({
        till,
    }) => {
        const locationId = till.squareLocation!;
        const items = await catalogFor(http, locationId);
        const order = await createOrder(http, {
            deviceId: reader.id,
            locationId,
            variationIds: [items[0].variations[0].itemId],
        });
        const missing = await http.post(
            `/api/v1/orders/${order.id}/pay-mobile-reader`,
            { data: { deviceId: reader.id } },
        );
        expect(missing.status()).toBe(400);
        expect((await missing.json()).message).toBe("Missing paymentId");

        const local = await http.post(
            `/api/v1/orders/${order.id}/pay-mobile-reader`,
            { data: { paymentId: "p1", deviceId: till.id } },
        );
        expect(local.status()).toBe(400);
        expect((await local.json()).message).toBe("Local tills take cash only");
        const after = (await (
            await http.get(`/api/v1/orders/${order.id}`)
        ).json()) as WireOrder;
        expect(after.state).toBe("OPEN");
    });
});
