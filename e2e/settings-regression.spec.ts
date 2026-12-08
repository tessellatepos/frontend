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
    await expect(page.getByText("Test Store")).toBeVisible();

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

test("[SETT-2, SETT-3, SETT-5] General is a read-only overview: payments, locations, version", async ({
    page,
}) => {
    await page.goto("/settings?tab=general");
    await expect(
        page.getByRole("heading", { name: "General", exact: true }),
    ).toBeVisible();
    const payments = page.getByRole("region", { name: "Payments" });
    await expect(payments).toContainText("Active provider: Local");
    await payments.getByRole("link", { name: "Manage providers" }).click();
    await expect(page).toHaveURL(/tab=providers/);

    await page.goto("/settings?tab=general");
    const locations = page.getByRole("region", { name: "Locations" });
    await expect(locations).toContainText("Test Store");
    await locations.getByRole("link", { name: "Manage storefronts" }).click();
    await expect(page).toHaveURL(/tab=storefronts/);

    await page.goto("/settings?tab=general");
    await expect(page.getByRole("region", { name: "About" })).toContainText(
        /Tessellate version \S+/,
    );
    // Nothing on the page edits anything.
    const content = page.getByRole("main");
    await expect(content.getByRole("button")).toHaveCount(0);
    await expect(content.getByRole("textbox")).toHaveCount(0);
});

test("[SETT-3] the system-settings API takes only known fields", async ({
    api,
}) => {
    // An unusable body is a 400 with a message, never a server error.
    for (const data of [{}, { nonsense: 1 }, { locationId: 5 }]) {
        const res = await api.http.post("/api/v1/config/settings", { data });
        expect(res.status(), JSON.stringify(data)).toBe(400);
        expect(await res.text()).not.toContain("node_modules");
    }
    // The stored Square tokens are never returned.
    const read = await api.http.get("/api/v1/config/settings");
    expect(read.ok()).toBeTruthy();
    expect(await read.text()).not.toContain("encrypted");
});

test("[SETT-4] Appearance says there is nothing to change yet", async ({
    page,
}) => {
    await page.goto("/settings?tab=appearance");
    await expect(
        page.getByRole("heading", { name: "Appearance", exact: true }),
    ).toBeVisible();
    await expect(
        page.getByText(
            "Tessellate uses its light theme everywhere. There is no appearance setting to change yet.",
        ),
    ).toBeVisible();
    await expect(page.getByRole("combobox")).toHaveCount(0);
    await expect(page.getByRole("switch")).toHaveCount(0);
});

test("[SETT-9] switching the provider is validated, persisted and reversible", async ({
    api,
}) => {
    const active = async () =>
        (
            (await (await api.http.get("/api/v1/config/provider")).json()) as {
                active: string;
            }
        ).active;
    const switchTo = (provider: unknown) =>
        api.http.post("/api/v1/config/provider", { data: { provider } });
    expect(await active()).toBe("local");

    // Unknown providers are refused and nothing changes.
    for (const bad of ["nonsense", "", undefined]) {
        expect((await switchTo(bad)).status()).toBe(400);
    }
    expect(await active()).toBe("local");

    try {
        // Square can be chosen even with no Square account connected; the
        // reply reports that the catalog sync could not run. It is stored.
        const toSquare = await switchTo("square");
        expect(toSquare.status()).toBe(200);
        expect(await toSquare.json()).toMatchObject({
            active: "square",
            syncError: expect.any(String),
        });
        expect(await active()).toBe("square");
    } finally {
        const back = await switchTo("local");
        expect(back.status()).toBe(200);
    }
    expect(await active()).toBe("local");
});
