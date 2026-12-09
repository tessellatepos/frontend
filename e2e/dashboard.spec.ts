import { test, expect } from "./fixtures.ts";
import { getLocations, signInAs, uniqueSuffix } from "./helpers/ec-helpers.ts";

test.describe("Dashboard (Section 16)", () => {
    test("[DASH-1] dashboard loads with Today tiles, Payment methods, Health and Recent orders", async ({
        page,
    }) => {
        await page.goto("/dashboard");
        await expect(
            page.getByRole("heading", { name: "Dashboard", level: 1 }),
        ).toBeVisible();

        const todaySection = page.locator("section", {
            has: page.getByRole("heading", { name: "Today", level: 2 }),
        });
        await expect(todaySection).toBeVisible();
        await expect(todaySection.getByText("Sales").first()).toBeVisible();
        await expect(
            todaySection.getByText("Orders", { exact: true }).first(),
        ).toBeVisible();
        await expect(todaySection.getByText("Average order")).toBeVisible();
        await expect(todaySection.getByText("Open orders")).toBeVisible();

        await expect(
            page.getByRole("heading", { name: "Payment methods", level: 2 }),
        ).toBeVisible();

        const healthSection = page.locator("section", {
            has: page.getByRole("heading", { name: "Health", level: 2 }),
        });
        await expect(healthSection).toBeVisible();
        await expect(
            healthSection.getByText(/Provider: local, connected/),
        ).toBeVisible();
        await expect(healthSection.getByText(/Devices paired:/)).toBeVisible();
        await expect(healthSection.getByText(/Plugins loaded:/)).toBeVisible();

        await expect(
            page.getByRole("heading", { name: "Recent orders", level: 2 }),
        ).toBeVisible();
    });

    test("[DASH-2] location filter narrows dashboard summary and hides per-location table", async ({
        page,
        api,
    }) => {
        const locations = await getLocations(api);
        expect(locations.length).toBeGreaterThanOrEqual(1);
        const realLoc = locations[0];

        // Expose a second location option so the Location select renders, while
        // still hitting the real /api/v1/dashboard/summary endpoint for filtering.
        await page.route("**/api/v1/locations", async (route) => {
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify([
                    realLoc,
                    {
                        id: "local-second-branch",
                        name: "Second Branch",
                        currency: "CAD",
                        country: "CA",
                    },
                ]),
            });
        });

        await page.goto("/dashboard");
        const locationSelect = page.getByLabel("Location");
        await expect(locationSelect).toBeVisible();
        await expect(locationSelect).toHaveValue("");

        const summaryResponse = page.waitForResponse(
            (res) =>
                res.url().includes("/api/v1/dashboard/summary") &&
                res.url().includes(`locationId=${realLoc.id}`) &&
                res.ok(),
        );
        await locationSelect.selectOption(realLoc.id);
        await summaryResponse;

        // Per-location breakdown table is hidden when a single location is selected.
        const todaySection = page.locator("section", {
            has: page.getByRole("heading", { name: "Today", level: 2 }),
        });
        await expect(todaySection.locator("table")).toHaveCount(0);

        // Selecting "All locations" restores the all-locations view.
        await locationSelect.selectOption("");
        await expect(locationSelect).toHaveValue("");
    });

    test("[DASH-2] stale location filter response does not overwrite a newer selection", async ({
        page,
        api,
    }) => {
        const locations = await getLocations(api);
        expect(locations.length).toBeGreaterThanOrEqual(1);
        const realLoc = locations[0];

        await page.route("**/api/v1/locations", async (route) => {
            await route.fulfill({
                status: 200,
                contentType: "application/json",
                body: JSON.stringify([
                    realLoc,
                    {
                        id: "local-second-branch",
                        name: "Second Branch",
                        currency: "CAD",
                        country: "CA",
                    },
                ]),
            });
        });

        let releaseStale!: () => void;
        const staleGate = new Promise<void>((resolve) => {
            releaseStale = resolve;
        });
        let staleIntercepted!: () => void;
        const staleSeen = new Promise<void>((resolve) => {
            staleIntercepted = resolve;
        });

        await page.route("**/api/v1/dashboard/summary*", async (route) => {
            const url = new URL(route.request().url());
            if (url.searchParams.get("locationId") === realLoc.id) {
                const real = await route.fetch();
                const body = await real.body();
                staleIntercepted();
                await staleGate;
                await route.fulfill({
                    status: real.status(),
                    headers: real.headers(),
                    body,
                });
                return;
            }
            await route.continue();
        });

        await page.goto("/dashboard");
        const locationSelect = page.getByLabel("Location");
        await expect(locationSelect).toBeVisible();

        // Trigger the slow filtered request, then immediately switch back to All locations.
        await locationSelect.selectOption(realLoc.id);
        await staleSeen;

        const allLocationsResponse = page.waitForResponse(
            (res) =>
                res.url().includes("/api/v1/dashboard/summary") &&
                !res.url().includes("locationId=") &&
                res.ok(),
        );
        await locationSelect.selectOption("");
        await allLocationsResponse;

        // Release the late filtered response and verify it does not snap the select back.
        releaseStale();
        await page.waitForTimeout(150);
        await expect(locationSelect).toHaveValue("");
    });

    test("[DASH-3] Get set up checklist links to settings tabs on a fresh store", async ({
        page,
        api,
    }) => {
        // Check if only the seeded owner exists; if other users were created by
        // prior runs, simulate a fresh single-user response so we verify the checklist UI.
        const usersRes = await api.http.get("/api/v1/users?limit=2");
        expect(usersRes.ok()).toBeTruthy();
        const { users } = (await usersRes.json()) as { users: unknown[] };
        if (users.length > 1) {
            await page.route("**/api/v1/users*", async (route) => {
                await route.fulfill({
                    status: 200,
                    contentType: "application/json",
                    body: JSON.stringify({ users: [users[0]] }),
                });
            });
        }

        await page.goto("/dashboard");
        const checklist = page.locator("section", {
            has: page.getByRole("heading", { name: "Get set up", level: 2 }),
        });
        await expect(checklist).toBeVisible();
        await expect(checklist.getByText("Finish setup")).toBeVisible();
        const inviteLink = checklist.getByRole("link", {
            name: "Invite a user",
        });
        await expect(inviteLink).toBeVisible();
        await expect(inviteLink).toHaveAttribute("href", "/settings?tab=users");
    });

    test("[DASH-4] numbers reflect a new cash sale", async ({
        page,
        api,
        till,
    }) => {
        const beforeRes = await api.http.get("/api/v1/dashboard/summary");
        expect(beforeRes.ok()).toBeTruthy();
        const before = (await beforeRes.json()) as {
            totals: {
                orderCount: number;
                salesTotal: { amount: number };
            } | null;
        };
        const beforeOrders = before.totals?.orderCount ?? 0;

        // Complete a real cash sale through the storefront UI.
        await page.goto(`/storefront/${till.id}`);
        await expect(
            page.getByRole("button", { name: /^Add .+ to cart$/ }).first(),
        ).toBeVisible();
        await page
            .getByRole("button", { name: /^Add .+ to cart$/ })
            .first()
            .click();

        await page.getByRole("button", { name: "Checkout" }).click();
        await expect(page).toHaveURL(/\/storefront\/cart/);
        await page.getByRole("button", { name: "Cash" }).click();

        // Fill a generous cash amount to guarantee >= total.
        const cashInput = page
            .getByRole("textbox")
            .or(
                page.locator(
                    'input[type="number"], input[inputmode="decimal"]',
                ),
            )
            .first();
        await cashInput.fill("100.00");
        await page
            .getByRole("button", { name: /Confirm|Complete|Pay/i })
            .click();
        await expect(page).toHaveURL(/\/storefront\/receipt/);
        await expect(page.getByText("Order Confirmed")).toBeVisible();

        // Reload dashboard and verify Orders count increased and payment method appears.
        await page.goto("/dashboard");
        const afterRes = await api.http.get("/api/v1/dashboard/summary");
        expect(afterRes.ok()).toBeTruthy();
        const after = (await afterRes.json()) as {
            totals: { orderCount: number } | null;
        };
        expect(after.totals?.orderCount).toBe(beforeOrders + 1);

        const todaySection = page.locator("section", {
            has: page.getByRole("heading", { name: "Today", level: 2 }),
        });
        await expect(
            todaySection.getByText(String(beforeOrders + 1)).first(),
        ).toBeVisible();
        await expect(page.getByText(/cash \(\d+\)/i)).toBeVisible();
    });

    test("[DASH-5] plugin DASHBOARD_WIDGET renders and links to the ledger page", async ({
        page,
    }) => {
        await page.goto("/dashboard");
        const widget = page.locator('[data-plugin="loyalty-sidebar"]').first();
        await expect(widget).toBeVisible();
        await expect(widget.getByText("Loyalty")).toBeVisible();
        await expect(
            widget.getByText(/\d+ points awarded across \d+ orders\./),
        ).toBeVisible();

        await widget.getByRole("button", { name: "View ledger" }).click();
        await expect(page).toHaveURL(/\/plugins\/loyalty-sidebar$/);
    });

    test("[DASH-6] cashier lacks dashboard:read in nav, page, and API", async ({
        api,
        browser,
    }) => {
        const suffix = uniqueSuffix();
        const username = `cashierdash_${suffix}`;
        const password = "CashierPassword123!";
        await api.createUser({
            name: "Dash Cashier",
            username,
            email: `${username}@example.test`,
            password,
            role: "cashier",
        });

        const session = await signInAs(browser, username, password);
        try {
            // Cashier should not see Dashboard in nav.
            await expect(
                session.page.getByRole("link", { name: "Dashboard" }),
            ).toHaveCount(0);

            // Direct navigation to /dashboard shows permission message.
            await session.page.goto("/dashboard");
            await expect(
                session.page.getByText(
                    "Your role does not include the dashboard.",
                ),
            ).toBeVisible();

            // Backend API returns 403.
            const res = await session.http.get("/api/v1/dashboard/summary");
            expect(res.status()).toBe(403);
        } finally {
            await session.close();
        }
    });
});
