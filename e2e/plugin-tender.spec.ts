import { expect, test } from "./fixtures.ts";
import {
    addToCart,
    openTill,
    receiptOrderId,
    startCheckout,
    type WireOrder,
} from "./helpers/pos.ts";

test.describe("plugin tender checkout (e2e-tab)", () => {
    test("orders CART_SIDEBAR mounts, manages focus and single alert on decline, pays on right PIN, and persists receipt label", async ({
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

        // Focus moves to the tender heading on selection.
        const heading = page.getByText("House tab", { exact: true });
        await expect(heading).toBeFocused();

        const pinForm = page.getByTestId("e2e-tab-pin");
        await expect(pinForm).toBeVisible();
        const pinInput = pinForm.getByLabel("PIN");

        // Wrong PIN announces a single live alert, moves focus to it, and stays on checkout.
        await pinInput.click();
        await page.keyboard.type("0000");
        await pinForm.getByRole("button", { name: "Charge to tab" }).click();
        const alert = page.getByRole("alert");
        await expect(alert).toHaveCount(1);
        await expect(alert).toHaveText("Wrong PIN");
        await expect(alert).toBeFocused();
        await expect(page).toHaveURL(/\/storefront\/cart$/);

        // Returning to selector restores focus to the selected tender button.
        await page
            .getByRole("button", { name: "Choose another method" })
            .click();
        await expect(tabBtn).toBeFocused();

        // Right PIN approves the payment and shows House tab on the receipt.
        await tabBtn.click();
        await expect(heading).toBeFocused();
        const retryPin = page.getByTestId("e2e-tab-pin").getByLabel("PIN");
        await retryPin.click();
        await page.keyboard.type("1234");
        await page
            .getByTestId("e2e-tab-pin")
            .getByRole("button", { name: "Charge to tab" })
            .click();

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

    test("refuses an unconfirmed HTTP 200 pay-plugin payload without navigating to receipt", async ({
        page,
        till,
    }) => {
        await page.route("**/api/v1/orders/*/pay-plugin/*", (route) =>
            route.fulfill({ status: 200, json: { message: "not paid" } }),
        );
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await startCheckout(page);

        await page
            .getByRole("button", { name: "House tab", exact: true })
            .click();
        const pinInput = page.getByTestId("e2e-tab-pin").getByLabel("PIN");
        await pinInput.click();
        await page.keyboard.type("1234");
        await page
            .getByTestId("e2e-tab-pin")
            .getByRole("button", { name: "Charge to tab" })
            .click();

        const alert = page.getByRole("alert");
        await expect(alert).toHaveCount(1);
        await expect(alert).toHaveText(
            "Payment could not be confirmed. Check the order before taking another payment.",
        );
        await expect(alert).toBeFocused();
        await expect(page).toHaveURL(/\/storefront\/cart$/);
    });

    test("trusts an empty backend tender list and hides plugin tenders once loaded", async ({
        page,
        till,
    }) => {
        await page.route("**/api/v1/orders/tenders", (route) =>
            route.fulfill({ status: 200, json: { tenders: [] } }),
        );
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        const tendersResp = page.waitForResponse(
            (r) =>
                r.url().includes("/api/v1/orders/tenders") &&
                r.request().method() === "GET",
        );
        await startCheckout(page);
        await tendersResp;

        const panel = page.getByText("Select payment method").locator("..");
        await expect(panel.getByRole("button")).toHaveText(["Cash"]);
        await expect(
            page.getByRole("button", { name: "House tab", exact: true }),
        ).toHaveCount(0);
    });
});
