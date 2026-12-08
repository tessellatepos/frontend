import { request } from "@playwright/test";
import { anonymous, expect } from "./fixtures.ts";
import { E2E } from "./env.ts";
import { HARDENED_URL } from "./helpers/eb.ts";

/**
 * These flows need a backend configured differently from the shared one:
 * ALLOWED_HOSTS=localhost and auth rate limiting on. `e2e/scripts/e2e-ci.sh
 * hardened` starts it on :3112 with its own Vite (:5212) and database.
 */
const HARDENED_UI = process.env.E2E_HARDENED_UI ?? "http://localhost:5212";
const STATUS_PATH = "/api/v1/setup/status";

anonymous(
    "[AUTH-13] the host allow-list answers its own host and refuses others with 421",
    async ({ page }) => {
        const allowed = await page.goto(`${HARDENED_URL}${STATUS_PATH}`);
        expect(allowed?.status()).toBe(200);

        // Same server, reached by an address that is not on the list.
        const strayHost = HARDENED_URL.replace("localhost", "127.0.0.1");
        const refused = await page.goto(`${strayHost}${STATUS_PATH}`);
        expect(refused?.status()).toBe(421);
        await expect(page.locator("body")).toContainText("Misdirected Request");

        // A forged Host header is judged the same way, on every route.
        const http = await request.newContext();
        for (const path of [STATUS_PATH, "/health"]) {
            const res = await http.get(`${HARDENED_URL}${path}`, {
                headers: { Host: "evil.example" },
            });
            expect(res.status(), path).toBe(421);
        }
        const fine = await http.get(`${HARDENED_URL}/health`, {
            headers: { Host: "localhost:3112" },
        });
        expect(fine.status()).toBe(200);

        // Cross-origin calls: only the app's own origin is echoed back.
        const foreign = await http.get(`${HARDENED_URL}${STATUS_PATH}`, {
            headers: { Origin: "http://evil.example" },
        });
        expect(
            foreign.headers()["access-control-allow-origin"],
        ).toBeUndefined();
        const own = await http.get(`${HARDENED_URL}${STATUS_PATH}`, {
            headers: { Origin: HARDENED_UI },
        });
        expect(own.headers()["access-control-allow-origin"]).toBe(HARDENED_UI);
        await http.dispose();
    },
);

anonymous(
    "[AUTH-13] without an allow-list (LAN mode) any Host is accepted",
    async () => {
        const http = await request.newContext();
        const res = await http.get(`${E2E.apiURL}${STATUS_PATH}`, {
            headers: { Host: "any-name.example" },
        });
        expect(res.status()).toBe(200);
        await http.dispose();
    },
);

anonymous(
    "[AUTH-14] repeated failed sign-ins are limited, then allowed again after the wait",
    async ({ page }) => {
        // A name nobody has used, so earlier runs' failures cannot interfere.
        const stranger = `stranger-${Date.now()}`;
        await page.goto(`${HARDENED_UI}/login`);
        await page.getByLabel("Email or username").fill(stranger);
        await page.getByLabel("Password").fill("not-the-password");
        const submit = page.getByRole("button", { name: "Sign in" });
        const alert = page.getByRole("alert");

        let limited = false;
        for (let attempt = 0; attempt < 8 && !limited; attempt++) {
            await submit.click();
            await expect(submit).toBeEnabled();
            await expect(alert).toBeVisible();
            limited = (await alert.innerText()).startsWith("Too many attempts");
        }
        expect(limited, "the UI reported rate limiting").toBe(true);
        await expect(alert).toHaveText(
            "Too many attempts. Wait a moment and try again.",
        );
        await expect(page).toHaveURL(/\/login$/);

        // The server says how long to wait, and the limit is temporary.
        const http = await request.newContext({
            extraHTTPHeaders: { Origin: HARDENED_UI },
        });
        const blocked = await http.post(
            `${HARDENED_URL}/api/v1/auth/sign-in/username`,
            { data: { username: stranger, password: "still-wrong" } },
        );
        expect(blocked.status()).toBe(429);
        expect(
            Number(
                blocked.headers()["x-retry-after"] ??
                    blocked.headers()["retry-after"],
            ),
        ).toBeGreaterThan(0);

        await expect
            .poll(
                async () =>
                    (
                        await http.post(
                            `${HARDENED_URL}/api/v1/auth/sign-in/username`,
                            {
                                data: {
                                    username: E2E.admin.username,
                                    password: E2E.admin.password,
                                },
                            },
                        )
                    ).status(),
                { timeout: 40_000, intervals: [1000, 2000, 3000] },
            )
            .toBe(200);
        await http.dispose();
    },
);

anonymous(
    "[DEV-4] failed device-token exchanges are limited per client, then answered with Retry-After",
    async () => {
        const http = await request.newContext({
            baseURL: HARDENED_URL,
            storageState: { cookies: [], origins: [] },
        });
        const guess = () =>
            http.post("/api/v1/auth/device-token", {
                data: {
                    deviceId: "00000000-0000-4000-8000-000000000000",
                    pairingCode: "000000",
                },
            });
        // Ten wrong guesses are answered 401; the next is refused outright.
        for (let attempt = 1; attempt <= 10; attempt++) {
            expect((await guess()).status(), `guess ${attempt}`).toBe(401);
        }
        const limited = await guess();
        expect(limited.status()).toBe(429);
        expect(Number(limited.headers()["retry-after"])).toBeGreaterThan(0);
        await http.dispose();
    },
);
