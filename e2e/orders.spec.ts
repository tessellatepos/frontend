import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import {
    adminHttp,
    anonymousHttp,
    createItem,
    createOrder,
    deleteItem,
    localLocationId,
    sellForCash,
    uniq,
    type WireItem,
} from "./helpers/pos.ts";
import {
    banUser,
    createCustomer,
    createGatewayClient,
    createOnlineItem,
    createStaffUser,
    placeOnlineOrder,
    revokeCredential,
    setProcessorEnabled,
    staffHttp,
    type GatewayCredential,
    type StaffUser,
} from "./helpers/online.ts";

// FLOWS.md section 12 (ORD) and section 13 (INV): the staff "Online orders"
// screens, the order APIs behind them, and the invoice dialog.
//
// Online orders are placed through a gateway credential, the way an online
// store would (setup only). Everything a staff member does is done in the UI.
// There is no payment processor on the local stack, so invoices cannot be
// issued here: INV-2..4 stop at what the server refuses, and the rest is
// covered by backend/01-all/test/invoices.test.ts (see COVERAGE-E-A.md).

const PRICE_CENTS = 1500;

let admin: APIRequestContext;
let locationId: string;
let item: WireItem;
let variationId: string;
let credential: GatewayCredential;
let gateway: APIRequestContext;
let unpaidId: string;
let paidId: string;

test.beforeAll(async () => {
    admin = await adminHttp();
    locationId = await localLocationId(admin);
    item = await createOnlineItem(
        admin,
        locationId,
        `Online Mug ${uniq()}`,
        PRICE_CENTS,
    );
    variationId = item.variations[0].itemId;
    const client = await createGatewayClient(admin, locationId);
    credential = client.credential;
    gateway = client.http;
    unpaidId = (await placeOnlineOrder(gateway, variationId)).id;
    paidId = (await placeOnlineOrder(gateway, variationId)).id;
    const paid = await admin.post(`/api/v1/orders/${paidId}/pay-cash`, {
        data: { amountTendered: String(PRICE_CENTS) },
    });
    expect(paid.ok(), await paid.text()).toBeTruthy();
});

test.afterAll(async () => {
    await revokeCredential(admin, credential.id);
    await gateway.dispose();
    await deleteItem(admin, item.id);
    await admin.dispose();
});

test.describe("online orders list", () => {
    test("[ORD-1] lists online orders with source, payment, total and date", async ({
        page,
    }) => {
        await page.goto("/orders");
        await expect(
            page.getByRole("heading", { name: "Online orders" }),
        ).toBeVisible();
        for (const header of [
            "Order",
            "Source",
            "Payment",
            "Processor",
            "Total",
            "Created",
        ]) {
            await expect(
                page.getByRole("columnheader", { name: header }),
            ).toBeVisible();
        }
        await page.getByLabel("Source").fill(credential.name);
        const rows = page.getByRole("row").filter({ hasText: credential.name });
        await expect(rows).toHaveCount(2);
        const unpaid = rows.filter({ hasText: "Unpaid" });
        await expect(unpaid).toHaveCount(1);
        await expect(unpaid).toContainText(/\$15\.00/);
        await expect(
            unpaid.getByRole("link", {
                name: new RegExp(`^${unpaidId.slice(0, 8)}`),
            }),
        ).toBeVisible();
    });

    test("[ORD-1] shows the empty state when there are no online orders", async ({
        page,
    }) => {
        await page.route("**/api/v1/payments/orders?*", (route) =>
            route.fulfill({
                contentType: "application/json",
                body: JSON.stringify({ orders: [], next_cursor: null }),
            }),
        );
        await page.goto("/orders");
        await expect(page.getByText("No online orders yet.")).toBeVisible();
    });

    test("[ORD-1] reports a failing list with a Retry that recovers", async ({
        page,
    }) => {
        let failing = true;
        await page.route("**/api/v1/payments/orders?*", (route) =>
            failing
                ? route.fulfill({
                      status: 500,
                      contentType: "application/json",
                      body: JSON.stringify({
                          message: "Failed to list orders",
                      }),
                  })
                : route.continue(),
        );
        await page.goto("/orders");
        await expect(page.getByRole("alert")).toContainText(
            "Failed to list orders",
        );
        failing = false;
        await page.getByRole("button", { name: "Retry" }).click();
        await expect(page.getByRole("alert")).toHaveCount(0);
        await expect(page.getByRole("row")).not.toHaveCount(1);
    });

    test("[ORD-2] filters by source, payment status and processor", async ({
        page,
    }) => {
        await page.goto("/orders");
        await page.getByLabel("Source").fill(credential.name);
        const rows = page.getByRole("row").filter({ hasText: credential.name });
        await expect(rows).toHaveCount(2);

        await page.getByLabel("Payment").selectOption({ label: "Paid" });
        await expect(rows).toHaveCount(1);
        await expect(rows).toContainText("Paid");

        await page.getByLabel("Payment").selectOption({ label: "Unpaid" });
        await expect(rows).toHaveCount(1);
        await expect(rows).toContainText("Unpaid");

        // "Any status" puts both back.
        await page.getByLabel("Payment").selectOption({ label: "Any status" });
        await expect(rows).toHaveCount(2);

        // No attempt has used a processor, so a processor filter matches none.
        await page.getByLabel("Processor").fill("square");
        await expect(
            page.getByText("No online orders match these filters."),
        ).toBeVisible();
        await page.getByLabel("Processor").fill("");
        await expect(rows).toHaveCount(2);

        // A source nobody has used matches none either.
        await page.getByLabel("Source").fill(`nobody-${uniq()}`);
        await expect(
            page.getByText("No online orders match these filters."),
        ).toBeVisible();
    });

    test("[ORD-3] pages with Load more and shows no order twice", async ({
        page,
    }) => {
        const bulk = await createGatewayClient(admin, locationId);
        try {
            const total = 27;
            for (let i = 0; i < total; i++) {
                await placeOnlineOrder(bulk.http, variationId);
            }
            await page.goto("/orders");
            await page.getByLabel("Source").fill(bulk.credential.name);
            const rows = page
                .getByRole("row")
                .filter({ hasText: bulk.credential.name });
            await expect(rows).toHaveCount(25);
            await page.getByRole("button", { name: "Load more" }).click();
            await expect(rows).toHaveCount(total);
            await expect(
                page.getByRole("button", { name: "Load more" }),
            ).toHaveCount(0);
            const links = await rows
                .getByRole("link")
                .evaluateAll((els) => els.map((el) => el.getAttribute("href")));
            expect(new Set(links).size).toBe(total);
        } finally {
            await revokeCredential(admin, bulk.credential.id);
            await bulk.http.dispose();
        }
    });
});

test.describe("online order detail", () => {
    test("[ORD-4] opens from the list and shows source, state, total, customer and created", async ({
        page,
    }) => {
        await page.goto("/orders");
        await page.getByLabel("Source").fill(credential.name);
        await page
            .getByRole("row")
            .filter({ hasText: "Unpaid" })
            .filter({ hasText: credential.name })
            .getByRole("link")
            .click();
        await expect(page).toHaveURL(new RegExp(`/orders/${unpaidId}$`));
        await expect(page.getByRole("heading", { level: 1 })).toContainText(
            unpaidId,
        );
        const term = (name: string) =>
            page.getByRole("term").filter({ hasText: new RegExp(`^${name}$`) });
        const detail = (name: string) =>
            term(name).locator("xpath=following-sibling::dd[1]");
        await expect(detail("Source")).toHaveText(credential.name);
        await expect(detail("State")).toHaveText("OPEN");
        await expect(detail("Total")).toContainText(/\$15\.00/);
        await expect(detail("Customer")).toHaveText("None on the order");
        await expect(detail("Created")).not.toHaveText("—");
        await expect(
            page.getByRole("region", { name: "Invoice" }),
        ).toContainText("This order has no invoice.");
        await expect(
            page.getByRole("region", { name: "Payment attempts" }),
        ).toContainText("No payment has been attempted yet.");

        await page.getByRole("link", { name: "Back to online orders" }).click();
        await expect(page).toHaveURL(/\/orders$/);
    });

    test("[ORD-4] a paid order cannot be invoiced", async ({ page }) => {
        await page.goto(`/orders/${paidId}`);
        await expect(
            page.getByRole("region", { name: "Invoice" }),
        ).toContainText("Paid orders cannot be invoiced.");
        await expect(
            page.getByRole("button", { name: "Create invoice" }),
        ).toHaveCount(0);
    });

    test("[ORD-4] an unknown order says so instead of crashing", async ({
        page,
    }) => {
        await page.goto("/orders/does-not-exist");
        await expect(page.getByRole("alert")).toBeVisible();
        await expect(
            page.getByRole("link", { name: "Back to online orders" }),
        ).toBeVisible();
    });

    test("[INV-7] lists every payment attempt and the invoice with its details", async ({
        page,
    }) => {
        // No processor can create an attempt on this stack, so the order the
        // backend returns is topped up with one attempt and one invoice to
        // check how the screen presents them.
        await page.route(
            `**/api/v1/payments/orders/${unpaidId}`,
            async (route) => {
                const real = await route.fetch();
                const order = (await real.json()) as Record<string, unknown>;
                const money = { amount: String(PRICE_CENTS), currency: "CAD" };
                const due = "2099-01-31";
                const attempt = {
                    id: "att_1",
                    processor: "square",
                    kind: "invoice",
                    status: "sent",
                    amount: money,
                    due_date: due,
                    expires_at: null,
                    created_at: "2026-12-01T10:00:00.000Z",
                    updated_at: "2026-12-01T10:00:00.000Z",
                    url: "https://pay.example.test/inv_1",
                };
                await route.fulfill({
                    response: real,
                    json: {
                        ...order,
                        payment_status: "processing",
                        payments: [
                            attempt,
                            {
                                ...attempt,
                                id: "att_0",
                                kind: "checkout",
                                status: "expired",
                                due_date: null,
                                expires_at: "2026-11-30T10:00:00.000Z",
                                url: undefined,
                            },
                        ],
                        invoice: {
                            id: "inv_1",
                            order_id: unpaidId,
                            processor: "square",
                            status: "sent",
                            amount: money,
                            due_date: due,
                            created_at: "2026-12-01T10:00:00.000Z",
                            updated_at: "2026-12-01T10:00:00.000Z",
                            url: "https://pay.example.test/inv_1",
                        },
                    },
                });
            },
        );
        await page.goto(`/orders/${unpaidId}`);
        const attempts = page.getByRole("region", { name: "Payment attempts" });
        await expect(
            attempts.getByRole("columnheader", { name: "Kind" }),
        ).toBeVisible();
        for (const header of [
            "Processor",
            "Status",
            "Amount",
            "Expires / due",
            "Created",
            "Link",
        ]) {
            await expect(
                attempts.getByRole("columnheader", { name: header }),
            ).toBeVisible();
        }
        const invoiceRow = attempts
            .getByRole("row")
            .filter({ hasText: "Invoice" });
        await expect(invoiceRow).toContainText("square");
        await expect(invoiceRow).toContainText("Sent");
        await expect(invoiceRow).toContainText(/\$15\.00/);
        await expect(invoiceRow).toContainText("2099-01-31");
        await expect(
            invoiceRow.getByRole("link", { name: "Open" }),
        ).toHaveAttribute("href", "https://pay.example.test/inv_1");
        const checkoutRow = attempts
            .getByRole("row")
            .filter({ hasText: "Checkout" });
        await expect(checkoutRow).toContainText("Expired");

        const invoice = page.getByRole("region", { name: "Invoice" });
        await expect(invoice).toContainText("Sent");
        await expect(invoice).toContainText("2099-01-31");
        await expect(
            invoice.getByRole("link", { name: "Open invoice" }),
        ).toHaveAttribute("href", "https://pay.example.test/inv_1");
        // An open invoice can be canceled, and a new one cannot be started.
        await expect(
            invoice.getByRole("button", { name: "Cancel invoice" }),
        ).toBeVisible();
        await expect(
            invoice.getByRole("button", { name: "Create invoice" }),
        ).toHaveCount(0);
    });
});

test.describe("invoice dialog", () => {
    test.afterAll(async () => {
        await setProcessorEnabled(admin, "square", locationId, false);
    });

    test("[INV-2] says so when no processor at the location can invoice", async ({
        page,
    }) => {
        await setProcessorEnabled(admin, "square", locationId, false);
        await page.goto(`/orders/${unpaidId}`);
        await page.getByRole("button", { name: "Create invoice" }).click();
        const dialog = page.getByRole("dialog", { name: "Create invoice" });
        await expect(dialog).toContainText(
            "No enabled payment processor at this location can send invoices.",
        );
        await dialog
            .locator("form")
            .getByRole("button", { name: "Close" })
            .click();
        await expect(dialog).toHaveCount(0);
    });

    test("[INV-2] finds a customer, offers each delivery and shows the server's refusal", async ({
        page,
    }) => {
        const customer = await createCustomer(admin, `Inv${uniq()}`);
        await setProcessorEnabled(admin, "square", locationId, true);
        await page.goto(`/orders/${unpaidId}`);
        await page.getByRole("button", { name: "Create invoice" }).click();
        const dialog = page.getByRole("dialog", { name: "Create invoice" });
        await expect(dialog.getByLabel("Processor")).toContainText("Square");

        // Search the customer list and pick a match.
        await dialog.getByLabel("Find a customer").fill(customer.given_name);
        await dialog
            .getByRole("list", { name: "Matching customers" })
            .getByRole("button", { name: new RegExp(customer.given_name) })
            .click();
        await expect(dialog).toContainText(`Selected: ${customer.given_name}`);

        // The delivery choice explains what the customer needs.
        await expect(dialog).toContainText(
            "The customer needs an email address.",
        );
        await dialog.getByLabel("Delivery").selectOption("SMS");
        await expect(dialog).toContainText(
            "The customer needs a phone number.",
        );
        await dialog.getByLabel("Delivery").selectOption("SHARE_MANUALLY");
        await expect(dialog).not.toContainText("The customer needs");
        await dialog.getByLabel("Delivery").selectOption("EMAIL");

        // This stack has no https PUBLIC_URL, so the server refuses and the
        // dialog shows its reason without closing.
        await dialog.getByRole("button", { name: "Create invoice" }).click();
        await expect(dialog.getByRole("alert")).toContainText(
            "Online payments are not available",
        );
        await expect(dialog).toBeVisible();

        // A due date is required.
        await dialog.getByLabel("Due date").fill("");
        await expect(
            dialog.getByRole("button", { name: "Create invoice" }),
        ).toBeDisabled();
    });

    test("[INV-3] the invoice endpoint rejects a bad request and unknown processors", async () => {
        const post = (body: unknown) =>
            admin.post(`/api/v1/payments/orders/${unpaidId}/invoice`, {
                data: body,
            });
        // Body validation comes first.
        expect((await post({})).status()).toBe(400);
        expect(
            (
                await post({
                    processor: "square",
                    delivery: "CARRIER_PIGEON",
                    due_date: "2099-01-01",
                })
            ).status(),
        ).toBe(400);
        expect(
            (
                await post({
                    processor: "square",
                    delivery: "EMAIL",
                    due_date: "next tuesday",
                })
            ).status(),
        ).toBe(400);
        const unknown = await post({
            processor: "nope",
            delivery: "EMAIL",
            due_date: "2099-01-01",
        });
        expect(unknown.status()).toBe(400);
        expect(await unknown.json()).toMatchObject({
            code: "unknown_processor",
        });
        await setProcessorEnabled(admin, "square", locationId, true);
        const unavailable = await post({
            processor: "square",
            delivery: "EMAIL",
            due_date: "2099-01-01",
        });
        expect(unavailable.status()).toBe(409);
        expect(await unavailable.json()).toMatchObject({
            code: "online_payments_unavailable",
        });
        // Nothing was invoiced.
        const detail = await admin.get(`/api/v1/payments/orders/${unpaidId}`);
        expect((await detail.json()).invoice).toBeNull();
    });

    test("[INV-4] canceling when there is no invoice is refused", async () => {
        const res = await admin.post(
            `/api/v1/payments/orders/${unpaidId}/invoice/cancel`,
        );
        expect(res.status()).toBeGreaterThanOrEqual(400);
        expect(res.status()).toBeLessThan(500);
    });
});

test.describe("order API rules", () => {
    test("[ORD-5] an unpaid online order can be canceled, a paid one cannot", async () => {
        const fresh = await placeOnlineOrder(gateway, variationId);
        const canceled = await gateway.post(
            `/gateway/v1/orders/${fresh.id}/cancel`,
        );
        expect(canceled.status()).toBe(200);
        expect((await canceled.json()).state).toBe("CANCELED");

        const refused = await gateway.post(
            `/gateway/v1/orders/${paidId}/cancel`,
        );
        expect(refused.status()).toBe(409);
        expect(await refused.json()).toMatchObject({
            code: "order_not_cancellable",
        });
        const still = await gateway.get(`/gateway/v1/orders/${paidId}`);
        expect((await still.json()).state).toBe("COMPLETED");
    });

    test("[ORD-5] staff sessions cannot use the credential-only cancel route", async () => {
        const res = await admin.post(`/api/v1/orders/${unpaidId}/cancel`);
        expect(res.status()).toBe(403);
    });

    test("[ORD-6] who may read an online order", async () => {
        const cashier = await createStaffUser(admin, "cashier");
        const cashierHttp = await staffHttp(cashier);
        const other = await createGatewayClient(admin, locationId);
        const anon = await anonymousHttp();
        try {
            const url = `/api/v1/orders/${unpaidId}`;
            expect((await admin.get(url)).status()).toBe(200);
            expect((await cashierHttp.get(url)).status()).toBe(200);
            expect((await anon.get(url)).status()).toBe(401);
            // The credential that placed it sees it; another credential does not.
            expect(
                (await gateway.get(`/gateway/v1/orders/${unpaidId}`)).status(),
            ).toBe(200);
            const hidden = await other.http.get(
                `/gateway/v1/orders/${unpaidId}`,
            );
            expect(hidden.status()).toBe(404);
            // Nor can it see it in its own list.
            const list = (await (
                await other.http.get("/gateway/v1/orders")
            ).json()) as { orders: { id: string }[] };
            expect(list.orders.map((o) => o.id)).not.toContain(unpaidId);
        } finally {
            await banUser(admin, cashier.id);
            await cashierHttp.dispose();
            await anon.dispose();
            await revokeCredential(admin, other.credential.id);
            await other.http.dispose();
        }
    });

    test("[ORD-8] cashiers and viewers have no Online orders screen", async ({
        browser,
    }) => {
        for (const role of ["viewer", "cashier"] as const) {
            const user: StaffUser = await createStaffUser(admin, role);
            const http = await staffHttp(user);
            const context = await browser.newContext({
                storageState: await http.storageState(),
            });
            try {
                // The API refuses...
                for (const path of [
                    "/api/v1/payments/orders",
                    "/api/v1/payments/status",
                    `/api/v1/payments/orders/${unpaidId}`,
                ]) {
                    expect((await http.get(path)).status(), path).toBe(403);
                }
                // ...the navigation does not offer it...
                const page = await context.newPage();
                await page.goto("/dashboard");
                await expect(
                    page.getByRole("link", { name: "Transactions" }),
                ).toBeVisible();
                await expect(
                    page.getByRole("link", { name: "Online orders" }),
                ).toHaveCount(0);
                // ...and typing the address shows the refusal, not a table.
                await page.goto("/orders");
                await expect(page.getByRole("alert")).toBeVisible();
                await expect(
                    page.getByRole("row").filter({ hasText: credential.name }),
                ).toHaveCount(0);
            } finally {
                await context.close();
                await http.dispose();
                await banUser(admin, user.id);
            }
        }
    });

    test("[ORD-9] order_created and order_updated reach an open socket", async ({
        page,
        till,
    }) => {
        const frames: string[] = [];
        page.on("websocket", (ws) => {
            ws.on("framereceived", (frame) =>
                frames.push(String(frame.payload)),
            );
        });
        await page.goto("/dashboard");
        // The dev server has its own socket; wait for the app's.
        await expect
            .poll(() => frames.some((f) => f.includes('"type":"connection"')))
            .toBe(true);

        const created = await createOrder(admin, {
            deviceId: till.id,
            locationId,
            variationIds: [variationId],
        });
        await expect
            .poll(() =>
                frames.some(
                    (f) =>
                        f.includes('"order_created"') &&
                        f.includes(String(created.referenceId)),
                ),
            )
            .toBe(true);

        const paid = await admin.post(
            `/api/v1/orders/${created.referenceId}/pay-cash`,
            { data: { amountTendered: String(PRICE_CENTS) } },
        );
        expect(paid.ok()).toBeTruthy();
        await expect
            .poll(() =>
                frames.some(
                    (f) =>
                        f.includes('"order_updated"') &&
                        f.includes(String(created.referenceId)),
                ),
            )
            .toBe(true);
    });
});

test.describe("payments overview", () => {
    test("[INV-8] status, list and detail report each order's payment state", async () => {
        const manager = await createStaffUser(admin, "manager");
        const http = await staffHttp(manager);
        try {
            const status = await http.get("/api/v1/payments/status");
            expect(status.status()).toBe(200);
            const body = (await status.json()) as {
                online_payments_available: boolean;
            };
            // Local stack: no https PUBLIC_URL.
            expect(body.online_payments_available).toBe(false);

            const list = await http.get(
                `/api/v1/payments/orders?location_id=${locationId}&source=${encodeURIComponent(credential.name)}`,
            );
            expect(list.status()).toBe(200);
            const { orders } = (await list.json()) as {
                orders: { id: string; payment_status: string }[];
            };
            const byId = Object.fromEntries(
                orders.map((o) => [o.id, o.payment_status]),
            );
            expect(byId[unpaidId]).toBe("unpaid");
            expect(byId[paidId]).toBe("paid");

            const detail = await http.get(`/api/v1/payments/orders/${paidId}`);
            expect(detail.status()).toBe(200);
            expect(await detail.json()).toMatchObject({
                payment_status: "paid",
                invoice: null,
                payments: [],
            });
            // An order that does not exist, or a bad filter, is refused plainly.
            expect(
                (await http.get("/api/v1/payments/orders/nope")).status(),
            ).toBe(404);
            expect(
                (
                    await http.get(
                        `/api/v1/payments/orders?location_id=${locationId}&payment_status=bogus`,
                    )
                ).status(),
            ).toBe(400);
        } finally {
            await http.dispose();
            await banUser(admin, manager.id);
        }
    });

    test("[INV-1] the hosted checkout is refused while online payments are unavailable", async () => {
        // The success path needs a configured processor (blocked [sq]); this
        // checks the refusal and that no attempt is recorded.
        const res = await gateway.post(
            `/gateway/v1/orders/${unpaidId}/checkout`,
            {
                data: {
                    processor: "square",
                    success_url: "https://shop.example.test/ok",
                    cancel_url: "https://shop.example.test/no",
                },
            },
        );
        expect(res.status()).toBeGreaterThanOrEqual(400);
        const detail = await admin.get(`/api/v1/payments/orders/${unpaidId}`);
        expect((await detail.json()).payments).toEqual([]);
    });
});

test.describe("checkout API rules", () => {
    test("[CHK-4] an online order takes catalog prices; a client price only counts for variable items", async () => {
        const variable = await createItem(admin, locationId, {
            name: `Variable ${uniq()}`,
            variations: [{ name: "Open", pricingType: "VARIABLE" }],
        });
        const onlineVariable = await admin.patch(
            `/api/v1/catalog/items/${variable.id}`,
            { data: { channels: ["pos", "online"] } },
        );
        try {
            // Fixed: the price in the request is ignored.
            const fixed = await gateway.post("/gateway/v1/orders", {
                data: {
                    line_items: [
                        {
                            variation_id: variationId,
                            quantity: "2",
                            price_money: { amount: "1", currency: "CAD" },
                        },
                    ],
                },
            });
            if (fixed.status() === 200) {
                expect((await fixed.json()).totalMoney.amount).toBe(
                    String(PRICE_CENTS * 2),
                );
            } else {
                // The gateway may reject a price on a fixed line outright;
                // either way the cheap price must not be used.
                expect(fixed.status()).toBe(400);
            }
            // Variable: the client price is what is charged.
            if (onlineVariable.ok()) {
                const vid = variable.variations[0].itemId;
                const open = await gateway.post("/gateway/v1/orders", {
                    data: {
                        line_items: [
                            {
                                variation_id: vid,
                                quantity: "1",
                                price_money: { amount: "777", currency: "CAD" },
                            },
                        ],
                    },
                });
                expect(open.status(), await open.text()).toBe(200);
                expect((await open.json()).totalMoney.amount).toBe("777");
            }
        } finally {
            await deleteItem(admin, variable.id);
        }
    });

    test("[CHK-4] the local provider adds no tax", async ({ till }) => {
        // FLOWS.md says "tax computed". The local provider has no tax
        // configuration, so tax is always zero (see the E-A report).
        const order = await createOrder(admin, {
            deviceId: till.id,
            locationId,
            variationIds: [variationId],
        });
        expect(order.totalMoney?.amount).toBe(String(PRICE_CENTS));
        expect(order.netAmount?.taxMoney?.amount ?? "0").toBe("0");
    });

    test("[CHK-5] discounts on the order lower the total", async ({ till }) => {
        // Not implemented by the local provider and there is no UI to apply
        // one: the request below is accepted and the discount is dropped.
        test.fail(
            true,
            "bug: local provider ignores order discounts (E-A-report, bug 1)",
        );
        const res = await admin.post("/api/v1/orders/create", {
            data: {
                locationId,
                lineItems: [{ itemId: variationId, quantity: "1" }],
                discounts: [
                    {
                        id: "d1",
                        name: "10% off",
                        discountType: "FIXED_PERCENTAGE",
                        percentage: "10",
                    },
                ],
                source: { name: `Tessellate POS - From Device:${till.id}` },
            },
        });
        expect(res.ok(), await res.text()).toBeTruthy();
        expect((await res.json()).totalMoney.amount).toBe("1350");
    });

    test("[CHK-8] repeating the create call with one referenceId does not make a second order", async ({
        till,
    }) => {
        test.fail(
            true,
            "bug: the server ignores a client referenceId (E-A-report, bug 2)",
        );
        const referenceId = `idem-${uniq()}`;
        const body = {
            locationId,
            referenceId,
            lineItems: [{ itemId: variationId, quantity: "1" }],
            source: { name: `Tessellate POS - From Device:${till.id}` },
        };
        const first = await admin.post("/api/v1/orders/create", { data: body });
        const second = await admin.post("/api/v1/orders/create", {
            data: body,
        });
        expect(first.ok() && second.ok()).toBeTruthy();
        expect((await second.json()).id).toBe((await first.json()).id);
    });

    test("[CASH-7] the cash endpoint returns the order, rejects a second payment and enforces permissions", async ({
        till,
    }) => {
        const viewer = await createStaffUser(admin, "viewer");
        const viewerHttp = await staffHttp(viewer);
        const cashier = await createStaffUser(admin, "cashier");
        const cashierHttp = await staffHttp(cashier);
        const anon = await anonymousHttp();
        try {
            const order = await createOrder(admin, {
                deviceId: till.id,
                locationId,
                variationIds: [variationId],
            });
            const path = `/api/v1/orders/${order.referenceId}/pay-cash`;
            const pay = (amount: number) => ({
                data: { amountTendered: String(amount) },
            });

            // No orders:write: viewers and anonymous callers are turned away.
            expect(
                (await viewerHttp.post(path, pay(PRICE_CENTS))).status(),
            ).toBe(403);
            expect((await anon.post(path, pay(PRICE_CENTS))).status()).toBe(
                401,
            );
            // Too little cash is refused and leaves the order open.
            const short = await cashierHttp.post(path, pay(PRICE_CENTS - 1));
            expect(short.status()).toBeGreaterThanOrEqual(400);
            expect(short.status()).toBeLessThan(500);

            // A cashier (orders:write) pays, with change.
            const ok = await cashierHttp.post(path, pay(PRICE_CENTS + 500));
            expect(ok.status(), await ok.text()).toBe(200);
            const paid = (await ok.json()) as {
                order: { state: string; tenders: { type: string }[] };
                changeDue: { amount: string };
            };
            expect(paid.order.state).toBe("COMPLETED");
            expect(paid.order.tenders[0].type).toBe("CASH");
            expect(paid.changeDue.amount).toBe("500");

            // The same order cannot be paid twice.
            const again = await cashierHttp.post(path, pay(PRICE_CENTS));
            expect(again.status()).toBe(409);
        } finally {
            await banUser(admin, viewer.id);
            await banUser(admin, cashier.id);
            await viewerHttp.dispose();
            await cashierHttp.dispose();
            await anon.dispose();
        }
    });
});

// ORD-7 (search by device and tender) is covered by transactions.spec.ts; this
// only checks the two lists stay apart.
test("[ORD-7] a till sale is not listed as an online order", async ({
    page,
    till,
}) => {
    const sold = await sellForCash(admin, {
        deviceId: till.id,
        locationId,
        variationIds: [variationId],
    });
    await page.goto("/orders");
    await expect(
        page.getByRole("heading", { name: "Online orders" }),
    ).toBeVisible();
    await expect(page.getByRole("row").first()).toBeVisible();
    await expect(
        page.getByRole("link", {
            name: new RegExp(`^${String(sold.referenceId).slice(0, 8)}`),
        }),
    ).toHaveCount(0);
    // It is in the physical list, which TX-* covers in detail.
    const physical = await admin.get(
        `/api/v1/orders/physical?device_id=${till.id}&limit=5`,
    );
    const { orders } = (await physical.json()) as {
        orders: { referenceId: string }[];
    };
    expect(orders.map((o) => o.referenceId)).toContain(sold.referenceId);
});
