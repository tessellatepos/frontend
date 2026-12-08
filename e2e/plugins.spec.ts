import { request as playwrightRequest } from "@playwright/test";
import { test, expect } from "./fixtures.ts";
import { E2E } from "./env.ts";
import { uniqueSuffix } from "./helpers/ec-helpers.ts";

test.describe("Plugins & Multi-Page Mounts (Section 21)", () => {
    test("[PLG-1] [PLG-10] [PLG-15] plugin discovery returns loyalty-sidebar metadata and client bundle is served", async ({
        api,
        request,
    }) => {
        // [PLG-1] Discovery endpoint.
        const discRes = await api.http.get("/api/v1/plugins-discovery");
        expect(discRes.status()).toBe(200);
        const body = (await discRes.json()) as {
            plugins: Array<{
                name: string;
                version: string;
                permissions: string[];
                clientEntryUrl?: string;
            }>;
        };
        const loyalty = body.plugins.find((p) => p.name === "loyalty-sidebar");
        expect(loyalty).toBeTruthy();
        expect(loyalty!.clientEntryUrl).toContain(
            "/plugins/loyalty-sidebar/assets/client.js",
        );
        // [PLG-15] Permissions declared in manifest are exposed.
        expect(Array.isArray(loyalty!.permissions)).toBe(true);
        expect(loyalty!.permissions.length).toBeGreaterThan(0);

        // [PLG-10] Client bundle is served via Vite proxy.
        const bundleRes = await request.get(
            `${E2E.baseURL}${loyalty!.clientEntryUrl}`,
        );
        expect(bundleRes.status()).toBe(200);
        const js = await bundleRes.text();
        expect(js.length).toBeGreaterThan(100);
    });

    test("[PLG-2] Settings -> Plugins tab lists installed plugin details and mounts", async ({
        page,
    }) => {
        await page.goto("/settings?tab=plugins");
        await expect(
            page.getByRole("heading", { name: "Plugins" }),
        ).toBeVisible();

        const row = page.locator("main li", { hasText: "loyalty-sidebar" });
        await expect(row).toBeVisible();
        await expect(row.getByText("Loaded")).toBeVisible();

        await row.getByRole("button", { name: "Details" }).click();
        await expect(row.getByText("Permissions")).toBeVisible();
        await expect(row.getByText("UI mounts")).toBeVisible();
        await expect(row.getByText("License")).toBeVisible();
    });

    test("[PLG-11] [PLG-12] multi-page mounts show in nav, in-app navigation works, and hard reload / deep link render SPA", async ({
        page,
    }) => {
        await page.goto("/dashboard");

        // Both example pages show in sidebar nav grouped under loyalty-sidebar.
        const nav = page.getByRole("navigation", { name: "Main" });
        await expect(nav.getByText("loyalty-sidebar")).toBeVisible();
        const ledgerLink = nav.getByRole("link", { name: "Ledger" });
        const customersLink = nav.getByRole("link", { name: "Customers" });
        await expect(ledgerLink).toBeVisible();
        await expect(customersLink).toBeVisible();
        await expect(ledgerLink).toHaveAttribute(
            "href",
            "/plugins/loyalty-sidebar",
        );
        await expect(customersLink).toHaveAttribute(
            "href",
            "/plugins/loyalty-sidebar/customers",
        );

        // [PLG-11] In-app navigation to index PAGE mount (/plugins/loyalty-sidebar).
        await ledgerLink.click();
        await expect(page).toHaveURL(/\/plugins\/loyalty-sidebar$/);
        await expect(page.getByText("Loyalty ledger")).toBeVisible();

        // Hard reload on index page still renders SPA, not backend response.
        await page.reload();
        await expect(page.getByText("Loyalty ledger")).toBeVisible();

        // [PLG-12] In-app navigation to sub-path PAGE mount (/plugins/loyalty-sidebar/customers).
        await nav.getByRole("link", { name: "Customers" }).click();
        await expect(page).toHaveURL(/\/plugins\/loyalty-sidebar\/customers$/);
        await expect(page.getByText("Loyalty customer tools.")).toBeVisible();

        // Hard reload on /plugins/loyalty-sidebar/customers renders the SPA page!
        await page.reload();
        await expect(page).toHaveURL(/\/plugins\/loyalty-sidebar\/customers$/);
        await expect(page.getByText("Loyalty customer tools.")).toBeVisible();

        // Direct deep-link navigation to /plugins/loyalty-sidebar/customers renders SPA.
        await page.goto("/plugins/loyalty-sidebar/customers");
        await expect(page.getByText("Loyalty customer tools.")).toBeVisible();
    });

    test("[PLG-13] plugin SETTINGS_TAB mount renders Loyalty card and links to ledger", async ({
        page,
    }) => {
        await page.goto("/settings");
        const loyaltyTab = page
            .getByRole("link", { name: "Loyalty" })
            .or(page.getByRole("button", { name: "Loyalty" }))
            .or(page.locator("main").getByText("Loyalty", { exact: true }))
            .first();
        await expect(loyaltyTab).toBeVisible();
        await loyaltyTab.click();

        await expect(page.getByText("Loyalty program")).toBeVisible();
        await expect(
            page.getByText(/\d+ points awarded across \d+ orders\./),
        ).toBeVisible();

        await page.getByRole("button", { name: "View ledger" }).click();
        await expect(page).toHaveURL(/\/plugins\/loyalty-sidebar$/);
        await expect(page.getByText("Loyalty ledger")).toBeVisible();
    });

    test("[PLG-16] DASHBOARD_WIDGET mount renders exactly one Loyalty card on /dashboard", async ({
        page,
    }) => {
        await page.goto("/dashboard");
        const widgets = page.locator('[data-plugin="loyalty-sidebar"]');
        await expect(widgets).toHaveCount(1);
        await expect(
            widgets.getByText(/\d+ points awarded across \d+ orders\./),
        ).toBeVisible();
        await widgets.getByRole("button", { name: "View ledger" }).click();
        await expect(page).toHaveURL(/\/plugins\/loyalty-sidebar$/);
    });

    test("[PLG-7] [PLG-8] plugin API routes under /plugins/<name>/api/... and ledger persistence", async ({
        page,
        api,
        till,
    }) => {
        // Summary and ledger routes under /api/ prefix return JSON.
        const summaryRes = await api.http.get(
            "/plugins/loyalty-sidebar/api/summary",
        );
        expect(summaryRes.status()).toBe(200);
        const summary = (await summaryRes.json()) as {
            points: number;
            orders: number;
        };
        expect(typeof summary.points).toBe("number");
        expect(typeof summary.orders).toBe("number");

        const ledgerRes = await api.http.get(
            "/plugins/loyalty-sidebar/api/ledger",
        );
        expect(ledgerRes.status()).toBe(200);
        const ledger = (await ledgerRes.json()) as { entries: unknown[] };
        expect(Array.isArray(ledger.entries)).toBe(true);

        // Customer summary route works for a real customer id.
        const suffix = uniqueSuffix();
        const custRes = await api.http.post("/api/v1/customers", {
            data: {
                given_name: "Loyalty",
                family_name: `Member_${suffix}`,
                company_name: "",
                email: `loyal.${suffix}@example.test`,
                phone_number: "",
                note: "",
                tags: [],
            },
        });
        expect(custRes.status()).toBe(201);
        const cust = (await custRes.json()) as { id: string };

        try {
            const custSummaryRes = await api.http.get(
                `/plugins/loyalty-sidebar/api/customers/${cust.id}/summary`,
            );
            expect(custSummaryRes.status()).toBe(200);

            // Unknown order returns 404 from plugin route.
            const missingAward = await api.http.post(
                `/plugins/loyalty-sidebar/api/orders/does-not-exist-${suffix}/award`,
            );
            expect(missingAward.status()).toBe(404);

            // Complete a real cash sale through the storefront; ReceiptPoints calls POST /api/orders/:id/award.
            await page.goto(`/storefront/${till.id}`);
            await page
                .getByRole("button", { name: /^Add .+ to cart$/ })
                .first()
                .click();
            await page.getByRole("button", { name: "Checkout" }).click();
            await expect(page).toHaveURL(/\/storefront\/cart/);
            await page.getByRole("button", { name: "Cash" }).click();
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
            await expect(
                page.getByText(
                    /(Awarded|Already awarded) \d+ points for this order\./,
                ),
            ).toBeVisible();

            // [PLG-8] Verify entry persisted in ledger and unique order_id makes re-award idempotent.
            const ledgerAfter = await api.http.get(
                "/plugins/loyalty-sidebar/api/ledger",
            );
            expect(ledgerAfter.status()).toBe(200);
            const afterBody = (await ledgerAfter.json()) as {
                entries: Array<{ order_id: string; points: number }>;
            };
            expect(afterBody.entries.length).toBeGreaterThan(0);
            const latestOrderId = afterBody.entries[0].order_id;

            const awardAgain = await api.http.post(
                `/plugins/loyalty-sidebar/api/orders/${latestOrderId}/award`,
            );
            expect(awardAgain.ok()).toBeTruthy();
            const awardAgainBody = (await awardAgain.json()) as {
                alreadyAwarded: boolean;
            };
            expect(awardAgainBody.alreadyAwarded).toBe(true);
        } finally {
            await api.http.delete(`/api/v1/customers/${cust.id}`);
        }

        // Anonymous request (no cookies) to plugin API is rejected (401).
        const anonHttp = await playwrightRequest.newContext({
            storageState: { cookies: [], origins: [] },
        });
        try {
            const anonRes = await anonHttp.get(
                `${E2E.apiURL}/plugins/loyalty-sidebar/api/ledger`,
            );
            expect(anonRes.status()).toBe(401);
        } finally {
            await anonHttp.dispose();
        }
    });

    test("[PLG-9] beforeOrderCreate hook blocks empty orders", async ({
        api,
        till,
    }) => {
        const res = await api.http.post("/api/v1/orders/create", {
            data: {
                locationId: till.squareLocation,
                deviceId: till.id,
                items: [],
            },
        });
        expect(res.status()).toBe(400);
    });

    test("[PLG-3] [PLG-4] [PLG-6] plugin install validation, SSRF guard, and trusted hosts", async ({
        api,
    }) => {
        // [PLG-3] Invalid/corrupt zip is rejected with 400.
        const badZip = await api.http.post("/api/v1/plugins-install/zip", {
            headers: { "Content-Type": "application/zip" },
            data: Buffer.from("not-a-valid-zip-file"),
        });
        expect(badZip.status()).toBe(400);

        // [PLG-4] URL install rejects localhost (SSRF guard) and unknown forge.
        const ssrfRes = await api.http.post("/api/v1/plugins-install/url", {
            data: { url: "http://127.0.0.1:3103/health" },
        });
        expect(ssrfRes.status()).toBe(400);

        const badForge = await api.http.post("/api/v1/plugins-install/url", {
            data: {
                url: "https://example.com/plugin.zip",
                forge: "unknown-forge",
            },
        });
        expect(badForge.status()).toBe(400);

        // [PLG-6] Trusted hosts list endpoint works.
        const hostsRes = await api.http.get("/api/v1/plugins-install/hosts");
        expect(hostsRes.status()).toBe(200);
    });

    test("[PLG-17] client plugin loader reports broken bundle in Plugins tab while app keeps working", async ({
        page,
    }) => {
        await page.route(
            /\/plugins\/loyalty-sidebar\/assets\/client\.js/,
            (route) =>
                route.fulfill({
                    status: 500,
                    contentType: "text/plain",
                    body: "Simulated bundle error",
                }),
        );

        await page.goto("/settings?tab=plugins");
        await expect(
            page.getByRole("heading", { name: "Plugins" }),
        ).toBeVisible();
        const row = page.locator("main li", { hasText: "loyalty-sidebar" });
        await expect(row).toBeVisible();
        await expect(row.getByText("Failed to load")).toBeVisible();

        // Rest of the app remains usable.
        await page.goto("/dashboard");
        await expect(
            page.getByRole("heading", { name: "Dashboard", level: 1 }),
        ).toBeVisible();
    });

    test("[PLG-14] a plugin's AUTH_METHOD mount shows on the login page (signin-example PIN pad)", async ({
        api,
        browser,
    }) => {
        // The PIN pad draws nothing until the owner enables the method.
        const PIN_METHOD = "/api/v1/auth-providers/signin-example-pin";
        const enable = await api.http.put(PIN_METHOD, {
            data: { enabled: true },
        });
        expect(enable.ok()).toBeTruthy();
        const context = await browser.newContext({
            baseURL: E2E.baseURL,
            storageState: { cookies: [], origins: [] },
        });
        try {
            const page = await context.newPage();
            await page.goto("/login");
            await expect(
                page.getByRole("heading", { name: "Sign in" }),
            ).toBeVisible();
            // The plugin's form is drawn inside the host's login card.
            const pad = page.locator('form[data-plugin="signin-example"]');
            await expect(pad.getByText("Sign in with PIN")).toBeVisible();
            await expect(pad.getByLabel("PIN")).toBeVisible();
            await expect(
                pad.getByRole("button", { name: "Sign in" }),
            ).toBeDisabled();
            // The keypad types into the read-only PIN field.
            for (const key of ["1", "2", "3", "4"]) {
                await pad
                    .getByRole("button", { name: key, exact: true })
                    .click();
            }
            await pad.getByPlaceholder("Email").fill("someone@example.com");
            await expect(
                pad.getByRole("button", { name: "Sign in" }),
            ).toBeEnabled();
        } finally {
            await context.close();
            await api.http.put(PIN_METHOD, { data: { enabled: false } });
        }
    });
});
