import {
    expect,
    request,
    type APIRequestContext,
    type Page,
} from "@playwright/test";
import { E2E } from "../env.ts";

/** The stub IdP (e2e/stubs/idp-stub.ts) the sign-in and member specs use. */
export const IDP_URL = process.env.E2E_IDP_URL ?? "http://localhost:4412";
/** The second backend: ALLOWED_HOSTS set, auth rate limiting on. */
export const HARDENED_URL =
    process.env.E2E_HARDENED_URL ?? "http://localhost:3112";

export const OIDC_PROVIDER = "signin-example-oidc";
export const MEMBER_PLUGIN = "e2e-members";
export const MEMBER_SOURCE = "stub";

export interface IdpIdentity {
    sub: string;
    email: string;
    email_verified: boolean;
    name: string;
}

/** Sets who the stub IdP signs in next (or an error for /authorize). */
export async function setIdpIdentity(identity: IdpIdentity) {
    const ctx = await request.newContext();
    const res = await ctx.post(`${IDP_URL}/__identity`, { data: identity });
    expect(res.ok()).toBeTruthy();
    await ctx.dispose();
}

export async function setIdpError(error: string | null) {
    const ctx = await request.newContext();
    const res = await ctx.post(`${IDP_URL}/__mode`, { data: { error } });
    expect(res.ok()).toBeTruthy();
    await ctx.dispose();
}

/** A fresh identity that no earlier run has used. */
export function uniqueIdentity(
    label: string,
    overrides: Partial<IdpIdentity> = {},
): IdpIdentity {
    const id = `${label}-${Date.now()}-${Math.floor(Math.random() * 1e4)}`;
    return {
        sub: id,
        email: `${id}@example.com`,
        email_verified: true,
        name: `E-B ${label}`,
        ...overrides,
    };
}

/** Types the credentials into /login and submits, as a person would. */
export async function signInThroughForm(
    page: Page,
    identifier: string,
    password: string,
) {
    await page.goto("/login");
    await page.getByLabel("Email or username").fill(identifier);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
}

/** A request context for the owner, against `baseURL` (default: the E-B frontend). */
export async function ownerRequest(
    baseURL: string = E2E.baseURL,
): Promise<APIRequestContext> {
    return request.newContext({
        baseURL,
        storageState: E2E.adminState,
        extraHTTPHeaders: { Origin: E2E.baseURL },
    });
}

/**
 * Puts the OIDC sign-in method back to "off and unconfigured" so no spec
 * leaves a button on /login for the next one.
 */
export async function resetOidcProvider(owner: APIRequestContext) {
    const res = await owner.put(`/api/v1/auth-providers/${OIDC_PROVIDER}`, {
        data: {
            enabled: false,
            discoveryUrl: "",
            clientId: "",
            clientSecret: "",
        },
    });
    expect(res.ok()).toBeTruthy();
}

/** Likewise for the e2e-members member login. */
export async function resetMemberSource(owner: APIRequestContext) {
    const res = await owner.put(
        `/api/v1/members/sources/${MEMBER_PLUGIN}/${MEMBER_SOURCE}`,
        {
            data: {
                enabled: false,
                signup: "approval",
                clientId: "",
                clientSecret: "",
            },
        },
    );
    expect(res.ok()).toBeTruthy();
}

/** Deletes every member of the e2e-members plugin. */
export async function deleteAllMembers(owner: APIRequestContext) {
    const res = await owner.get(
        `/api/v1/members?plugin=${MEMBER_PLUGIN}&limit=100`,
    );
    expect(res.ok()).toBeTruthy();
    const { members } = (await res.json()) as { members: { id: string }[] };
    for (const member of members) {
        const del = await owner.delete(`/api/v1/members/${member.id}`);
        expect(del.ok()).toBeTruthy();
    }
}

export interface PendingDevice {
    id: string;
    pairingCode: string;
    /** The device's token. Inert until the pairing is approved. */
    token: string;
}

/**
 * A request context with no session. Inside a test, `request.newContext()`
 * inherits the project's saved owner login, so a visitor must opt out.
 */
export function anonymousRequest(
    baseURL: string = E2E.baseURL,
): Promise<APIRequestContext> {
    return request.newContext({
        baseURL,
        storageState: { cookies: [], origins: [] },
    });
}

/** What a tablet does on /pair: ask for a code and exchange it for a token. */
export async function createPendingDevice(): Promise<PendingDevice> {
    const device = await anonymousRequest();
    const created = await device.get("/api/v1/config/devices/pair-device/");
    expect(created.ok()).toBeTruthy();
    const { id, pairingCode } = (await created.json()) as {
        id: string;
        pairingCode: string;
    };
    const exchanged = await device.post("/api/v1/auth/device-token", {
        data: { deviceId: id, pairingCode },
    });
    expect(exchanged.ok()).toBeTruthy();
    const { token } = (await exchanged.json()) as { token: string };
    await device.dispose();
    return { id, pairingCode, token };
}

/** Creates and approves a till through the API (setup for other flows). */
export async function pairDevice(
    owner: APIRequestContext,
    name: string,
): Promise<PendingDevice> {
    const pending = await createPendingDevice();
    const approved = await owner.put(
        `/api/v1/config/devices/pair-device/${pending.pairingCode}`,
        { data: { deviceHardwareId: name, customerFacing: false } },
    );
    expect(approved.ok()).toBeTruthy();
    return pending;
}

/** Removes every device except the seeded LOCAL till. */
export async function removePairedDevices(owner: APIRequestContext) {
    const list = await owner.get("/api/v1/config/devices");
    expect(list.ok()).toBeTruthy();
    for (const device of (await list.json()) as Array<{
        id: string;
        deviceType: string;
    }>) {
        if (device.deviceType === "LOCAL") continue;
        const res = await owner.delete(`/api/v1/config/devices/${device.id}`);
        expect(res.ok()).toBeTruthy();
    }
}
