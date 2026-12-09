import { defineConfig, devices } from "@playwright/test";
import { E2E } from "./env.ts";

/**
 * End-to-end tests for the whole stack. They expect a running backend
 * (with the dev seed) and the Vite dev server; see global-setup.ts.
 *
 *   pnpm test:e2e                       # run everything
 *   pnpm test:e2e -- --headed smoke     # one spec, visible
 *
 * Environment: E2E_BASE_URL, E2E_API_URL, E2E_RESET_CMD (see env.ts).
 */
export default defineConfig({
    testDir: ".",
    testMatch: "**/*.spec.ts",
    // The journeys need an empty database: they run from journeys.playwright.config.ts.
    testIgnore: "journeys.spec.ts",
    outputDir: `./.results${E2E.workerSuffix}`,
    globalSetup: "./global-setup.ts",
    // The tests share one database and one seeded till: run them in order.
    fullyParallel: false,
    workers: 1,
    retries: process.env.CI ? 1 : 0,
    reporter: [
        ["list"],
        [
            "html",
            { open: "never", outputFolder: `./.report${E2E.workerSuffix}` },
        ],
    ],
    use: {
        baseURL: E2E.baseURL,
        trace: "retain-on-failure",
        // E2E_SCREENSHOT=on keeps a PNG of every test under .results/.
        screenshot:
            process.env.E2E_SCREENSHOT === "on" ? "on" : "only-on-failure",
        // Orca's Chromium cache may hold a newer build than this Playwright
        // wants; E2E_CHROMIUM_PATH points at any compatible Chromium.
        launchOptions: process.env.E2E_CHROMIUM_PATH
            ? { executablePath: process.env.E2E_CHROMIUM_PATH }
            : {},
    },
    projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
