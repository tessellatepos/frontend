import type { APIRequestContext, Page } from "@playwright/test";
import { anonymous, expect, test } from "./fixtures.ts";
import {
    addToCart,
    adminHttp,
    createCardDevice,
    createOrder,
    localLocationId,
    openTill,
    payCashInDialog,
    receiptOrderId,
    removeDevice,
    sellForCash,
    startCheckout,
    type DeviceRow,
} from "./helpers/pos.ts";
import {
    banUser,
    createGatewayClient,
    createOnlineItem,
    createStaffUser,
    placeOnlineOrder,
    revokeCredential,
    staffHttp,
} from "./helpers/online.ts";

// The "All physical transactions" page (/transactions, T4a): in-person till
// orders across devices, tenders and states. Flow ids TX-1..TX-12 are defined
// in COVERAGE-E-A.md (FLOWS.md has no section for this page yet).
//
// Every test narrows the list to a device of its own, so orders made by other
// specs never leak in.

let http: APIRequestContext;
let locationId: string;
let variationId: string;
/** A Terminal till used for the filter tests: 2 cash, 1 card, 1 open order. */
let terminal: DeviceRow;
/** A Mobile Reader till holding 27 cash sales, for paging. */
let bulk: DeviceRow;
const cashOrders: string[] = [];
let cardOrder: string;
let openOrder: string;

const label = (d: DeviceRow) => `${d.deviceHardwareId} (${d.id})`;

/** The table row for an order, found by the shortened reference. */
const rowFor = (page: Page, ref: string) =>
    page.getByRole("row").filter({ hasText: ref.slice(0, 8) });

/**
 * Picks a device in the filter. The control is a text box until the device
 * list has loaded and a dropdown after, so wait for the dropdown.
 */
async function pickDevice(page: Page, value: string | { label: string }) {
    const select = page.getByRole("combobox", { name: "Device" });
    await expect(select).toBeVisible();
    await select.selectOption(value);
}

test.beforeAll(async () => {
    http = await adminHttp();
    locationId = await localLocationId(http);
    const online = await createOnlineItem(
        http,
        locationId,
        `Tx Item ${Date.now()}`,
        500,
    );
    variationId = online.variations[0].itemId;
    terminal = await createCardDevice(http, "TERMINAL");
    bulk = await createCardDevice(http, "MOBILE_READER");

    for (let i = 0; i < 2; i++) {
        const sold = await sellForCash(http, {
            deviceId: terminal.id,
            locationId,
            variationIds: [variationId],
        });
        cashOrders.push(sold.referenceId!);
    }
    const card = await createOrder(http, {
        deviceId: terminal.id,
        locationId,
        variationIds: [variationId, variationId],
    });
    const charged = await http.post(`/api/v1/orders/${card.id}/checkout`, {
        data: { deviceId: terminal.id },
    });
    expect(charged.ok(), await charged.text()).toBeTruthy();
    cardOrder = card.referenceId!;
    openOrder = (
        await createOrder(http, {
            deviceId: terminal.id,
            locationId,
            variationIds: [variationId],
        })
    ).referenceId!;
    // Oldest first, so the newest of the 27 is the first row of the list.
    for (let i = 0; i < 27; i++) {
        await sellForCash(http, {
            deviceId: bulk.id,
            locationId,
            variationIds: [variationId],
        });
    }
});

test.afterAll(async () => {
    await removeDevice(http, terminal.id);
    await removeDevice(http, bulk.id);
    await http.dispose();
});

test.describe("physical transactions list", () => {
    test("[TX-1] lists till orders with order, time, device, tender, amount, tip and state", async ({
        page,
    }) => {
        await page.goto("/transactions");
        await expect(
            page.getByRole("heading", { name: "Transactions" }),
        ).toBeVisible();
        for (const header of [
            "Order",
            "Time",
            "Device",
            "Tender",
            "Amount",
            "Tip",
            "State",
        ]) {
            await expect(
                page.getByRole("columnheader", { name: header }),
            ).toBeVisible();
        }
        await pickDevice(page, terminal.id);
        const rows = page
            .getByRole("row")
            .filter({ has: page.getByRole("link") });
        await expect(rows).toHaveCount(4);
        const cash = rowFor(page, cashOrders[0]);
        await expect(cash).toContainText(label(terminal));
        await expect(cash).toContainText("Cash");
        await expect(cash).toContainText(/\$5\.00/);
        await expect(cash).toContainText("Completed");
        // No tip was taken.
        await expect(cash.getByRole("cell").nth(5)).toHaveText("—");
        // Newest first: the open order was made last.
        await expect(rows.first()).toContainText(openOrder.slice(0, 8));
    });

    test("[TX-2] says so when there is nothing to show", async ({ page }) => {
        await page.route("**/api/v1/orders/physical?*", (route) =>
            route.fulfill({
                contentType: "application/json",
                body: JSON.stringify({ orders: [], next_cursor: null }),
            }),
        );
        await page.goto("/transactions");
        await expect(
            page.getByText("No physical transactions yet."),
        ).toBeVisible();
        await page.getByLabel("Tender").selectOption("GIFT_CARD");
        await expect(
            page.getByText("No physical transactions match these filters."),
        ).toBeVisible();
    });

    test("[TX-2] reports a failing list and Retry recovers", async ({
        page,
    }) => {
        let failing = true;
        await page.route("**/api/v1/orders/physical?*", (route) =>
            failing
                ? route.fulfill({
                      status: 500,
                      contentType: "application/json",
                      body: JSON.stringify({
                          message: "Failed to list physical orders",
                      }),
                  })
                : route.continue(),
        );
        await page.goto("/transactions");
        await expect(page.getByRole("alert")).toContainText(
            "Failed to list physical orders",
        );
        failing = false;
        await page.getByRole("button", { name: "Retry" }).click();
        await expect(page.getByRole("alert")).toHaveCount(0);
    });
});

test.describe("physical transactions filters", () => {
    test("[TX-3] device filter renders as a dropdown while devices are loading (no text-box flicker)", async ({
        page,
    }) => {
        let releaseDevices!: () => void;
        const gate = new Promise<void>((resolve) => {
            releaseDevices = resolve;
        });
        await page.route("**/api/v1/config/devices", async (route) => {
            const real = await route.fetch();
            const body = await real.body();
            await gate;
            await route.fulfill({
                status: real.status(),
                headers: real.headers(),
                body,
            });
        });

        await page.goto("/transactions");
        const select = page.getByRole("combobox", { name: "Device" });
        await expect(select).toBeVisible();
        await expect(select).toBeDisabled();
        await expect(page.getByRole("textbox", { name: "Device" })).toHaveCount(
            0,
        );

        releaseDevices();
        await expect(select).toBeEnabled();
    });

    test("[TX-3] filters by device", async ({ page }) => {
        await page.goto("/transactions");
        await pickDevice(page, bulk.id);
        await expect(
            page
                .getByRole("row")
                .filter({ hasText: label(bulk) })
                .first(),
        ).toBeVisible();
        await expect(
            page.getByRole("row").filter({ hasText: label(terminal) }),
        ).toHaveCount(0);

        await pickDevice(page, terminal.id);
        await expect(rowFor(page, cashOrders[0])).toBeVisible();
        await expect(
            page.getByRole("row").filter({ hasText: label(bulk) }),
        ).toHaveCount(0);

        // "All devices" shows both again.
        await pickDevice(page, { label: "All devices" });
        await expect(
            page
                .getByRole("row")
                .filter({ hasText: label(bulk) })
                .first(),
        ).toBeVisible();
    });

    test("[TX-4] filters by tender", async ({ page }) => {
        await page.goto("/transactions");
        await pickDevice(page, terminal.id);
        await expect(rowFor(page, cardOrder)).toBeVisible();

        await page.getByLabel("Tender").selectOption({ label: "Card" });
        await expect(rowFor(page, cardOrder)).toBeVisible();
        await expect(rowFor(page, cardOrder)).toContainText("Card");
        await expect(rowFor(page, cashOrders[0])).toHaveCount(0);
        await expect(rowFor(page, openOrder)).toHaveCount(0);

        await page.getByLabel("Tender").selectOption({ label: "Cash" });
        await expect(rowFor(page, cashOrders[0])).toBeVisible();
        await expect(rowFor(page, cashOrders[1])).toBeVisible();
        await expect(rowFor(page, cardOrder)).toHaveCount(0);

        // Nothing here was paid with a gift card.
        await page.getByLabel("Tender").selectOption({ label: "Gift card" });
        await expect(
            page.getByText("No physical transactions match these filters."),
        ).toBeVisible();
    });

    test("[TX-5] filters by state", async ({ page }) => {
        await page.goto("/transactions");
        await pickDevice(page, terminal.id);

        await page.getByLabel("State").selectOption({ label: "Open" });
        await expect(rowFor(page, openOrder)).toBeVisible();
        await expect(rowFor(page, openOrder)).toContainText("Open");
        await expect(rowFor(page, cashOrders[0])).toHaveCount(0);

        await page.getByLabel("State").selectOption({ label: "Completed" });
        await expect(rowFor(page, cashOrders[0])).toBeVisible();
        await expect(rowFor(page, cardOrder)).toBeVisible();
        await expect(rowFor(page, openOrder)).toHaveCount(0);

        await page.getByLabel("State").selectOption({ label: "Canceled" });
        await expect(
            page.getByText("No physical transactions match these filters."),
        ).toBeVisible();
    });

    test("[TX-6] filters by date range", async ({ page }) => {
        const day = (offset: number) => {
            const d = new Date();
            d.setDate(d.getDate() + offset);
            const pad = (n: number) => String(n).padStart(2, "0");
            return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        };
        await page.goto("/transactions");
        await pickDevice(page, terminal.id);
        await expect(rowFor(page, cashOrders[0])).toBeVisible();

        // Today is inside [today, today].
        await page.getByLabel("From", { exact: true }).fill(day(0));
        await page.getByLabel("To", { exact: true }).fill(day(0));
        await expect(rowFor(page, cashOrders[0])).toBeVisible();

        // From tomorrow on: nothing yet.
        await page.getByLabel("From", { exact: true }).fill(day(1));
        await page.getByLabel("To", { exact: true }).fill("");
        await expect(
            page.getByText("No physical transactions match these filters."),
        ).toBeVisible();

        // Up to yesterday: nothing either.
        await page.getByLabel("From", { exact: true }).fill("");
        await page.getByLabel("To", { exact: true }).fill(day(-1));
        await expect(
            page.getByText("No physical transactions match these filters."),
        ).toBeVisible();

        // Clearing both brings the orders back.
        await page.getByLabel("To", { exact: true }).fill("");
        await expect(rowFor(page, cashOrders[0])).toBeVisible();
    });

    test("[TX-7] filters by location", async ({ page }) => {
        // This stack has one location, so the picker is hidden; a second one
        // is faked in the locations list to check what the page asks for.
        await page.goto("/transactions");
        await expect(page.getByLabel("Location")).toHaveCount(0);

        await page.route("**/api/v1/locations", async (route) => {
            const real = await route.fetch();
            const list = (await real.json()) as { id: string; name: string }[];
            await route.fulfill({
                response: real,
                json: [...list, { id: "elsewhere", name: "Elsewhere" }],
            });
        });
        await page.reload();
        const location = page.getByLabel("Location");
        await expect(location).toBeVisible();
        await expect(location.getByRole("option")).toHaveText([
            "All locations",
            "Test Store",
            "Elsewhere",
        ]);
        // It opens on the till's own location.
        await expect(location).toHaveValue(locationId);

        const asked = page.waitForRequest(
            (r) =>
                r.url().includes("/api/v1/orders/physical") &&
                r.url().includes("location_id=elsewhere"),
        );
        await location.selectOption("elsewhere");
        await asked;
        await expect(
            page.getByText("No physical transactions yet."),
        ).toBeVisible();

        await location.selectOption("all");
        await pickDevice(page, terminal.id);
        await expect(rowFor(page, cashOrders[0])).toBeVisible();
    });

    test("[TX-7] the API narrows by location and refuses a bad filter", async () => {
        const get = (query: string) =>
            http.get(`/api/v1/orders/physical?${query}`);
        const ids = async (query: string) =>
            (
                (await (await get(query)).json()) as {
                    orders: { referenceId: string }[];
                }
            ).orders.map((o) => o.referenceId);

        expect(
            await ids(`location_id=${locationId}&device_id=${terminal.id}`),
        ).toContain(cashOrders[0]);
        expect(await ids(`location_id=all&device_id=${terminal.id}`)).toContain(
            cashOrders[0],
        );
        expect(
            await ids(`location_id=nowhere&device_id=${terminal.id}`),
        ).toEqual([]);
        for (const query of [
            "tender_type=BITCOIN",
            "state=ALMOST",
            "from=yesterday-ish",
            "to=nope",
            "limit=0",
            "cursor=garbage",
        ]) {
            expect((await get(query)).status(), query).toBe(400);
        }
    });
});

test.describe("physical transactions paging and links", () => {
    test("[TX-8] pages 25 at a time with Load more and no repeats", async ({
        page,
    }) => {
        await page.goto("/transactions");
        await pickDevice(page, bulk.id);
        const rows = page
            .getByRole("row")
            .filter({ has: page.getByRole("link") });
        await expect(rows).toHaveCount(25);
        await page.getByRole("button", { name: "Load more" }).click();
        await expect(rows).toHaveCount(27);
        await expect(
            page.getByRole("button", { name: "Load more" }),
        ).toHaveCount(0);
        const links = await rows
            .getByRole("link")
            .evaluateAll((els) => els.map((el) => el.getAttribute("href")));
        expect(new Set(links).size).toBe(27);
    });

    test("[TX-9] a row opens the order", async ({ page }) => {
        await page.goto("/transactions");
        await pickDevice(page, terminal.id);
        await rowFor(page, cashOrders[0]).getByRole("link").click();
        await expect(page).toHaveURL(new RegExp(`/orders/${cashOrders[0]}$`));
        await expect(page.getByRole("heading", { level: 1 })).toContainText(
            `Transaction ${cashOrders[0]}`,
        );
        const detail = (name: string) =>
            page
                .getByRole("term")
                .filter({ hasText: new RegExp(`^${name}$`) })
                .locator("xpath=following-sibling::dd[1]");
        await expect(detail("State")).toHaveText("COMPLETED");
        await expect(detail("Total")).toContainText(/\$5\.00/);
        await expect(detail("Source")).toContainText(
            `From Device:${terminal.id}`,
        );
        const back = page.getByRole("link", { name: "Back to transactions" });
        await expect(back).toBeVisible();
        await back.click();
        await expect(page).toHaveURL(/\/transactions$/);
    });

    test("[TX-9] a cashier sees the order reference but no link to a page they cannot open", async ({
        browser,
    }) => {
        const user = await createStaffUser(http, "cashier");
        const api = await staffHttp(user);
        const context = await browser.newContext({
            storageState: await api.storageState(),
        });
        try {
            const page = await context.newPage();
            await page.goto("/transactions");
            await page.getByLabel("Device").fill(terminal.id);
            await expect(rowFor(page, cashOrders[0])).toBeVisible();
            await expect(
                rowFor(page, cashOrders[0]).getByRole("link"),
            ).toHaveCount(0);
        } finally {
            await context.close();
            await api.dispose();
            await banUser(http, user.id);
        }
    });

    test("[TX-10] online orders are not listed as physical transactions", async () => {
        const store = await createGatewayClient(http, locationId);
        try {
            const online = await placeOnlineOrder(store.http, variationId);
            const list = (await (
                await http.get(
                    `/api/v1/orders/physical?location_id=${locationId}&limit=100`,
                )
            ).json()) as { orders: { referenceId: string }[] };
            expect(list.orders.map((o) => o.referenceId)).not.toContain(
                online.id,
            );
        } finally {
            await revokeCredential(http, store.credential.id);
            await store.http.dispose();
        }
    });
});

test.describe("physical transactions: who may see them", () => {
    anonymous(
        "[TX-11] signed-out visitors are sent to sign in, and the API says 401",
        async ({ page }) => {
            await page.goto("/transactions");
            await expect(page).toHaveURL(/sign-in|login/);
            await expect(
                page.getByRole("heading", { name: "Sign in" }),
            ).toBeVisible();
            const res = await page.request.get("/api/v1/orders/physical");
            expect(res.status()).toBe(401);
        },
    );

    test("[TX-11] viewers and cashiers (orders:read) can open it", async ({
        browser,
    }) => {
        for (const role of ["viewer", "cashier"] as const) {
            const user = await createStaffUser(http, role);
            const api = await staffHttp(user);
            const context = await browser.newContext({
                storageState: await api.storageState(),
            });
            try {
                const page = await context.newPage();
                await page.goto("/dashboard");
                await page.getByRole("link", { name: "Transactions" }).click();
                await expect(page).toHaveURL(/\/transactions$/);
                // Without devices:read the device filter is a free-text box.
                const device = page.getByLabel("Device");
                await expect(device).toHaveAttribute(
                    "placeholder",
                    "Device ID",
                );
                await device.fill(terminal.id);
                await expect(rowFor(page, cashOrders[0])).toBeVisible();
                await expect(rowFor(page, cashOrders[0])).toContainText(
                    terminal.id,
                );
                expect(
                    (
                        await api.get(
                            `/api/v1/orders/physical?device_id=${terminal.id}`,
                        )
                    ).status(),
                ).toBe(200);
            } finally {
                await context.close();
                await api.dispose();
                await banUser(http, user.id);
            }
        }
    });
});

test.describe("physical transactions: sales made on the till", () => {
    test("[TX-12] a cash sale on the till shows up with the till as its device", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await startCheckout(page);
        await payCashInDialog(page, "1.00");
        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        const orderId = await receiptOrderId(page);

        await page.goto("/transactions");
        await pickDevice(page, till.id);
        const row = rowFor(page, orderId);
        await expect(row).toBeVisible();
        await expect(row).toContainText(till.id);
        await expect(row).toContainText("Cash");
        await expect(row).toContainText(/\$1\.00/);
        await expect(row).toContainText("Completed");
        // It is the newest sale of that till.
        await expect(
            page
                .getByRole("row")
                .filter({ has: page.getByRole("link") })
                .first(),
        ).toContainText(orderId.slice(0, 8));
        await expect(row.getByRole("link")).toHaveAttribute(
            "href",
            `/orders/${orderId}`,
        );
    });

    test("[TX-12] a Terminal sale made at the till shows as a card payment", async ({
        page,
    }) => {
        await openTill(page, terminal.id);
        await addToCart(page, "Coke");
        await startCheckout(page);
        await page.getByRole("button", { name: "Card — Terminal" }).click();
        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        const orderId = await receiptOrderId(page);

        await page.goto("/transactions");
        await pickDevice(page, terminal.id);
        const row = rowFor(page, orderId);
        await expect(row).toBeVisible();
        await expect(row).toContainText(label(terminal));
        await expect(row).toContainText("Card");
        await expect(row).toContainText("Completed");
    });
});
