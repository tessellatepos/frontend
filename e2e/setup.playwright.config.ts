import { defineConfig, devices } from "@playwright/test";
import { E2E } from "./env.ts";

export default defineConfig({
    testDir: ".",
    testMatch: "setup.regression.ts",
    outputDir: "./.results",
    fullyParallel: false,
    workers: 1,
    reporter: [["list"]],
    use: {
        baseURL: E2E.baseURL,
        locale: "en-GB",
        trace: "retain-on-failure",
        screenshot: "only-on-failure",
    },
    projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
