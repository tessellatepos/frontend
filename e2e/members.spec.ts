import type {
    APIRequestContext,
    Browser,
    Locator,
    Page,
} from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { E2E } from "./env.ts";
import {
    MEMBER_PLUGIN,
    MEMBER_SOURCE,
    deleteAllMembers,
    ownerRequest,
    resetMemberSource,
    setIdpError,
    setIdpIdentity,
    uniqueIdentity,
} from "./helpers/eb.ts";

/** The member surface lives on the backend's own origin, not behind Vite. */
const MEMBER_BASE = `${E2E.apiURL}/member/${MEMBER_PLUGIN}`;
const LOGIN_LABEL = `Stub member login from ${MEMBER_PLUGIN}`;
const VISITOR = {
    storageState: { cookies: [], origins: [] },
};

/** Configures the member login through the API (setup for other flows). */
async function configureSource(
    owner: APIRequestContext,
    signup: "open" | "approval",
) {
    const res = await owner.put(
        `/api/v1/members/sources/${MEMBER_PLUGIN}/${MEMBER_SOURCE}`,
        {
            data: {
                enabled: true,
                signup,
                clientId: "e2e-member-client",
                clientSecret: "e2e-member-secret",
            },
        },
    );
    expect(res.ok()).toBeTruthy();
}

interface SignInOutcome {
    status: string;
    member?: { id: string; display_name: string };
    reason?: string;
}

/**
 * Plays a visitor through the member login: the browser opens the start URL,
 * the stub IdP approves, and the host's callback answers with JSON.
 */
async function signInAsMember(
    browser: Browser,
    email: string,
): Promise<{
    outcome: SignInOutcome;
    context: Awaited<ReturnType<Browser["newContext"]>>;
}> {
    await setIdpIdentity(uniqueIdentity("member", { email, name: email }));
    const context = await browser.newContext(VISITOR);
    const page = await context.newPage();
    await page.goto(`${MEMBER_BASE}/auth/${MEMBER_SOURCE}/start`);
    const outcome = JSON.parse(
        await page.locator("body").innerText(),
    ) as SignInOutcome;
    return { outcome, context };
}

async function openMemberLogin(page: Page) {
    await page.goto("/settings?tab=members");
    await expect(
        page.getByRole("heading", { name: "Member logins" }),
    ).toBeVisible();
    await page.getByRole("button", { name: `Edit ${LOGIN_LABEL}` }).click();
    return page.getByRole("form", { name: `Settings for ${LOGIN_LABEL}` });
}

async function typeSecret(form: Locator, secret: string) {
    const replace = form.getByRole("button", { name: "Replace secret" });
    if ((await replace.count()) > 0) await replace.click();
    await form.getByLabel("Client secret").fill(secret);
}

test.describe("Members and member logins (stub IdP)", () => {
    test.beforeEach(async () => {
        const owner = await ownerRequest();
        await deleteAllMembers(owner);
        await resetMemberSource(owner);
        await owner.dispose();
    });
    test.afterEach(async () => {
        const owner = await ownerRequest();
        await deleteAllMembers(owner);
        await resetMemberSource(owner);
        await owner.dispose();
        await setIdpError(null);
    });

    test("[MEM-2] owner configures a member login and the secret is never shown", async ({
        page,
    }) => {
        const form = await openMemberLogin(page);
        const row = page.getByRole("listitem").filter({ hasText: LOGIN_LABEL });
        await expect(row).toContainText("Disabled");
        await expect(row).toContainText("Needs credentials");
        await expect(row).toContainText("Joins need approval");

        await form.getByLabel("Enabled").check();
        await form
            .getByLabel("New members")
            .selectOption({ label: "Join immediately" });
        await form.getByLabel("Client ID").fill("e2e-member-client");
        await typeSecret(form, "e2e-member-secret");
        await expect(
            form.getByText(`/member/${MEMBER_PLUGIN}/auth/stub/callback`),
        ).toBeVisible();
        await form.getByRole("button", { name: "Save" }).click();

        await expect(form.getByRole("status")).toHaveText("Saved.");
        await expect(form.getByText("A client secret is saved.")).toBeVisible();
        await expect(row).toContainText("Enabled");
        await expect(row).toContainText("Configured");
        await expect(row).toContainText("Anyone can join");

        const sources = await page.request.get("/api/v1/members/sources");
        const body = await sources.text();
        expect(body).not.toContain("e2e-member-secret");
        expect(JSON.parse(body).sources[0]).toMatchObject({
            plugin: MEMBER_PLUGIN,
            id: MEMBER_SOURCE,
            enabled: true,
            signup: "open",
            fields: { clientId: "e2e-member-client", hasSecret: true },
        });
        // The public listing is what a plugin's own site offers visitors.
        const publicList = await page.request.get(
            `${MEMBER_BASE}/auth/providers`,
        );
        expect(await publicList.json()).toMatchObject({
            providers: [{ id: MEMBER_SOURCE, label: "Stub member login" }],
        });
    });

    test("[MEM-5] a member signs in, is recognised, and signs out; staff and members stay apart", async ({
        browser,
        api,
    }) => {
        await configureSource(api.http, "open");
        const email = `joiner-${Date.now()}@example.com`;
        const { outcome, context } = await signInAsMember(browser, email);
        expect(outcome.status).toBe("signed-in");
        expect(outcome.member).toMatchObject({ display_name: email });

        const me = await context.request.get(`${MEMBER_BASE}/auth/me`);
        expect(me.status()).toBe(200);
        expect(await me.json()).toMatchObject({
            display_name: email,
            plugin: MEMBER_PLUGIN,
        });

        // A member holds no staff access, whatever URL they try.
        for (const path of ["/api/v1/users", "/api/v1/members"]) {
            const res = await context.request.get(`${E2E.apiURL}${path}`);
            expect([401, 403]).toContain(res.status());
        }
        // And a staff session is not a member session.
        const staffOnMember = await api.http.get(`${MEMBER_BASE}/auth/me`);
        expect(staffOnMember.status()).toBe(401);

        const logout = await context.request.post(`${MEMBER_BASE}/auth/logout`);
        expect(logout.status()).toBe(204);
        const after = await context.request.get(`${MEMBER_BASE}/auth/me`);
        expect(after.status()).toBe(401);
        await context.close();
    });

    test("[MEM-5] sign-in outcomes: waiting for approval, refused, cancelled, bad state", async ({
        browser,
        api,
    }) => {
        await configureSource(api.http, "approval");
        const waiting = await signInAsMember(
            browser,
            `waiting-${Date.now()}@example.com`,
        );
        expect(waiting.outcome.status).toBe("pending");
        const me = await waiting.context.request.get(`${MEMBER_BASE}/auth/me`);
        expect(me.status()).toBe(401);
        await waiting.context.close();

        // resolveMember in the plugin refuses addresses starting with "blocked".
        const blocked = await signInAsMember(
            browser,
            `blocked-${Date.now()}@example.com`,
        );
        expect(blocked.outcome).toMatchObject({
            status: "denied",
            reason: "not on the guest list",
        });
        await blocked.context.close();

        // The person presses "deny" at the provider.
        await setIdpError("access_denied");
        const cancelledContext = await browser.newContext(VISITOR);
        const page = await cancelledContext.newPage();
        await page.goto(`${MEMBER_BASE}/auth/${MEMBER_SOURCE}/start`);
        expect(JSON.parse(await page.locator("body").innerText())).toEqual({
            status: "cancelled",
        });
        await setIdpError(null);

        // A callback with no flow cookie is refused before anything is exchanged.
        const forged = await cancelledContext.request.get(
            `${MEMBER_BASE}/auth/${MEMBER_SOURCE}/callback?code=x&state=y`,
            { headers: { cookie: "" } },
        );
        expect(forged.status()).toBe(400);
        await cancelledContext.close();

        // A login nobody enabled is unknown.
        await resetMemberSource(api.http);
        const stray = await api.http.get(
            `${MEMBER_BASE}/auth/${MEMBER_SOURCE}/start`,
            { maxRedirects: 0 },
        );
        expect(stray.status()).toBe(404);
    });

    test("[MEM-1, MEM-3] list, search and filter members; approve, disable, enable, delete", async ({
        page,
        browser,
        api,
    }) => {
        await configureSource(api.http, "approval");
        const stamp = Date.now();
        const alice = `alice-${stamp}@example.com`;
        const bob = `bob-${stamp}@example.com`;
        for (const email of [alice, bob]) {
            const { outcome, context } = await signInAsMember(browser, email);
            expect(outcome.status).toBe("pending");
            await context.close();
        }

        await page.goto("/settings?tab=members");
        for (const header of [
            "Name",
            "Email",
            "Plugin",
            "Status",
            "Last sign-in",
            "Actions",
        ]) {
            await expect(
                page.getByRole("columnheader", { name: header }),
            ).toBeVisible();
        }
        const aliceRow = page.getByRole("row").filter({ hasText: alice });
        const bobRow = page.getByRole("row").filter({ hasText: bob });
        await expect(aliceRow).toContainText("Waiting for approval");
        await expect(aliceRow).toContainText(MEMBER_PLUGIN);
        await expect(aliceRow).toContainText("Never");

        // Search narrows the table; an unknown plugin filter empties it.
        await page.getByLabel("Search").fill(`alice-${stamp}`);
        await expect(aliceRow).toBeVisible();
        await expect(bobRow).toHaveCount(0);
        await page.getByLabel("Search").fill("");
        await page.getByLabel("Plugin").fill("no-such-plugin");
        await expect(page.getByText("No members match.")).toBeVisible();
        await page.getByLabel("Plugin").fill(MEMBER_PLUGIN);
        await expect(aliceRow).toBeVisible();

        // Approve Alice: she moves out of the "waiting" filter.
        await aliceRow
            .getByRole("button", { name: `Approve ${alice}` })
            .click();
        await expect(page.getByRole("status")).toHaveText(`Approved ${alice}.`);
        await expect(aliceRow).toContainText("Active");
        await page
            .getByLabel("Status")
            .selectOption({ label: "Waiting for approval" });
        await expect(aliceRow).toHaveCount(0);
        await expect(bobRow).toBeVisible();
        await page.getByLabel("Status").selectOption({ label: "All" });

        // Disable then enable.
        await aliceRow
            .getByRole("button", { name: `Disable ${alice}` })
            .click();
        await expect(aliceRow).toContainText("Disabled");
        await aliceRow.getByRole("button", { name: `Enable ${alice}` }).click();
        await expect(aliceRow).toContainText("Active");

        // Delete Bob, after cancelling once.
        page.once("dialog", (dialog) => void dialog.dismiss());
        await bobRow.getByRole("button", { name: `Delete ${bob}` }).click();
        await expect(bobRow).toBeVisible();
        page.once("dialog", (dialog) => void dialog.accept());
        await bobRow.getByRole("button", { name: `Delete ${bob}` }).click();
        await expect(page.getByRole("status")).toHaveText(`Deleted ${bob}.`);
        await expect(bobRow).toHaveCount(0);
        const after = await api.http.get(
            `/api/v1/members?plugin=${MEMBER_PLUGIN}&text=${encodeURIComponent(bob)}`,
        );
        expect((await after.json()).members).toHaveLength(0);
    });

    test("[MEM-4] export a member's data", async ({ page, browser, api }) => {
        await configureSource(api.http, "open");
        const email = `export-${Date.now()}@example.com`;
        const { outcome, context } = await signInAsMember(browser, email);
        expect(outcome.status).toBe("signed-in");
        await context.close();

        await page.goto("/settings?tab=members");
        const row = page.getByRole("row").filter({ hasText: email });
        await expect(row).toBeVisible();
        const [download] = await Promise.all([
            page.waitForEvent("download"),
            row.getByRole("button", { name: `Export ${email}` }).click(),
        ]);
        expect(download.suggestedFilename()).toBe(
            `member-${outcome.member?.id}.json`,
        );
        const path = await download.path();
        const { readFile } = await import("node:fs/promises");
        const exported = JSON.parse(await readFile(path, "utf8"));
        expect(JSON.stringify(exported)).toContain(email);

        // The same data over the API, and a 404 for someone who is not there.
        const direct = await api.http.get(
            `/api/v1/members/${outcome.member?.id}/export`,
        );
        expect(direct.ok()).toBeTruthy();
        const missing = await api.http.get(
            "/api/v1/members/00000000-0000-0000-0000-000000000000/export",
        );
        expect(missing.status()).toBe(404);
    });
});
