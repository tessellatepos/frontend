import { readFileSync } from "node:fs";
import { expect, test } from "./fixtures.ts";
import {
    addToCart,
    checkoutTotalCents,
    openTill,
    payCashInDialog,
    receiptOrderId,
    removeDevice,
    startCheckout,
    subtotal,
    uniq,
    type WireOrder,
} from "./helpers/pos.ts";
import { pairDevice } from "./helpers/eb.ts";

// FLOWS.md sections 7 (CHK), 8 (CASH) and 11 (RCP): create the order from the
// cart, pay it in cash on the seeded LOCAL till, read the receipt.

/** Adds Coke + Lays Chips ($1.00 each) and opens checkout. Total $2.00. */
async function checkoutTwoDollars(
    page: import("@playwright/test").Page,
    tillId: string,
) {
    await openTill(page, tillId);
    await addToCart(page, "Coke");
    await addToCart(page, "Lays Chips");
    await startCheckout(page);
    await expect(page.getByText("Creating order…")).toHaveCount(0);
    await expect(
        page.getByRole("button", { name: "Cash", exact: true }),
    ).toBeVisible();
}

test.describe("checkout: creating the order", () => {
    test("[CHK-1] Checkout creates the order and shows the summary and payment panel", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await addToCart(page, "Mr. Noodles");
        const created = page.waitForRequest(
            (r) =>
                r.url().endsWith("/api/v1/orders/create") &&
                r.method() === "POST",
        );
        await page.getByRole("button", { name: "Checkout" }).click();
        const body = (await (await created).postDataJSON()) as {
            source: { name: string };
            locationId: string;
            lineItems: unknown[];
        };
        // The till's id travels in the order source.
        expect(body.source.name).toBe(
            `Tessellate POS - From Device:${till.id}`,
        );
        expect(body.lineItems).toHaveLength(2);

        await expect(page.getByText("Select payment method")).toBeVisible();
        // Read-only quantities: no +/- buttons on the checkout page.
        await expect(page.getByText("Quantity:")).toHaveCount(2);
        await expect(
            page.getByRole("button", { name: /^Increase quantity/ }),
        ).toHaveCount(0);
        const summary = page.locator("aside");
        await expect(summary.getByText("Order Summary")).toBeVisible();
        await expect(summary.getByText("Subtotal").locator("..")).toContainText(
            "$3.00",
        );
        await expect(summary.getByText("Tax").locator("..")).toContainText(
            "$0.00",
        );
        await expect(
            summary.getByText("Total", { exact: true }).locator(".."),
        ).toContainText("$3.00");
    });

    test("[CHK-2] a failed order creation shows the message and Retry recovers", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        let failures = 1;
        await page.route("**/api/v1/orders/create", async (route) => {
            if (failures-- > 0) {
                await route.fulfill({
                    status: 500,
                    json: { message: "Order service is down" },
                });
                return;
            }
            await route.continue();
        });
        await page.getByRole("button", { name: "Checkout" }).click();
        await expect(page.getByText("Order service is down")).toBeVisible();
        await expect(page.getByText("Select payment method")).toHaveCount(0);
        await page.getByRole("button", { name: "Retry" }).click();
        await expect(page.getByText("Select payment method")).toBeVisible();
        await expect(page.getByText("Order service is down")).toHaveCount(0);
    });

    test("[CHK-2] an unreachable backend shows an error with Retry instead of spinning", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        let down = true;
        await page.route("**/api/v1/orders/create", async (route) => {
            if (down) {
                await route.abort("connectionrefused");
                return;
            }
            await route.continue();
        });
        await page.getByRole("button", { name: "Checkout" }).click();
        await expect(
            page.getByText(
                "Could not reach the server. Check the connection and retry.",
            ),
        ).toBeVisible();
        await expect(page.getByText("Creating order…")).toHaveCount(0);
        down = false;
        await page.getByRole("button", { name: "Retry" }).click();
        await expect(page.getByText("Select payment method")).toBeVisible();
    });

    test("[CHK-2] a refused order (plugin hook) shows the plugin's reason", async ({
        page,
        till,
    }) => {
        // loyalty-sidebar refuses an order with no line items. The cart page
        // never sends one, so replay the request with the lines removed.
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await page.route("**/api/v1/orders/create", async (route) => {
            const data = route.request().postDataJSON() as {
                lineItems: unknown[];
            };
            await route.continue({
                postData: JSON.stringify({ ...data, lineItems: [] }),
            });
        });
        await page.getByRole("button", { name: "Checkout" }).click();
        await expect(
            page.getByText("Cannot create an empty order"),
        ).toBeVisible();
        await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
    });

    test("[CHK-3] Back to items returns to this device's storefront", async ({
        page,
        till,
    }) => {
        await checkoutTwoDollars(page, till.id);
        await page.getByRole("button", { name: "Back to items" }).click();
        await expect(page).toHaveURL(new RegExp(`/storefront/${till.id}$`));
        await expect(subtotal(page)).toHaveText("Subtotal: $2.00");
    });

    test("[CHK-6] the loyalty plugin's beforeOrderCreate hook blocks an empty order", async ({
        api,
        till,
    }) => {
        const locationId = till.squareLocation!;
        const res = await api.http.post("/api/v1/orders/create", {
            data: { locationId, lineItems: [] },
        });
        expect(res.status()).toBe(400);
        expect((await res.json()).message).toBe("Cannot create an empty order");
    });

    test("[CHK-7] the loyalty plugin's footer renders on the checkout page", async ({
        page,
        till,
    }) => {
        await checkoutTwoDollars(page, till.id);
        await expect(
            page.getByText("2 items · earns 2 points once paid"),
        ).toBeVisible();
    });
});

test.describe("checkout: cash", () => {
    test("[CASH-1] exact cash pays the order, shows the receipt and empties the cart", async ({
        page,
        api,
        till,
    }) => {
        await checkoutTwoDollars(page, till.id);
        expect(await checkoutTotalCents(page)).toBe(200);
        await payCashInDialog(page, "2.00");

        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        await expect(
            page.getByRole("heading", { name: "Order Confirmed" }),
        ).toBeVisible();
        const orderId = await receiptOrderId(page);

        // The backend holds a completed order with one CASH tender.
        const res = await api.http.get(`/api/v1/orders/${orderId}`);
        const order = (await res.json()) as WireOrder;
        expect(order.state).toBe("COMPLETED");
        expect(order.tenders).toHaveLength(1);
        expect(order.tenders![0].type).toBe("CASH");
        expect(order.tenders![0].amountMoney!.amount).toBe("200");

        // New Order starts again with an empty cart.
        await page.getByRole("button", { name: "New Order" }).click();
        await expect(page).toHaveURL(new RegExp(`/storefront/${till.id}$`));
        await expect(subtotal(page)).toHaveText("Subtotal: $0.00");
    });

    test("[CASH-2] paying more than the total shows the change in the dialog and on the receipt", async ({
        page,
        till,
    }) => {
        await checkoutTwoDollars(page, till.id);
        await page.getByRole("button", { name: "Cash", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Cash payment" });
        await expect(dialog.getByText("Total due: $2.00")).toBeVisible();
        await dialog.getByPlaceholder("Amount tendered").fill("5");
        await expect(dialog.getByText("Change due: $3.00")).toBeVisible();
        await dialog.getByRole("button", { name: "Confirm" }).click();

        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        const change = page.getByText("Change due", { exact: true });
        await expect(change.locator("..")).toContainText("$3.00");
    });

    test("[CASH-3] an underpayment cannot be confirmed", async ({
        page,
        till,
    }) => {
        await checkoutTwoDollars(page, till.id);
        await page.getByRole("button", { name: "Cash", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Cash payment" });
        await dialog.getByPlaceholder("Amount tendered").fill("1.99");
        await expect(
            dialog.getByRole("button", { name: "Confirm" }),
        ).toBeDisabled();
        await expect(dialog.getByText(/Change due/)).toHaveCount(0);
        // Topping it up to the total enables the button.
        await dialog.getByPlaceholder("Amount tendered").fill("2.00");
        await expect(
            dialog.getByRole("button", { name: "Confirm" }),
        ).toBeEnabled();
    });

    test("[CASH-3] the server also refuses an underpayment", async ({
        page,
        api,
        till,
    }) => {
        await checkoutTwoDollars(page, till.id);
        const created = page.waitForResponse(
            (r) => /\/orders\/[^/]+\/pay-cash$/.test(r.url()),
            { timeout: 5000 },
        );
        // Let the till send an amount that is fine to its own check, then
        // lower it in flight to prove the backend does not trust the client.
        await page.route("**/pay-cash", async (route) => {
            await route.continue({
                postData: JSON.stringify({ amountTendered: "100" }),
            });
        });
        await payCashInDialog(page, "2.00");
        const res = await created;
        expect(res.status()).toBe(400);
        await expect(
            page.getByText("Cash payment failed (status 400)"),
        ).toBeVisible();
        // The order is still open: nothing was taken.
        const url = new URL(res.url());
        const orderId = url.pathname.split("/")[4];
        const order = (await (
            await api.http.get(`/api/v1/orders/${orderId}`)
        ).json()) as WireOrder;
        expect(order.state).toBe("OPEN");
        // Still on checkout, so the cashier can correct it.
        await expect(page).toHaveURL(/\/storefront\/cart$/);
    });

    test("[CASH-4] an empty or unreadable amount cannot be confirmed", async ({
        page,
        till,
    }) => {
        await checkoutTwoDollars(page, till.id);
        await page.getByRole("button", { name: "Cash", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Cash payment" });
        const confirm = dialog.getByRole("button", { name: "Confirm" });
        await expect(confirm).toBeDisabled();
        const input = dialog.getByPlaceholder("Amount tendered");
        for (const typed of ["abc", "10,50"]) {
            await input.fill("");
            await input.pressSequentially(typed);
            await expect(input).toHaveValue(typed);
            await expect(dialog).toContainText("Enter dollars and cents");
            await expect(confirm).toBeDisabled();
        }
        await input.fill("2");
        await input.fill("");
        await expect(confirm).toBeDisabled();
    });

    test("[CASH-5] closing the cash dialog returns to the payment methods", async ({
        page,
        till,
    }) => {
        await checkoutTwoDollars(page, till.id);
        await page.getByRole("button", { name: "Cash", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Cash payment" });
        await dialog.getByRole("button", { name: "Cancel" }).click();
        await expect(dialog).toHaveCount(0);
        await expect(page.getByText("Select payment method")).toBeVisible();

        // Escape behaves the same.
        await page.getByRole("button", { name: "Cash", exact: true }).click();
        await expect(dialog).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(page.getByText("Select payment method")).toBeVisible();
    });

    test("[CASH-6] a LOCAL till offers cash and backend plugin tenders without card methods", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await addToCart(page, "Lays Chips");
        const tendersResp = page.waitForResponse(
            (r) =>
                r.url().includes("/api/v1/orders/tenders") &&
                r.request().method() === "GET",
        );
        await startCheckout(page);
        await expect(page.getByText("Creating order…")).toHaveCount(0);
        const body = (await (await tendersResp).json()) as {
            tenders?: Array<{ label: string }>;
        };
        const expected = ["Cash", ...(body.tenders ?? []).map((t) => t.label)];
        const panel = page.getByText("Select payment method").locator("..");
        await expect(panel.getByRole("button")).toHaveCount(expected.length);
        await expect(panel.getByRole("button")).toHaveText(expected);
        await expect(page.getByText(/Card — /)).toHaveCount(0);
    });

    test("[CASH-8] a cash payment reaches the plugin's paymentCompleted listener", async ({
        page,
        till,
    }) => {
        const logPath = process.env.E2E_BACKEND_LOG;
        test.skip(
            !logPath,
            "set E2E_BACKEND_LOG to the backend's log file to read the plugin's console output",
        );
        await checkoutTwoDollars(page, till.id);
        await payCashInDialog(page, "2.00");
        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        const orderId = await receiptOrderId(page);
        await expect
            .poll(
                () =>
                    readFileSync(logPath!, "utf8").includes(
                        `[loyalty-sidebar] CASH payment completed for order ${orderId}`,
                    ),
                { timeout: 10_000 },
            )
            .toBe(true);
    });
});

test.describe("receipt", () => {
    test("[RCP-1] the receipt lists the sale, totals, payment method and change", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await addToCart(page, "Mr. Noodles");
        await addToCart(page, "Mr. Noodles");
        await startCheckout(page);
        await payCashInDialog(page, "10");
        await expect(page).toHaveURL(/\/storefront\/receipt$/);

        await expect(
            page.getByRole("heading", { name: "Order Confirmed" }),
        ).toBeVisible();
        await expect(page.getByText(/^Order #[0-9a-f-]{36}$/)).toBeVisible();
        const card = page.locator("div.max-w-md");
        await expect(card.getByText("1× Coke")).toBeVisible();
        await expect(card.getByText("2× Mr. Noodles")).toBeVisible();
        const row = (label: string) =>
            card.getByText(label, { exact: true }).locator("..");
        await expect(row("Subtotal")).toContainText("$5.00");
        await expect(row("Tax")).toContainText("$0.00");
        await expect(row("Total")).toContainText("$5.00");
        await expect(row("Payment method")).toContainText("Cash");
        await expect(row("Change due")).toContainText("$5.00");
    });

    test("[RCP-2] opening the receipt with no completed order redirects cleanly without 404", async ({
        page,
    }) => {
        await page.goto("/storefront/receipt");
        // Nothing to show, so the page redirects away from /storefront/receipt
        // without falling through to the 404 "Hello There." route.
        await expect(
            page.getByRole("heading", { name: "Order Confirmed" }),
        ).toHaveCount(0);
        await expect(page).not.toHaveURL(/\/storefront\/receipt$/);
        await expect(page.getByText("Hello There.")).toHaveCount(0);
        await expect(
            page.getByText(/Application Error|Unexpected/),
        ).toHaveCount(0);
    });

    test("[RCP-2] reloading the receipt preserves the order and New Order returns to the till", async ({
        page,
        till,
    }) => {
        await checkoutTwoDollars(page, till.id);
        await payCashInDialog(page, "5");
        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        const orderId = await receiptOrderId(page);

        await page.reload();

        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        await expect(page.getByText("Hello There.")).toHaveCount(0);
        await expect(
            page.getByRole("heading", { name: "Order Confirmed" }),
        ).toBeVisible();
        await expect(page.getByText(`Order #${orderId}`)).toBeVisible();
        const card = page.locator("div.max-w-md");
        await expect(card.getByText("1× Coke")).toBeVisible();
        await expect(card.getByText("1× Lays Chips")).toBeVisible();
        const row = (label: string) =>
            card.getByText(label, { exact: true }).locator("..");
        await expect(row("Total")).toContainText("$2.00");
        await expect(row("Payment method")).toContainText("Cash");
        await expect(row("Change due")).toContainText("$3.00");

        // Starting a new order clears the stored receipt and returns to the till.
        await page.getByRole("button", { name: "New Order" }).click();
        await expect(page).toHaveURL(new RegExp(`/storefront/${till.id}$`));

        // Navigating back to /storefront/receipt now redirects cleanly to the till.
        await page.goto("/storefront/receipt");
        await expect(page).toHaveURL(new RegExp(`/storefront/${till.id}$`));
        await expect(page.getByText("Hello There.")).toHaveCount(0);
    });

    test("[RCP-2] the stored receipt holds no tender data and is dropped when the cashier returns to the till", async ({
        page,
        till,
    }) => {
        await checkoutTwoDollars(page, till.id);
        await payCashInDialog(page, "5");
        await expect(page).toHaveURL(/\/storefront\/receipt$/);

        const stored = await page.evaluate(() =>
            window.sessionStorage.getItem("tessellate.completedReceipt"),
        );
        expect(stored).not.toBeNull();
        expect(stored).not.toMatch(/tenders|cardDetails|paymentId|customerId/);

        // Leaving the receipt for the till without pressing "New Order" still
        // starts a fresh customer session: the receipt is gone.
        await page.goto(`/storefront/${till.id}`);
        await expect(page).toHaveURL(new RegExp(`/storefront/${till.id}$`));
        await expect
            .poll(() =>
                page.evaluate(() =>
                    window.sessionStorage.getItem(
                        "tessellate.completedReceipt",
                    ),
                ),
            )
            .toBeNull();
        await page.goto("/storefront/receipt");
        await expect(page).toHaveURL(new RegExp(`/storefront/${till.id}$`));
        await expect(
            page.getByRole("heading", { name: "Order Confirmed" }),
        ).toHaveCount(0);
    });

    test("[RCP-3] New Order goes back to the till with an empty cart", async ({
        page,
        till,
    }) => {
        await checkoutTwoDollars(page, till.id);
        await payCashInDialog(page, "2");
        await page.getByRole("button", { name: "New Order" }).click();
        await expect(page).toHaveURL(new RegExp(`/storefront/${till.id}$`));
        await expect(subtotal(page)).toHaveText("Subtotal: $0.00");
        // A second sale starts clean: no leftover lines.
        await addToCart(page, "Power Ade");
        await expect(subtotal(page)).toHaveText("Subtotal: $1.00");
    });

    test("[RCP-4] the loyalty plugin awards points on the receipt", async ({
        page,
        api,
        till,
    }) => {
        await checkoutTwoDollars(page, till.id);
        await payCashInDialog(page, "2");
        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        const orderId = await receiptOrderId(page);
        await expect(
            page.getByText("Awarded 2 points for this order."),
        ).toBeVisible();

        // The plugin wrote one ledger row for this order.
        const ledger = await api.http.get(
            "/plugins/loyalty-sidebar/api/ledger",
        );
        expect(ledger.ok()).toBeTruthy();
        const rows = (
            (await ledger.json()) as {
                entries: { order_id: string; points: number }[];
            }
        ).entries.filter((e) => e.order_id === orderId);
        expect(rows).toHaveLength(1);
        expect(rows[0].points).toBe(2);
    });

    test("[RCP-4] paired till with device token (no staff cookie) awards loyalty points", async ({
        browser,
        api,
    }) => {
        const device = await pairDevice(api.http, `e2e-plugin-auth-${uniq()}`);
        const context = await browser.newContext({
            storageState: { cookies: [], origins: [] },
        });
        await context.addInitScript(
            ({ token, deviceId }) => {
                localStorage.setItem("tessellate.deviceToken", token);
                localStorage.setItem("tessellate.deviceId", deviceId);
            },
            { token: device.token, deviceId: device.id },
        );
        const tillPage = await context.newPage();

        try {
            await checkoutTwoDollars(tillPage, device.id);
            await payCashInDialog(tillPage, "2");
            await expect(tillPage).toHaveURL(/\/storefront\/receipt$/);
            const orderId = await receiptOrderId(tillPage);

            await expect(
                tillPage.getByText("Awarded 2 points for this order."),
            ).toBeVisible();
            await expect(
                tillPage.getByText(/Couldn't award points/),
            ).toHaveCount(0);

            const ledger = await api.http.get(
                "/plugins/loyalty-sidebar/api/ledger",
            );
            expect(ledger.ok()).toBeTruthy();
            const rows = (
                (await ledger.json()) as {
                    entries: { order_id: string; points: number }[];
                }
            ).entries.filter((e) => e.order_id === orderId);
            expect(rows).toHaveLength(1);
            expect(rows[0].points).toBe(2);
        } finally {
            await context.close();
            await removeDevice(api.http, device.id);
        }
    });
});
