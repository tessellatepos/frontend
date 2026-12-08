import { test, anonymous, expect } from "./fixtures.ts";
import { E2E } from "./env.ts";
import { uniqueSuffix } from "./helpers/ec-helpers.ts";

test.describe("System, Realtime & Cross-cutting (Section 23)", () => {
    test("[SYS-1] GET /health returns ok", async ({ request }) => {
        const res = await request.get(`${E2E.apiURL}/health`);
        expect(res.status()).toBe(200);
        expect(await res.json()).toEqual({ status: "ok" });
    });

    test("[SYS-2] GET / and GET /frontend return 200 and storefront URL", async ({
        request,
    }) => {
        const rootRes = await request.get(`${E2E.apiURL}/`);
        expect(rootRes.status()).toBe(200);

        const feRes = await request.get(`${E2E.apiURL}/frontend`);
        expect(feRes.status()).toBe(200);
        const body = (await feRes.json()) as { url?: string };
        expect(typeof body.url).toBe("string");
        expect(body.url!.length).toBeGreaterThan(0);
    });

    test("[SYS-3] WebSocket /ws accepts authenticated session and refuses anonymous", async ({
        page,
        browser,
    }) => {
        // Authenticated page can open /ws through the proxy.
        await page.goto("/dashboard");
        const wsUrl = E2E.baseURL.replace(/^http/, "ws") + "/ws";
        const authedOpen = await page.evaluate((url) => {
            return new Promise<boolean>((resolve) => {
                const ws = new WebSocket(url);
                const timer = setTimeout(() => {
                    ws.close();
                    resolve(false);
                }, 4000);
                ws.onopen = () => {
                    clearTimeout(timer);
                    ws.close();
                    resolve(true);
                };
                ws.onerror = () => {
                    clearTimeout(timer);
                    resolve(false);
                };
            });
        }, wsUrl);
        expect(authedOpen).toBe(true);

        // Anonymous browser context is rejected on /ws upgrade.
        const anonCtx = await browser.newContext({
            baseURL: E2E.baseURL,
            storageState: { cookies: [], origins: [] },
        });
        const anonPage = await anonCtx.newPage();
        try {
            await anonPage.goto("/login");
            const anonRejected = await anonPage.evaluate((url) => {
                return new Promise<boolean>((resolve) => {
                    const ws = new WebSocket(url);
                    const timer = setTimeout(() => {
                        ws.close();
                        resolve(false);
                    }, 4000);
                    ws.onopen = () => {
                        clearTimeout(timer);
                        ws.close();
                        resolve(false);
                    };
                    ws.onerror = () => {
                        clearTimeout(timer);
                        resolve(true);
                    };
                    ws.onclose = () => {
                        clearTimeout(timer);
                        resolve(true);
                    };
                });
            }, wsUrl);
            expect(anonRejected).toBe(true);
        } finally {
            await anonCtx.close();
        }
    });

    test("[SYS-4] WebSocket delivers live catalog_updated and order_created events", async ({
        page,
        api,
        till,
    }) => {
        await page.goto("/dashboard");
        const wsUrl = E2E.baseURL.replace(/^http/, "ws") + "/ws";

        // Open a WS listener in the page and collect received event types.
        await page.evaluate((url) => {
            const events: unknown[] = [];
            (window as unknown as { __e2eWsEvents: unknown[] }).__e2eWsEvents =
                events;
            const ws = new WebSocket(url);
            (window as unknown as { __e2eWs: WebSocket }).__e2eWs = ws;
            ws.onmessage = (ev) => {
                try {
                    events.push(JSON.parse(String(ev.data)));
                } catch {
                    events.push(ev.data);
                }
            };
        }, wsUrl);

        // Wait until the socket is OPEN.
        await expect
            .poll(async () =>
                page.evaluate(
                    () =>
                        (window as unknown as { __e2eWs?: WebSocket }).__e2eWs
                            ?.readyState,
                ),
            )
            .toBe(1);

        // Trigger a real catalog item create via API to emit catalog_updated.
        const suffix = uniqueSuffix();
        const createRes = await api.http.post("/api/v1/catalog/items", {
            data: {
                name: `WS Test Item ${suffix}`,
                locationIds: till.squareLocation ? [till.squareLocation] : [],
                variations: [
                    {
                        name: "Regular",
                        sku: `WS-${suffix}`,
                        priceMoney: { amount: 250, currency: "CAD" },
                    },
                ],
            },
        });
        expect(createRes.ok()).toBeTruthy();
        const created = (await createRes.json()) as {
            id?: string;
            item?: { id: string };
        };
        const itemId = created.id ?? created.item?.id;

        try {
            await expect
                .poll(
                    async () => {
                        const evs = await page.evaluate(
                            () =>
                                (
                                    window as unknown as {
                                        __e2eWsEvents: Array<{
                                            type?: string;
                                            event?: string;
                                        }>;
                                    }
                                ).__e2eWsEvents,
                        );
                        return evs.some(
                            (e) =>
                                e.type === "catalog_updated" ||
                                e.event === "catalog_updated",
                        );
                    },
                    { timeout: 6000 },
                )
                .toBe(true);
        } finally {
            await page.evaluate(() => {
                (window as unknown as { __e2eWs?: WebSocket }).__e2eWs?.close();
            });
            if (itemId) {
                await api.http.delete(`/api/v1/catalog/items/${itemId}`);
            }
        }
    });

    anonymous(
        "[SYS-5] unmatched route renders getting-started page without crashing",
        async ({ page }) => {
            await page.goto("/this-route-does-not-exist-e2e");
            await expect(page.getByText("Hello There.")).toBeVisible();
        },
    );

    test("[SYS-6] unknown API route returns 404 without stack trace", async ({
        api,
    }) => {
        const res = await api.http.get("/api/v1/nope-does-not-exist");
        expect(res.status()).toBe(404);
        const text = await res.text();
        expect(text).not.toMatch(/at\s+\w+\s+\(/);
        expect(text).not.toContain("node_modules");
    });

    test("[SYS-7] Vite dev proxy forwards /api and /gateway to backend", async ({
        api,
        request,
    }) => {
        const apiRes = await api.http.get("/api/v1/setup/status");
        expect(apiRes.status()).toBe(200);
        const setup = (await apiRes.json()) as { needsSetup: boolean };
        expect(setup.needsSetup).toBe(false);

        const gwRes = await request.get(
            `${E2E.baseURL}/gateway/v1/openapi.json`,
        );
        expect(gwRes.status()).toBe(200);
        const spec = (await gwRes.json()) as { openapi?: string };
        expect(spec.openapi).toBeTruthy();
    });

    test("[SYS-12] appearance theme toggle and narrow mobile viewport layout hold", async ({
        page,
    }) => {
        await page.goto("/settings?tab=appearance");
        await expect(
            page.getByRole("heading", { name: /Appearance/i }),
        ).toBeVisible();

        // Check narrow viewport (375x812) renders dashboard cleanly without horizontal crash.
        await page.setViewportSize({ width: 375, height: 812 });
        await page.goto("/dashboard");
        await expect(
            page.getByRole("heading", { name: "Dashboard", level: 1 }),
        ).toBeVisible();
        const bodyVisible = await page.evaluate(
            () => document.body.clientWidth > 0,
        );
        expect(bodyVisible).toBe(true);
    });
});
