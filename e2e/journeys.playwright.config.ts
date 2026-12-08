import { defineConfig, devices } from "@playwright/test";
import { E2E } from "./env.ts";

/**
 * Playwright config for cross-flow merchant journeys (e2e/journeys.spec.ts).
 * Runs serially on a fresh empty database (DEV_SEED unset) without globalSetup.
 */
export default defineConfig({
    testDir: ".",
    testMatch: "journeys.spec.ts",
    outputDir: `./.results${E2E.workerSuffix}`,
    fullyParallel: false,
    workers: 1,
    timeout: 90_000,
    reporter: [["list"]],
    use: {
        baseURL: E2E.baseURL,
        trace: "retain-on-failure",
        screenshot: "only-on-failure",
        launchOptions: process.env.E2E_CHROMIUM_PATH
            ? { executablePath: process.env.E2E_CHROMIUM_PATH }
            : {},
    },
    projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
