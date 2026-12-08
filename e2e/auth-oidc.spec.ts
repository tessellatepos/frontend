import type { Locator } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { E2E } from "./env.ts";
import {
    IDP_URL,
    OIDC_PROVIDER,
    ownerRequest,
    resetOidcProvider,
    setIdpError,
    setIdpIdentity,
    uniqueIdentity,
} from "./helpers/eb.ts";

const LABEL = "Sign in with Example SSO";
/** A logged-out browser (the default context would carry the owner's session). */
const VISITOR = {
    baseURL: E2E.baseURL,
    storageState: { cookies: [], origins: [] },
};
const DISCOVERY = `${IDP_URL}/.well-known/openid-configuration`;

/**
 * Types a client secret. Once one is stored the field is replaced by a
 * "Replace secret" button, so press it first when it is there.
 */
async function typeSecret(form: Locator, secret: string) {
    const replace = form.getByRole("button", { name: "Replace secret" });
    if ((await replace.count()) > 0) await replace.click();
    await form.getByLabel("Client secret").fill(secret);
}

/** Configures and enables the OIDC method through the API (setup only). */
async function enableProviderViaApi(
    owner: Awaited<ReturnType<typeof ownerRequest>>,
) {
    const res = await owner.put(`/api/v1/auth-providers/${OIDC_PROVIDER}`, {
        data: {
            enabled: true,
            discoveryUrl: DISCOVERY,
            clientId: "e2e-client",
            clientSecret: "e2e-secret-value",
        },
    });
    expect(res.ok()).toBeTruthy();
}

test.describe("OIDC sign-in methods (stub IdP)", () => {
    test.afterEach(async () => {
        const owner = await ownerRequest();
        await resetOidcProvider(owner);
        await setIdpError(null);
        await owner.dispose();
    });

    test("[SIGN-2] owner configures an OIDC method and /login shows its button", async ({
        page,
        browser,
    }) => {
        await page.goto("/settings?tab=sign-in");
        await expect(
            page.getByRole("heading", { name: "Sign-in methods" }),
        ).toBeVisible();
        await expect(page.getByText(LABEL)).toBeVisible();
        await page.getByRole("button", { name: `Edit ${LABEL}` }).click();

        const form = page.getByRole("form", {
            name: `Settings for ${LABEL}`,
        });
        await form.getByLabel("Enabled").check();
        await form.getByLabel("Discovery URL").fill(DISCOVERY);
        await form.getByLabel("Client ID").fill("e2e-client");
        await typeSecret(form, "e2e-secret-value");
        await form.getByLabel("Scopes").fill("openid, email, profile");
        await form.getByRole("button", { name: "Save" }).click();

        await expect(form.getByRole("status")).toHaveText("Saved.");
        await expect(
            form.getByText("Client secret: a secret is set"),
        ).toBeVisible();
        const row = page.getByRole("listitem").filter({ hasText: LABEL });
        await expect(row).toContainText("Enabled");
        await expect(row).toContainText("Configured");

        // The secret is never returned by the API, even to the owner.
        const listing = await page.request.get("/api/v1/auth-providers");
        expect(await listing.text()).not.toContain("e2e-secret-value");

        const visitor = await browser.newContext(VISITOR);
        const login = await visitor.newPage();
        await login.goto("/login");
        await expect(
            login
                .getByRole("group", { name: "Other ways to sign in" })
                .getByRole("button", { name: LABEL }),
        ).toBeVisible();
        await visitor.close();
    });

    test("[SIGN-3] disabling a method removes its button from /login", async ({
        page,
        browser,
    }) => {
        const owner = await ownerRequest();
        await enableProviderViaApi(owner);
        await owner.dispose();

        const visitor = await browser.newContext(VISITOR);
        const login = await visitor.newPage();
        await login.goto("/login");
        await expect(login.getByRole("button", { name: LABEL })).toBeVisible();

        await page.goto("/settings?tab=sign-in");
        await page.getByRole("button", { name: `Edit ${LABEL}` }).click();
        const form = page.getByRole("form", {
            name: `Settings for ${LABEL}`,
        });
        await form.getByLabel("Enabled").uncheck();
        await form.getByRole("button", { name: "Save" }).click();
        await expect(form.getByRole("status")).toHaveText("Saved.");

        await login.reload();
        await expect(
            login.getByRole("heading", { name: "Sign in" }),
        ).toBeVisible();
        await expect(login.getByRole("button", { name: LABEL })).toHaveCount(0);
        await visitor.close();
    });

    test("[SIGN-4] a rejected save shows the reason and changes nothing", async ({
        page,
        browser,
    }) => {
        await page.goto("/settings?tab=sign-in");
        await page.getByRole("button", { name: `Edit ${LABEL}` }).click();
        const form = page.getByRole("form", {
            name: `Settings for ${LABEL}`,
        });
        await form.getByLabel("Enabled").check();
        // Passes the browser's own URL check, fails the server's http(s) rule.
        await form.getByLabel("Discovery URL").fill("ftp://idp.example/config");
        await form.getByLabel("Client ID").fill("e2e-client");
        await typeSecret(form, "e2e-secret-value");
        await form.getByRole("button", { name: "Save" }).click();
        await expect(form.getByRole("alert")).toContainText(
            "discoveryUrl must be an http(s) URL",
        );
        await expect(form.getByRole("status")).toHaveCount(0);

        // Nothing was stored: the method is still off and unconfigured, so
        // /login offers no button and password sign-in still works.
        const list = await page.request.get("/api/v1/auth-providers");
        const oidc = (
            (await list.json()) as Array<Record<string, unknown>>
        ).find((p) => p.id === OIDC_PROVIDER);
        expect(oidc).toMatchObject({ enabled: false, configured: false });

        // Enabled but with no credentials: saved, yet still hidden from /login.
        await page.reload();
        await page.getByRole("button", { name: `Edit ${LABEL}` }).click();
        const again = page.getByRole("form", { name: `Settings for ${LABEL}` });
        await again.getByLabel("Enabled").check();
        await again.getByRole("button", { name: "Save" }).click();
        await expect(again.getByRole("status")).toHaveText("Saved.");
        await expect(
            page.getByRole("listitem").filter({ hasText: LABEL }),
        ).toContainText("Needs configuration");

        const visitor = await browser.newContext(VISITOR);
        const login = await visitor.newPage();
        await login.goto("/login");
        await expect(
            login.getByRole("heading", { name: "Sign in" }),
        ).toBeVisible();
        await expect(login.getByRole("button", { name: LABEL })).toHaveCount(0);
        await login.getByLabel("Email or username").fill(E2E.admin.username);
        await login.getByLabel("Password").fill(E2E.admin.password);
        await login.getByRole("button", { name: "Sign in" }).click();
        await expect(login).toHaveURL(/\/dashboard$/);
        await visitor.close();
    });

    test("[AUTH-11] signing in through the provider creates a cashier session", async ({
        browser,
    }) => {
        const owner = await ownerRequest();
        await enableProviderViaApi(owner);
        await owner.dispose();
        const person = uniqueIdentity("sso-cashier");
        await setIdpIdentity(person);

        const visitor = await browser.newContext(VISITOR);
        const page = await visitor.newPage();
        await page.goto("/login");
        await page.getByRole("button", { name: LABEL }).click();
        // Out to the stub IdP and back through /api/v1/auth/callback/<id>.
        await expect(page).toHaveURL(/\/(settings|dashboard)(\?|$)/);
        const session = await page.request.get("/api/v1/auth/get-session");
        expect(await session.json()).toMatchObject({
            user: { email: person.email, role: "cashier" },
        });
        // A cashier lands where a cashier can work, and cannot open staff admin.
        expect((await page.request.get("/api/v1/users")).status()).toBe(403);
        await visitor.close();
    });

    test("[AUTH-11] a refused identity comes back to /login with a message", async ({
        browser,
    }) => {
        const owner = await ownerRequest();
        await enableProviderViaApi(owner);
        await owner.dispose();
        // Wrong domain: resolveAccess denies it.
        await setIdpIdentity(
            uniqueIdentity("sso-outsider", {
                email: `outsider-${Date.now()}@elsewhere.test`,
            }),
        );

        const visitor = await browser.newContext(VISITOR);
        const page = await visitor.newPage();
        await page.goto("/login");
        await page.getByRole("button", { name: LABEL }).click();
        await expect(page).toHaveURL(/\/login\?.*error=/);
        await expect(page.getByRole("alert")).toContainText(
            `Your account isn't allowed to sign in with ${LABEL}.`,
        );
        const session = await page.request.get("/api/v1/auth/get-session");
        expect(await session.json()).toBeNull();

        // The IdP itself refusing (user pressed "deny") also lands on /login.
        await setIdpError("access_denied");
        await page.goto("/login");
        await page.getByRole("button", { name: LABEL }).click();
        await expect(page).toHaveURL(/\/login\?.*error=/);
        await expect(page.getByRole("alert")).toBeVisible();
        await visitor.close();
    });
});
