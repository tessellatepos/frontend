import { anonymous, expect } from "./fixtures.ts";
import { E2E } from "./env.ts";

anonymous(
    "[AUTH-1, AUTH-4, AUTH-5, AUTH-7] username sign-in, return path, and session",
    async ({ page }) => {
        await page.goto("/");
        await expect(page).toHaveURL(/\/login$/);
        await page.goto("/settings?tab=general");
        await expect(page).toHaveURL(/\/login\?returnTo=/);
        await page.getByLabel("Email or username").fill(E2E.admin.username);
        await page.getByLabel("Password").fill(E2E.admin.password);
        await page.getByRole("button", { name: "Sign in" }).click();
        await expect(page).toHaveURL(/\/settings\?tab=general$/);
        await expect(
            page.getByRole("heading", { name: "General" }),
        ).toBeVisible();
        await page.reload();
        await expect(
            page.getByRole("heading", { name: "General" }),
        ).toBeVisible();
        await page.goto("/");
        await expect(page).toHaveURL(/\/dashboard$/);
    },
);

anonymous("[AUTH-2] sign in with email", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email or username").fill("ebowner@example.test");
    await page.getByLabel("Password").fill(E2E.admin.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
});

anonymous(
    "[AUTH-3] wrong password stays on sign-in and focuses the error",
    async ({ page }) => {
        await page.goto("/login");
        await page.getByLabel("Email or username").fill(E2E.admin.username);
        await page.getByLabel("Password").fill("not-the-password");
        await page.getByRole("button", { name: "Sign in" }).click();
        const alert = page.getByRole("alert");
        await expect(alert).toHaveText(
            "Incorrect email, username or password.",
        );
        await expect(alert).toBeFocused();
        await expect(page).toHaveURL(/\/login$/);
    },
);

anonymous("[AUTH-6] sign out clears the session", async ({ page }) => {
    await page.goto("/login");
    await page.getByLabel("Email or username").fill(E2E.admin.username);
    await page.getByLabel("Password").fill(E2E.admin.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(
        page.getByRole("heading", { name: "Dashboard" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.goto("/settings");
    await expect(page).toHaveURL(/\/login\?returnTo=/);
});

anonymous(
    "[AUTH-10] public sign-in methods appear on login",
    async ({ page }) => {
        await page.goto("/login");
        const response = await page.request.get(
            "/api/v1/auth-providers/public",
        );
        expect(response.ok()).toBeTruthy();
        const providers = (await response.json()) as Array<{
            id: string;
            label: string;
        }>;
        if (providers.length > 0) {
            const group = page.getByRole("group", {
                name: "Other ways to sign in",
            });
            await expect(group).toBeVisible();
            for (const provider of providers) {
                await expect(
                    group.getByRole("button", { name: provider.label }),
                ).toBeVisible();
            }
        } else {
            await expect(
                page.getByRole("heading", { name: "Sign in" }),
            ).toBeVisible();
        }
    },
);

anonymous(
    "[AUTH-8, AUTH-9, SETT-12, USR-6] role navigation and API permissions",
    async ({ api, browser, page }) => {
        const suffix = Date.now();
        const anonymousResponse = await page.request.get(
            "/api/v1/config/settings",
        );
        expect(anonymousResponse.status()).toBe(401);

        await page.goto("/login");
        await page.getByLabel("Email or username").fill(E2E.admin.username);
        await page.getByLabel("Password").fill(E2E.admin.password);
        await page.getByRole("button", { name: "Sign in" }).click();
        await expect(page).toHaveURL(/\/dashboard$/);
        await expect(page.getByRole("link", { name: "Catalog" })).toBeVisible();
        await expect(
            page.getByRole("link", { name: "Online orders" }),
        ).toBeVisible();

        const roles = [
            {
                role: "manager",
                seesCatalog: true,
                seesOrders: true,
                landing: "dashboard",
                settingsStatus: 200,
                usersStatus: 403,
            },
            {
                role: "cashier",
                seesCatalog: false,
                seesOrders: false,
                landing: "settings",
                settingsStatus: 403,
                usersStatus: 403,
            },
            {
                role: "viewer",
                seesCatalog: false,
                seesOrders: false,
                landing: "dashboard",
                settingsStatus: 403,
                usersStatus: 403,
            },
        ] as const;

        const ownerDevices = await api.http.get("/api/v1/config/devices");
        expect(ownerDevices.ok()).toBeTruthy();
        expect((await api.http.get("/api/v1/users")).status()).toBe(200);

        for (const {
            role,
            seesCatalog,
            seesOrders,
            landing,
            settingsStatus,
            usersStatus,
        } of roles) {
            const user = await api.createUser({
                name: `E-B ${role} ${suffix}`,
                username: `eb_${role}_${suffix}`,
                email: `eb-${role}-${suffix}@example.test`,
                password: "E2EUserPassword123!",
                role,
            });
            const context = await browser.newContext({
                baseURL: E2E.baseURL,
                extraHTTPHeaders: { Origin: E2E.baseURL },
            });
            const rolePage = await context.newPage();
            await rolePage.goto("/login");
            await rolePage.getByLabel("Email or username").fill(user.username);
            await rolePage.getByLabel("Password").fill("E2EUserPassword123!");
            await rolePage.getByRole("button", { name: "Sign in" }).click();
            await expect(rolePage).toHaveURL(new RegExp(`/${landing}$`));

            const catalogLink = rolePage.getByRole("link", {
                name: "Catalog",
            });
            const ordersLink = rolePage.getByRole("link", {
                name: "Online orders",
            });
            if (seesCatalog) await expect(catalogLink).toBeVisible();
            else await expect(catalogLink).toHaveCount(0);
            if (seesOrders) await expect(ordersLink).toBeVisible();
            else await expect(ordersLink).toHaveCount(0);
            await expect(
                rolePage.getByRole("link", { name: "Settings" }),
            ).toBeVisible();

            const settings = await context.request.get(
                "/api/v1/config/settings",
            );
            expect(settings.status()).toBe(settingsStatus);
            const users = await context.request.get("/api/v1/users");
            expect(users.status()).toBe(usersStatus);

            await rolePage.goto("/settings?tab=users");
            await expect(
                rolePage.getByRole("heading", { name: "General" }),
            ).toBeVisible();
            await context.close();
        }
    },
);
