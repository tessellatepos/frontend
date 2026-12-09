import { anonymous as test, expect } from "./fixtures.ts";

/**
 * [SYS-11] The production image: the built SPA served by nginx with the
 * project's nginx.conf, which proxies the API and the plugin routes to the
 * backend. `e2e/scripts/e2e-ci.sh` starts that container when E2E_NGINX=1 and
 * passes its address as E2E_NGINX_URL; without it these tests skip.
 */
const NGINX = process.env.E2E_NGINX_URL ?? "";

test.skip(!NGINX, "E2E_NGINX_URL is not set (run with E2E_NGINX=1)");
test.use({ baseURL: NGINX });

const HTML = { Accept: "text/html" };

test.describe("SPA behind nginx (SYS-11)", () => {
    test("[SYS-11] the built SPA loads, deep links fall back to it, assets are cached", async ({
        request,
        page,
    }) => {
        const root = await request.get("/", { headers: HTML });
        expect(root.status()).toBe(200);
        const html = await root.text();
        expect(html).toContain("<script");

        // A client-side route is not a file: nginx must answer with the SPA.
        const deep = await request.get("/storefront/not-a-till", {
            headers: HTML,
        });
        expect(deep.status()).toBe(200);
        expect(await deep.text()).toContain("<script");

        // Built assets are fingerprinted and cached for a year; a missing one is a 404.
        const asset = /(?:src|href)="(\/assets\/[^"]+\.js)"/.exec(html)?.[1];
        expect(asset, "index.html references a built script").toBeTruthy();
        const js = await request.get(asset!);
        expect(js.status()).toBe(200);
        expect(js.headers()["cache-control"]).toContain("immutable");
        expect((await request.get("/assets/does-not-exist.js")).status()).toBe(
            404,
        );

        // And a browser really renders it: the signed-out visitor sees the login page.
        await page.goto("/login");
        await expect(page.getByLabel("Email or username")).toBeVisible();
    });

    test("[SYS-11] /api, /gateway and /auth go to the backend, not to the SPA", async ({
        request,
    }) => {
        const status = await request.get("/api/v1/setup/status", {
            headers: HTML,
        });
        expect(status.status()).toBe(200);
        expect(status.headers()["content-type"]).toContain("application/json");
        expect(await status.json()).toHaveProperty("needsSetup");

        // Needs the backend's own answer: JSON 401, never index.html.
        const orders = await request.get("/api/v1/config/devices", {
            headers: HTML,
        });
        expect(orders.status()).toBe(401);
        expect(orders.headers()["content-type"]).toContain("application/json");

        const gateway = await request.get("/gateway/v1/docs");
        expect(gateway.status()).toBe(200);
    });

    test("[SYS-11] plugin routes: pages navigate to the SPA, bundles and API calls reach the backend", async ({
        request,
    }) => {
        // Browser navigation to a plugin page is the SPA's.
        const page = await request.get("/plugins/loyalty-sidebar/ledger", {
            headers: HTML,
        });
        expect(page.status()).toBe(200);
        expect(page.headers()["content-type"]).toContain("text/html");
        expect(await page.text()).toContain("<script");

        // The plugin's client bundle is served by the backend, even for an HTML-accepting client.
        const bundle = await request.get(
            "/plugins/loyalty-sidebar/assets/client.js",
            { headers: HTML },
        );
        expect(bundle.status()).toBe(200);
        expect(bundle.headers()["content-type"]).toMatch(/javascript/);

        // A real plugin API path stays on the backend: its 401 is JSON, not the SPA.
        const api = await request.get("/plugins/loyalty-sidebar/api/summary", {
            headers: HTML,
        });
        expect(api.status()).toBe(401);
        expect(api.headers()["content-type"]).toContain("application/json");
    });
});
