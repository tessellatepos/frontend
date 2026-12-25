import { mkdirSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import {
    createItem,
    deleteItem,
    localLocationId,
    openTill,
    payCashInDialog,
    receiptOrderId,
    startCheckout,
    subtotal,
    uniq,
    type WireOrder,
} from "./helpers/pos.ts";

// One variable-price item sold at two prices is two cart lines, charged at
// their own prices, all the way to the receipt.

/** Saves a screenshot when E2E_SHOT_DIR names a folder; otherwise does nothing. */
async function shot(page: Page, name: string) {
    const dir = process.env.E2E_SHOT_DIR;
    if (!dir) return;
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: path.join(dir, name), fullPage: true });
}

test("[CART-LINES] one item at 5.00 and 7.00 is two lines, edited one at a time, and the receipt shows both prices", async ({
    page,
    api,
    till,
}) => {
    const name = `Open price ${uniq()}`;
    const location = await localLocationId(api.http);
    const item = await createItem(api.http, location, {
        name,
        variations: [{ name: "Regular", pricingType: "VARIABLE" }],
    });
    try {
        await openTill(page, till.id);
        const addAt = async (price: string) => {
            await page
                .getByRole("button", { name: `Add ${name} to cart` })
                .click();
            const dialog = page.getByRole("dialog", {
                name: `Enter price for ${name}`,
            });
            await dialog.getByPlaceholder("0.00").fill(price);
            await dialog.getByRole("button", { name: "Add to cart" }).click();
            await expect(dialog).toHaveCount(0);
        };
        await addAt("5.00");
        await addAt("7.00");

        const edit = page.getByRole("button", {
            name: `Edit price for ${name}`,
        });
        await expect(edit).toHaveCount(2);
        await expect(subtotal(page)).toHaveText("Subtotal: $12.00");
        const line = (price: string) =>
            page.locator("div.flex.w-full", {
                has: page.getByRole("button", {
                    name: `Edit price for ${name}`,
                }),
                hasText: `$${price}`,
            });
        const five = line("5.00").last();
        const seven = line("7.00").last();

        // Plus on the 5.00 line adds to the 5.00 line only.
        await five
            .getByRole("button", { name: `Increase quantity of ${name}` })
            .click();
        await expect(
            five.getByRole("button", {
                name: `Quantity of ${name}`,
                exact: true,
            }),
        ).toHaveText("2");
        await expect(
            seven.getByRole("button", {
                name: `Quantity of ${name}`,
                exact: true,
            }),
        ).toHaveText("1");
        await expect(subtotal(page)).toHaveText("Subtotal: $17.00");
        await shot(page, "01-cart-two-prices.png");

        // Minus brings it back; the 7.00 line is untouched throughout.
        await five
            .getByRole("button", { name: `Decrease quantity of ${name}` })
            .click();
        await expect(subtotal(page)).toHaveText("Subtotal: $12.00");
        await expect(edit).toHaveCount(2);

        const created = page.waitForRequest(
            (r) =>
                r.url().endsWith("/api/v1/orders/create") &&
                r.method() === "POST",
        );
        await startCheckout(page);
        const body = (await (await created).postDataJSON()) as {
            lineItems: {
                itemId: string;
                quantity: string;
                priceMoney: { amount: string };
            }[];
        };
        // Both lines and both prices reach the backend.
        expect(
            body.lineItems.map((l) => [l.priceMoney.amount, l.quantity]),
        ).toEqual([
            ["500", "1"],
            ["700", "1"],
        ]);
        expect(new Set(body.lineItems.map((l) => l.itemId)).size).toBe(1);

        await payCashInDialog(page, "12.00");
        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        const card = page.locator("div.max-w-md");
        const lines = card.getByText(new RegExp(`^1× ${name}`));
        await expect(lines).toHaveCount(2);
        await expect(
            card.locator("div.justify-between", { hasText: "$5.00" }).first(),
        ).toContainText(name);
        await expect(
            card.locator("div.justify-between", { hasText: "$7.00" }).first(),
        ).toContainText(name);
        const total = card.getByText("Total", { exact: true }).locator("..");
        await expect(total).toContainText("$12.00");
        await shot(page, "02-receipt-two-prices.png");

        // The backend charged each line at its own price.
        const orderId = await receiptOrderId(page);
        const order = (await (
            await api.http.get(`/api/v1/orders/${orderId}`)
        ).json()) as Omit<WireOrder, "lineItems"> & {
            lineItems: { priceMoney: { amount: string } }[];
        };
        expect(order.state).toBe("COMPLETED");
        expect(order.totalMoney!.amount).toBe("1200");
        expect(order.lineItems.map((l) => l.priceMoney.amount)).toEqual([
            "500",
            "700",
        ]);
    } finally {
        await deleteItem(api.http, item.id);
    }
});
