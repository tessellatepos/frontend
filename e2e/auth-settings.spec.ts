import { request } from "@playwright/test";
import { anonymous, expect } from "./fixtures.ts";
import { E2E } from "./env.ts";
import {
    ownerRequest,
    pairDevice,
    removePairedDevices,
    signInThroughForm,
} from "./helpers/eb.ts";

const DEVICE_TOKEN_KEY = "tessellate.deviceToken";
const DEVICE_ID_KEY = "tessellate.deviceId";
const USER_PASSWORD = "E2EUserPassword123!";

/** A staff account for one test; the unique suffix keeps runs apart. */
async function createStaff(
    owner: Awaited<ReturnType<typeof ownerRequest>>,
    role: "manager" | "cashier" | "viewer",
) {
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const user = {
        name: `E-B ${role} ${suffix}`,
        username: `eb_${role}_${suffix}`,
        email: `eb-${role}-${suffix}@example.test`,
        password: USER_PASSWORD,
        role,
    };
    const res = await owner.post("/api/v1/users", { data: user });
    expect(res.ok()).toBeTruthy();
    return user;
}

anonymous(
    "[AUTH-1, AUTH-7] username sign-in lands on the dashboard and survives a reload",
    async ({ page }) => {
        await signInThroughForm(page, E2E.admin.username, E2E.admin.password);
        await expect(page).toHaveURL(/\/dashboard$/);
        await expect(
            page.getByRole("heading", { name: "Dashboard" }),
        ).toBeVisible();
        // The session cookie, not component state, keeps them signed in.
        await page.reload();
        await expect(page).toHaveURL(/\/dashboard$/);
        await expect(
            page.getByRole("heading", { name: "Dashboard" }),
        ).toBeVisible();
        const session = await page.request.get("/api/v1/auth/get-session");
        expect(await session.json()).toMatchObject({
            user: { username: E2E.admin.username, role: "owner" },
        });
        // A new tab in the same browser is signed in too.
        const second = await page.context().newPage();
        await second.goto("/settings?tab=general");
        await expect(
            second.getByRole("heading", { name: "General" }),
        ).toBeVisible();
    },
);

anonymous("[AUTH-2] sign in with the email address", async ({ page }) => {
    await signInThroughForm(page, "admin@example.test", E2E.admin.password);
    await expect(page).toHaveURL(/\/dashboard$/);
});

anonymous(
    "[AUTH-3] a wrong password stays on /login and puts focus on the error",
    async ({ page }) => {
        await signInThroughForm(page, E2E.admin.username, "not-the-password");
        const alert = page.getByRole("alert");
        await expect(alert).toHaveText(
            "Incorrect email, username or password.",
        );
        await expect(alert).toBeFocused();
        await expect(page).toHaveURL(/\/login$/);
        // An unknown user gets the same words, so accounts cannot be probed.
        await page.getByLabel("Email or username").fill("nobody-at-all");
        await page.getByRole("button", { name: "Sign in" }).click();
        await expect(alert).toHaveText(
            "Incorrect email, username or password.",
        );
    },
);

anonymous(
    "[AUTH-3, AUTH-14] ten failures lock one account for a while, with Retry-After",
    async ({ page }) => {
        const owner = await ownerRequest();
        const user = await createStaff(owner, "cashier");
        await owner.dispose();

        const http = await request.newContext({
            baseURL: E2E.baseURL,
            extraHTTPHeaders: { Origin: E2E.baseURL },
        });
        const attempt = (password: string) =>
            http.post("/api/v1/auth/sign-in/username", {
                data: { username: user.username, password },
            });
        for (let failure = 1; failure <= 10; failure++) {
            expect((await attempt("wrong-password")).status()).toBe(401);
        }
        const locked = await attempt("wrong-password");
        expect(locked.status()).toBe(429);
        expect(Number(locked.headers()["retry-after"])).toBeGreaterThan(0);
        // Even the right password waits: the lock is on the account.
        expect((await attempt(USER_PASSWORD)).status()).toBe(429);
        await http.dispose();

        // Someone else is not affected.
        await signInThroughForm(page, E2E.admin.username, E2E.admin.password);
        await expect(page).toHaveURL(/\/dashboard$/);
        await page.goto("about:blank"); // no signed-out redirect racing the next goto
        await page.context().clearCookies();

        await signInThroughForm(page, user.username, USER_PASSWORD);
        await expect(page.getByRole("alert")).toHaveText(
            "Too many attempts. Wait a moment and try again.",
        );
        await expect(page).toHaveURL(/\/login$/);
    },
);

anonymous(
    "[AUTH-4] signed-out visits to protected pages go to /login and return after sign-in",
    async ({ page }) => {
        const owner = await ownerRequest();
        const devices = (await (
            await owner.get("/api/v1/config/devices")
        ).json()) as Array<{ id: string; deviceType: string }>;
        await owner.dispose();
        const tillId = devices.find((d) => d.deviceType === "LOCAL")?.id;
        if (!tillId) throw new Error("No LOCAL till: is DEV_SEED on?");

        const targets: Array<[string, RegExp]> = [
            ["/dashboard", /\/dashboard$/],
            ["/catalog", /\/catalog/],
            ["/orders", /\/orders/],
            ["/settings?tab=devices", /\/settings\?tab=devices$/],
            [`/storefront/${tillId}`, new RegExp(`/storefront/${tillId}$`)],
        ];
        for (const [path, landed] of targets) {
            await page.context().clearCookies();
            await page.goto(path);
            await expect(page, path).toHaveURL(
                (url) =>
                    url.pathname === "/login" &&
                    url.searchParams.get("returnTo") === path,
            );
            await page.getByLabel("Email or username").fill(E2E.admin.username);
            await page.getByLabel("Password").fill(E2E.admin.password);
            await page.getByRole("button", { name: "Sign in" }).click();
            await expect(page, path).toHaveURL(landed);
            // Leave the page before the cookies go: its signed-out redirect
            // would race the next page.goto (net::ERR_ABORTED).
            await page.goto("about:blank");
        }
    },
);

anonymous(
    "[AUTH-4] returnTo only ever leads to a local path",
    async ({ page }) => {
        for (const unsafe of [
            "https://evil.example/steal",
            "//evil.example/steal",
            "/\\evil.example",
            "javascript:alert(1)",
        ]) {
            await page.context().clearCookies();
            await page.goto(`/login?returnTo=${encodeURIComponent(unsafe)}`);
            await page.getByLabel("Email or username").fill(E2E.admin.username);
            await page.getByLabel("Password").fill(E2E.admin.password);
            await page.getByRole("button", { name: "Sign in" }).click();
            await expect(page, unsafe).toHaveURL(/\/dashboard$/);
            expect(new URL(page.url()).origin).toBe(
                new URL(E2E.baseURL).origin,
            );
            // Leave the dashboard before the cookies go: otherwise its
            // signed-out redirect races the next page.goto (ERR_ABORTED).
            await page.goto("about:blank");
        }
    },
);

anonymous(
    "[AUTH-5] / sends each kind of visitor to its own home",
    async ({ browser, page }) => {
        // Signed out.
        await page.goto("/");
        await expect(page).toHaveURL(/\/login$/);

        // A cashier cannot read the dashboard, so they start at Settings.
        const owner = await ownerRequest();
        const cashier = await createStaff(owner, "cashier");
        const device = await pairDevice(owner, `E-B home ${Date.now()}`);
        await signInThroughForm(page, cashier.username, USER_PASSWORD);
        await expect(page).toHaveURL(/\/settings/);
        await page.goto("/");
        await expect(page).toHaveURL(/\/settings/);

        // A paired till (device token, no login) goes straight to its storefront.
        const tillContext = await browser.newContext({
            baseURL: E2E.baseURL,
            storageState: { cookies: [], origins: [] },
        });
        await tillContext.addInitScript(
            ([tokenKey, idKey, token, id]) => {
                localStorage.setItem(tokenKey, token);
                localStorage.setItem(idKey, id);
            },
            [DEVICE_TOKEN_KEY, DEVICE_ID_KEY, device.token, device.id],
        );
        const till = await tillContext.newPage();
        await till.goto("/");
        await expect(till).toHaveURL(new RegExp(`/storefront/${device.id}$`));
        await tillContext.close();

        await removePairedDevices(owner);
        await owner.dispose();
    },
);

anonymous(
    "[AUTH-6] sign out ends the session; a foreign origin cannot sign you out",
    async ({ page }) => {
        await signInThroughForm(page, E2E.admin.username, E2E.admin.password);
        await expect(page).toHaveURL(/\/dashboard$/);

        // A page on another origin cannot end the session (CSRF guard).
        const forged = await page.request.post("/api/v1/auth/sign-out", {
            headers: { Origin: "http://evil.example" },
            data: {},
        });
        expect(forged.status()).toBe(403);
        const stillIn = await page.request.get("/api/v1/auth/get-session");
        expect(await stillIn.json()).toMatchObject({
            user: { username: E2E.admin.username },
        });

        await page.getByRole("button", { name: "Sign out" }).click();
        await expect(page).toHaveURL(/\/login$/);
        for (const path of ["/settings", "/dashboard", "/orders"]) {
            await page.goto(path);
            await expect(page, path).toHaveURL(/\/login\?returnTo=/);
        }
        const gone = await page.request.get("/api/v1/auth/get-session");
        expect(await gone.json()).toBeNull();
    },
);

anonymous(
    "[AUTH-10] only enabled, configured sign-in methods are offered on /login",
    async ({ page }) => {
        const providers = await page.request.get(
            "/api/v1/auth-providers/public",
        );
        expect(providers.ok()).toBeTruthy();
        const listed = (await providers.json()) as Array<{
            id: string;
            label: string;
            kind: string;
        }>;
        await page.goto("/login");
        await expect(
            page.getByRole("heading", { name: "Sign in" }),
        ).toBeVisible();
        const buttons = page.getByRole("group", {
            name: "Other ways to sign in",
        });
        const redirecting = listed.filter((p) => p.kind !== "custom");
        if (redirecting.length === 0) {
            await expect(buttons).toHaveCount(0);
        } else {
            for (const provider of redirecting) {
                await expect(
                    buttons.getByRole("button", { name: provider.label }),
                ).toBeVisible();
            }
        }
        // The setup link for a till is always there.
        await page
            .getByRole("link", { name: "Set up this device as a till" })
            .click();
        await expect(page).toHaveURL(/\/pair$/);
    },
);

/**
 * Role matrix. What each role may call and see follows ROLE_SCOPES in
 * backend/src/auth/roles.ts; `landing` is the page "/" sends them to.
 */
const ROLES = [
    {
        role: "manager",
        links: { Catalog: true, "Online orders": true },
        landing: "dashboard",
        api: {
            "/api/v1/config/settings": 200,
            "/api/v1/config/devices": 200,
            "/api/v1/members": 200,
            "/api/v1/users": 403,
            "/api/v1/auth-providers": 403,
            "/api/v1/locations": 200,
        },
    },
    {
        role: "cashier",
        links: { Catalog: false, "Online orders": false },
        landing: "settings",
        api: {
            "/api/v1/config/settings": 403,
            "/api/v1/config/devices": 403,
            "/api/v1/members": 403,
            "/api/v1/users": 403,
            "/api/v1/auth-providers": 403,
            "/api/v1/locations": 200,
        },
    },
    {
        role: "viewer",
        links: { Catalog: false, "Online orders": false },
        landing: "dashboard",
        api: {
            "/api/v1/config/settings": 403,
            "/api/v1/config/devices": 403,
            "/api/v1/members": 403,
            "/api/v1/users": 403,
            "/api/v1/auth-providers": 403,
            "/api/v1/locations": 200,
        },
    },
] as const;

anonymous(
    "[AUTH-8, AUTH-9] the owner sees every area and every route answers; anonymous gets 401",
    async ({ page }) => {
        const routes = [
            "/api/v1/config/settings",
            "/api/v1/config/devices",
            "/api/v1/members",
            "/api/v1/users",
            "/api/v1/auth-providers",
            "/api/v1/locations",
        ];
        for (const route of routes) {
            expect(
                (await page.request.get(route)).status(),
                `anonymous ${route}`,
            ).toBe(401);
        }
        await signInThroughForm(page, E2E.admin.username, E2E.admin.password);
        await expect(page).toHaveURL(/\/dashboard$/);
        for (const name of ["Catalog", "Online orders", "Settings"]) {
            await expect(page.getByRole("link", { name })).toBeVisible();
        }
        for (const route of routes) {
            expect(
                (await page.request.get(route)).status(),
                `owner ${route}`,
            ).toBe(200);
        }
    },
);

for (const { role, links, landing, api } of ROLES) {
    anonymous(
        `[AUTH-8, AUTH-9, SETT-1, SETT-12, USR-6] ${role}: sidebar, landing page and API access`,
        async ({ page }) => {
            const owner = await ownerRequest();
            const user = await createStaff(owner, role);
            await owner.dispose();

            await signInThroughForm(page, user.username, USER_PASSWORD);
            await expect(page).toHaveURL(new RegExp(`/${landing}`));
            for (const [name, visible] of Object.entries(links)) {
                const link = page.getByRole("link", { name });
                if (visible) await expect(link).toBeVisible();
                else await expect(link).toHaveCount(0);
            }
            await expect(
                page.getByRole("link", { name: "Settings" }),
            ).toBeVisible();

            for (const [route, status] of Object.entries(api)) {
                expect(
                    (await page.request.get(route)).status(),
                    `${role} ${route}`,
                ).toBe(status);
            }

            // Settings tabs the role lacks fall back to General.
            await page.goto("/settings?tab=users");
            await expect(
                page.getByRole("heading", { name: "General", exact: true }),
            ).toBeVisible();
        },
    );
}
