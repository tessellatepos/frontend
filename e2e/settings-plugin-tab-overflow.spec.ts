import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";

async function findPluginScrollMetrics(page: Page) {
    return page.evaluate(() => {
        const pluginRoot = document.querySelector<HTMLElement>(
            '[data-plugin="e2e-tall-settings"]',
        );
        const doc = document.scrollingElement as HTMLElement | null;
        const main = document.querySelector<HTMLElement>("main");
        let pane: HTMLElement | null = pluginRoot?.parentElement ?? null;
        while (
            pane &&
            pane !== main &&
            pane !== document.body &&
            pane !== doc
        ) {
            const overflowY = getComputedStyle(pane).overflowY;
            if (
                (overflowY === "auto" || overflowY === "scroll") &&
                pane.scrollHeight > pane.clientHeight
            ) {
                break;
            }
            pane = pane.parentElement;
        }
        const scrollablePane =
            pane && pane !== main && pane !== document.body && pane !== doc
                ? pane
                : null;
        return {
            docScrollHeight: doc?.scrollHeight ?? 0,
            innerHeight: window.innerHeight,
            windowScrollY: window.scrollY,
            mainScrollHeight: main?.scrollHeight ?? 0,
            mainClientHeight: main?.clientHeight ?? 0,
            hasScrollablePane: scrollablePane !== null,
            paneClientHeight: scrollablePane?.clientHeight ?? 0,
            paneScrollHeight: scrollablePane?.scrollHeight ?? 0,
            paneScrollTop: scrollablePane?.scrollTop ?? 0,
        };
    });
}

test.describe("Settings plugin tab overflow (#33)", () => {
    test("tall plugin settings tab scrolls inside its pane without growing the document at 1440x900", async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto("/settings");

        const tallTab = page.getByRole("link", { name: "Tall Plugin" });
        await expect(tallTab).toBeVisible({ timeout: 15_000 });
        await tallTab.click();

        await expect(
            page.getByRole("heading", { name: "Tall plugin settings" }),
        ).toBeVisible();
        await expect(
            page.getByRole("button", { name: "Bottom action" }),
        ).toBeAttached();

        const before = await findPluginScrollMetrics(page);
        expect(before.docScrollHeight).toBeLessThanOrEqual(before.innerHeight);
        expect(before.mainScrollHeight).toBeLessThanOrEqual(
            before.mainClientHeight,
        );
        expect(before.hasScrollablePane).toBe(true);
        expect(before.paneScrollHeight).toBeGreaterThan(
            before.paneClientHeight,
        );
        expect(before.paneScrollTop).toBe(0);

        // Sidebar footer (Sign out) remains inside the viewport instead of
        // being pushed down to the bottom of the plugin content.
        const signOutBox = await page
            .getByRole("button", { name: "Sign out" })
            .boundingBox();
        expect(signOutBox).not.toBeNull();
        expect(signOutBox!.y + signOutBox!.height).toBeLessThanOrEqual(900);

        // Scroll via mouse wheel inside the plugin tab pane.
        const pluginBox = await page
            .locator('[data-plugin="e2e-tall-settings"]')
            .boundingBox();
        expect(pluginBox).not.toBeNull();
        await page.mouse.move(
            pluginBox!.x + Math.min(200, pluginBox!.width / 2),
            pluginBox!.y + 200,
        );
        await page.mouse.wheel(0, 1200);

        await expect
            .poll(
                async () => (await findPluginScrollMetrics(page)).paneScrollTop,
            )
            .toBeGreaterThan(0);

        const afterWheel = await findPluginScrollMetrics(page);
        expect(afterWheel.windowScrollY).toBe(0);
        expect(afterWheel.docScrollHeight).toBeLessThanOrEqual(
            afterWheel.innerHeight,
        );

        // Scroll to the bottom of the pane and verify the last control is in the viewport.
        await page
            .getByRole("button", { name: "Bottom action" })
            .scrollIntoViewIfNeeded();
        const bottomBox = await page
            .getByRole("button", { name: "Bottom action" })
            .boundingBox();
        expect(bottomBox).not.toBeNull();
        expect(bottomBox!.y + bottomBox!.height).toBeLessThanOrEqual(900);

        const afterBottom = await findPluginScrollMetrics(page);
        expect(afterBottom.windowScrollY).toBe(0);
        expect(afterBottom.docScrollHeight).toBeLessThanOrEqual(
            afterBottom.innerHeight,
        );
    });

    test("tall plugin settings tab stays bounded at 1024x768 and sibling tabs remain usable", async ({
        page,
    }) => {
        await page.setViewportSize({ width: 1024, height: 768 });
        await page.goto("/settings");

        await page.getByRole("link", { name: "Tall Plugin" }).click();
        await expect(
            page.getByRole("heading", { name: "Tall plugin settings" }),
        ).toBeVisible();

        const metrics = await findPluginScrollMetrics(page);
        expect(metrics.docScrollHeight).toBeLessThanOrEqual(
            metrics.innerHeight,
        );
        expect(metrics.hasScrollablePane).toBe(true);

        // Switching to a built-in Settings tab still renders normally.
        await page.getByRole("link", { name: "General" }).click();
        await expect(
            page.getByRole("heading", { name: "General", exact: true }),
        ).toBeVisible();
        await expect(page.getByText("Test Store")).toBeVisible();
    });
});
