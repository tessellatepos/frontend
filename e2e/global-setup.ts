import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { request } from "@playwright/test";
import { E2E } from "./env.ts";

/** Polls until `url` answers with any HTTP status below 500. */
async function waitFor(url: string, what: string, seconds = 90) {
    const ctx = await request.newContext();
    const deadline = Date.now() + seconds * 1000;
    let last = "no response";
    while (Date.now() < deadline) {
        try {
            const res = await ctx.get(url);
            if (res.status() < 500) {
                await ctx.dispose();
                return;
            }
            last = `HTTP ${res.status()}`;
        } catch (err) {
            last = err instanceof Error ? err.message : String(err);
        }
        await new Promise((r) => setTimeout(r, 1000));
    }
    await ctx.dispose();
    throw new Error(
        `${what} is not reachable at ${url} (${last}). Start the stack first: ` +
            `see project_docs/overnight-2026-12-04/RUNBOOK.md (pnpm stack:up).`,
    );
}

/**
 * Runs once per `playwright test`:
 *  1. optionally resets the database (E2E_RESET_CMD),
 *  2. waits for the backend and the frontend,
 *  3. checks the seed is present,
 *  4. signs in as the seeded owner and saves the session for the fixtures.
 */
export default async function globalSetup() {
    if (E2E.resetCmd) {
        execSync(E2E.resetCmd, { stdio: "inherit" });
    }
    await waitFor(`${E2E.apiURL}/health`, "The backend");
    await waitFor(E2E.baseURL, "The frontend");

    const ctx = await request.newContext({
        baseURL: E2E.baseURL,
        // better-auth rejects state-changing calls without a trusted Origin.
        extraHTTPHeaders: { Origin: E2E.baseURL },
    });
    const status = await (await ctx.get("/api/v1/setup/status")).json();
    if (status.needsSetup) {
        throw new Error(
            "The backend has no owner yet. Start it with DEV_SEED=true " +
                "(pnpm stack:up does) or reset the database.",
        );
    }
    const login = await ctx.post("/api/v1/auth/sign-in/username", {
        data: {
            username: E2E.admin.username,
            password: E2E.admin.password,
        },
    });
    if (!login.ok()) {
        throw new Error(
            `Admin sign-in failed (${login.status()}): ${await login.text()}`,
        );
    }
    mkdirSync(path.dirname(E2E.adminState), { recursive: true });
    await ctx.storageState({ path: E2E.adminState });
    await ctx.dispose();
}
