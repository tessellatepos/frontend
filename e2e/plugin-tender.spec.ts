import { expect, test } from "./fixtures.ts";
import {
    addToCart,
    openTill,
    receiptOrderId,
    startCheckout,
    type WireOrder,
} from "./helpers/pos.ts";

test.describe("plugin tender checkout (e2e-tab)", () => {
    test("orders CART_SIDEBAR mounts, declines wrong PIN, pays on right PIN, and persists receipt label", async ({
        page,
        api,
        till,
    }) => {
        await openTill(page, till.id);

        // Mount A (order -1) renders ahead of Mount B (order 10) even though registered second.
        const boxes = page.getByTestId("e2e-tab-box");
        await expect(boxes).toHaveCount(2);
        await expect(boxes.nth(0)).toContainText("Mount A (order -1)");
        await expect(boxes.nth(1)).toContainText("Mount B (order 10)");

        await addToCart(page, "Coke");
        await startCheckout(page);

        await expect(
            page.getByRole("button", { name: "Cash", exact: true }),
        ).toBeVisible();
        const tabBtn = page.getByRole("button", {
            name: "House tab",
            exact: true,
        });
        await expect(tabBtn).toBeVisible();
        await tabBtn.click();

        const pinForm = page.getByTestId("e2e-tab-pin");
        await expect(pinForm).toBeVisible();
        const pinInput = pinForm.getByLabel("PIN");

        // Wrong PIN is declined by the plugin and keeps the cashier on checkout.
        await pinInput.click();
        await page.keyboard.type("0000");
        await pinForm.getByRole("button", { name: "Charge to tab" }).click();
        await expect(
            page.getByRole("alert").filter({ hasText: "Wrong PIN" }).first(),
        ).toBeVisible();
        await expect(page).toHaveURL(/\/storefront\/cart$/);

        // Right PIN approves the payment and shows House tab on the receipt.
        await pinInput.fill("");
        await pinInput.click();
        await page.keyboard.type("1234");
        await pinForm.getByRole("button", { name: "Charge to tab" }).click();

        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        await expect(
            page.getByRole("heading", { name: "Order Confirmed" }),
        ).toBeVisible();
        const orderId = await receiptOrderId(page);
        const methodRow = page
            .getByText("Payment method", { exact: true })
            .locator("..");
        await expect(methodRow).toContainText("House tab");

        // Reloading the receipt preserves the recorded tender label.
        await page.reload();
        await expect(
            page.getByRole("heading", { name: "Order Confirmed" }),
        ).toBeVisible();
        await expect(methodRow).toContainText("House tab");

        // Backend persisted the order as COMPLETED.
        const res = await api.http.get(`/api/v1/orders/${orderId}`);
        expect(res.ok()).toBeTruthy();
        const order = (await res.json()) as WireOrder;
        expect(order.state).toBe("COMPLETED");
    });

    test("trusts an empty backend tender list and hides plugin tenders", async ({
        page,
        till,
    }) => {
        await page.route("**/api/v1/orders/tenders", (route) =>
            route.fulfill({ status: 200, json: { tenders: [] } }),
        );
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await startCheckout(page);

        await expect(
            page.getByRole("button", { name: "Cash", exact: true }),
        ).toBeVisible();
        await expect(
            page.getByRole("button", { name: "House tab", exact: true }),
        ).toHaveCount(0);
    });
});
