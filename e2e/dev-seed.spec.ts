import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { request } from "@playwright/test";
import { anonymous as test, expect } from "./fixtures.ts";

/**
 * [SET-9] DEV_SEED. Each test boots its own backend on a scratch database
 * (`e2e/scripts/e2e-ci.sh scratch-start`, port 3113), because the point is what a fresh
 * database does at start-up, and because a refused seed must not touch the
 * shared stack. The stack script and the backend's log are passed in by
 * `e2e/scripts/e2e-ci.sh` (E2E_STACK_SCRIPT); without them these tests skip.
 */
const STACK = process.env.E2E_STACK_SCRIPT ?? "";
const SCRATCH_URL = process.env.E2E_SCRATCH_URL ?? "http://localhost:3113";
const SCRATCH_LOG = process.env.E2E_SCRATCH_LOG ?? "";
const run = promisify(execFile);

test.describe.configure({ mode: "serial" });
test.skip(
    !STACK,
    "E2E_STACK_SCRIPT is not set (run the suite through e2e/scripts/e2e-ci.sh)",
);
test.setTimeout(90_000);

test.afterAll(async () => {
    if (STACK) await run("bash", [STACK, "scratch-stop"]);
});

async function boot(
    command: "scratch-start" | "scratch-restart",
    ...env: string[]
) {
    await run("bash", [STACK, command, ...env], { timeout: 80_000 });
}

function backendLog() {
    return SCRATCH_LOG ? readFileSync(SCRATCH_LOG, "utf8") : "";
}

async function setupStatus() {
    const http = await request.newContext({
        baseURL: SCRATCH_URL,
        storageState: { cookies: [], origins: [] },
    });
    const res = await http.get("/api/v1/setup/status");
    expect(res.ok()).toBeTruthy();
    const body = (await res.json()) as { needsSetup: boolean };
    await http.dispose();
    return body;
}

async function adminSession() {
    const http = await request.newContext({
        baseURL: SCRATCH_URL,
        storageState: { cookies: [], origins: [] },
        extraHTTPHeaders: { Origin: "http://localhost:5202" },
    });
    const res = await http.post("/api/v1/auth/sign-in/username", {
        data: { username: "admin", password: "password" },
    });
    return { http, res };
}

test("[SET-9] a fresh development database is seeded: owner, store, local till, demo catalog", async () => {
    await boot("scratch-start");
    expect(backendLog()).toContain("DEV_SEED: default credentials");
    expect((await setupStatus()).needsSetup).toBe(false);

    const { http, res } = await adminSession();
    expect(res.status()).toBe(200);
    expect((await res.json()).user).toMatchObject({ role: "owner" });

    const locations = (await (await http.get("/api/v1/locations")).json()) as {
        id: string;
        name: string;
    }[];
    expect(locations.map((l) => l.name)).toEqual(["Test Store"]);

    const devices = (await (
        await http.get("/api/v1/config/devices")
    ).json()) as { deviceType: string; squareLocation: string }[];
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({
        deviceType: "LOCAL",
        squareLocation: locations[0].id,
    });

    const items = (await (await http.get("/api/v1/catalog/items")).json()) as {
        items: unknown[];
    };
    expect(items.items.length).toBeGreaterThan(0);

    const provider = await (await http.get("/api/v1/config/provider")).json();
    expect(provider.active).toBe("local");
    await http.dispose();
});

test("[SET-9] a second start does not seed again", async () => {
    await boot("scratch-start");
    const before = await adminSession();
    const locationsBefore = await (
        await before.http.get("/api/v1/locations")
    ).json();
    await before.http.dispose();

    await boot("scratch-restart");
    const after = await adminSession();
    expect(after.res.status()).toBe(200);
    expect(await (await after.http.get("/api/v1/locations")).json()).toEqual(
        locationsBefore,
    );
    expect(
        (await (await after.http.get("/api/v1/config/devices")).json()).length,
    ).toBe(1);
    await after.http.dispose();
});

const refusals: Array<[string, string[], string]> = [
    ["NODE_ENV=production", ["NODE_ENV=production"], "NODE_ENV is production"],
    ["NODE_ENV unset", ["UNSET:NODE_ENV"], "NODE_ENV is not set"],
    ["SETUP_TOKEN set", ["SETUP_TOKEN=a-setup-token"], "SETUP_TOKEN is set"],
    [
        "PUBLIC_URL set",
        ["PUBLIC_URL=https://shop.example"],
        "PUBLIC_URL is set",
    ],
];

for (const [name, env, reason] of refusals) {
    test(`[SET-9] the seed refuses when ${name}: no admin account, setup still needed`, async () => {
        await boot("scratch-start", ...env);
        expect(backendLog()).toContain(`DEV_SEED refused: ${reason}`);
        expect((await setupStatus()).needsSetup).toBe(true);

        // The well-known account does not exist.
        const { http, res } = await adminSession();
        expect(res.status()).toBe(401);
        await http.dispose();
    });
}
