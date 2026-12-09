import { anonymous, expect, test } from "./fixtures.ts";

anonymous(
    "a visitor without a session is sent to the sign-in form",
    async ({ page }) => {
        await page.goto("/");
        await expect(page).toHaveURL(/\/login/);
        await expect(
            page.getByRole("heading", { name: "Sign in" }),
        ).toBeVisible();
        await expect(page.getByLabel("Email or username")).toBeVisible();
    },
);

test("the owner lands on the dashboard after sign-in", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/dashboard/);
    await expect(
        page.getByRole("heading", { name: "Dashboard" }).first(),
    ).toBeVisible();
});

test("the storefront loads and the catalog shows items", async ({
    page,
    till,
}) => {
    await page.goto(`/storefront/${till.id}`);
    // Every sellable item renders an "Add <name> to cart" button.
    const addButtons = page.getByRole("button", { name: /^Add .+ to cart$/ });
    await expect(addButtons.first()).toBeVisible();
    expect(await addButtons.count()).toBeGreaterThan(5);
    await expect(
        page.getByRole("button", { name: "Add Coke to cart" }),
    ).toBeVisible();
});
