import { expect, test } from "./fixtures.ts";

test("[SETT-1, SETT-2, SETT-4, SETT-5, SETT-8, SETT-11, MEM-1, SIGN-1] settings tabs and read views", async ({
    page,
}) => {
    const tabs = [
        ["general", "General"],
        ["appearance", "Appearance"],
        ["storefronts", "Storefronts"],
        ["devices", "Devices"],
        ["providers", "Providers"],
        ["users", "Users"],
        ["members", "Members"],
        ["sign-in", "Sign-in methods"],
        ["api-credentials", "API credentials"],
        ["payments", "Payments"],
        ["plugins", "Plugins"],
    ] as const;
    for (const [tab, heading] of tabs) {
        await page.goto(`/settings?tab=${tab}`);
        await expect(
            page.getByRole("heading", { name: heading, exact: true }),
        ).toBeVisible();
    }

    await page.goto("/settings?tab=not-a-real-tab");
    await expect(
        page.getByRole("heading", { name: "General", exact: true }),
    ).toBeVisible();
    await expect(page.getByText("E-B Test Store")).toBeVisible();

    await page.goto("/settings?tab=appearance");
    await expect(
        page.getByText(/There is no appearance setting to change yet/),
    ).toBeVisible();

    await page.goto("/settings?tab=providers");
    await expect(page.getByLabel("Active provider")).toHaveValue("local");

    await page.goto("/settings?tab=payments");
    await expect(
        page
            .getByRole("status")
            .filter({ hasText: "Online payments are unavailable" }),
    ).toBeVisible();

    await page.goto("/settings?tab=members");
    await page.getByLabel("Search").fill("no-such-member");
    await expect(page.getByText("No members match.")).toBeVisible();
    await expect(
        page.getByRole("heading", { name: "Member logins" }),
    ).toBeVisible();

    await page.goto("/settings?tab=sign-in");
    const providers = await page.request.get("/api/v1/auth-providers");
    expect(providers.ok()).toBeTruthy();
    await expect(
        page.getByRole("heading", { name: "Sign-in methods" }),
    ).toBeVisible();
});

test("[SETT-6, SETT-7] create and delete a storefront", async ({ page }) => {
    const name = `E-B storefront ${Date.now()}`;
    await page.goto("/settings?tab=storefronts");
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Currency").fill("GBP");
    await page.getByLabel("Country").fill("GB");
    await page.getByRole("button", { name: "Create storefront" }).click();

    const storefront = page.getByRole("listitem").filter({ hasText: name });
    await expect(storefront).toBeVisible();
    await storefront.getByRole("button", { name: "Delete" }).click();
    await expect(storefront).toHaveCount(0);
});

test("[SETT-3] general settings remain editable", async ({ page }) => {
    test.fail(
        true,
        "Open bug #1: General is a read-only overview; see E-B-report.md.",
    );
    await page.goto("/settings?tab=general");
    await expect(
        page.getByRole("button", { name: /save settings/i }),
    ).toBeVisible();
});

test("[SETT-4] appearance controls can be changed", async ({ page }) => {
    test.fail(
        true,
        "Open bug #2: Appearance has no theme controls; see E-B-report.md.",
    );
    await page.goto("/settings?tab=appearance");
    await expect(page.getByRole("combobox", { name: /theme/i })).toBeVisible();
});
