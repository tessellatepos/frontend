// Loads a few pages in a headless browser so Vite's dev server finishes its first-run dependency
// optimisation before the tests start. On a cold checkout (CI) the first page load otherwise takes
// longer than a test's 5 s expectation, or reloads mid-test when Vite discovers a new dependency.
// Best effort: a failure here only prints a warning.
//
//   node warm-up.mjs <frontend base url> [path ...]
import { chromium } from "@playwright/test";

const [base, ...paths] = process.argv.slice(2);
if (!base) {
    console.error("usage: warm-up.mjs <base url> [path ...]");
    process.exit(2);
}
const routes = paths.length ? paths : ["/", "/login", "/setup"];

const browser = await chromium.launch(
    process.env.E2E_CHROMIUM_PATH
        ? { executablePath: process.env.E2E_CHROMIUM_PATH }
        : {},
);
try {
    const page = await browser.newPage();
    for (const route of routes) {
        await page.goto(new URL(route, base).href, { timeout: 120_000 });
        await page
            .waitForLoadState("networkidle", { timeout: 120_000 })
            .catch(() => {});
        // A dependency found late makes Vite reload the page once; let that settle too.
        await page.waitForTimeout(1500);
        await page
            .waitForLoadState("networkidle", { timeout: 30_000 })
            .catch(() => {});
    }
    console.log(`warmed up ${base}`);
} catch (err) {
    console.warn(
        "warm-up failed (continuing):",
        err instanceof Error ? err.message : err,
    );
} finally {
    await browser.close();
}
