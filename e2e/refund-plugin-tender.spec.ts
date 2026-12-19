import { expect, test } from "./fixtures.ts";
import {
    addToCart,
    openTill,
    receiptOrderId,
    startCheckout,
} from "./helpers/pos.ts";

// Set E2E_SHOT_DIR to also save screenshots of the detail before and after.
const shotDir = process.env.E2E_SHOT_DIR;

test.describe("refund a plugin tender order (e2e-tab)", () => {
    test("pays with House tab, refunds from the order detail, and shows Refunded", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await startCheckout(page);
        await page
            .getByRole("button", { name: "House tab", exact: true })
            .click();
        const pin = page.getByTestId("e2e-tab-pin");
        await pin.getByLabel("PIN").click();
        await page.keyboard.type("1234");
        await pin.getByRole("button", { name: "Charge to tab" }).click();
        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        const orderId = await receiptOrderId(page);

        await page.goto(`/orders/${orderId}`);
        const tenders = page.getByRole("region", { name: "Tenders" });
        await expect(tenders).toContainText("House tab");
        await expect(tenders).toContainText("Paid");
        await expect(
            page.getByText("No payment has been attempted"),
        ).toHaveCount(0);
        if (shotDir) {
            await page.screenshot({ path: `${shotDir}/1-before-refund.png` });
        }

        page.once("dialog", (d) => void d.accept());
        await page.getByRole("button", { name: "Refund order" }).click();

        await expect(tenders).toContainText("Refunded");
        await expect(
            page.getByRole("button", { name: "Refund order" }),
        ).toHaveCount(0);
        await expect(
            page.getByText("Refunded", { exact: true }).first(),
        ).toBeVisible();
        if (shotDir) {
            await page.screenshot({ path: `${shotDir}/2-after-refund.png` });
        }
    });

    test("shows a cashier-safe message when the refund is refused", async ({
        page,
        till,
    }) => {
        await openTill(page, till.id);
        await addToCart(page, "Coke");
        await startCheckout(page);
        await page
            .getByRole("button", { name: "House tab", exact: true })
            .click();
        const pin = page.getByTestId("e2e-tab-pin");
        await pin.getByLabel("PIN").click();
        await page.keyboard.type("1234");
        await pin.getByRole("button", { name: "Charge to tab" }).click();
        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        const orderId = await receiptOrderId(page);

        await page.route("**/api/v1/payments/orders/*/cancel", (route) =>
            route.fulfill({
                status: 409,
                json: {
                    message: "raw backend text",
                    code: "refund_in_progress",
                },
            }),
        );
        await page.goto(`/orders/${orderId}`);
        page.once("dialog", (d) => void d.accept());
        await page.getByRole("button", { name: "Refund order" }).click();

        const alert = page.getByRole("alert");
        await expect(alert).toContainText("already running or needs checking");
        await expect(alert).not.toContainText("raw backend text");
        await expect(
            page.getByRole("region", { name: "Tenders" }),
        ).toContainText("Paid");
    });
});
