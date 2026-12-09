import { test, expect } from "./fixtures.ts";
import { E2E } from "./env.ts";
import { getLocations, uniqueSuffix } from "./helpers/ec-helpers.ts";

function basicAuth(clientId: string, clientSecret: string): string {
    return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`;
}

test.describe("API Credentials & Public Gateway (Section 20)", () => {
    test("[CRED-1] [CRED-2] [CRED-3] [CRED-4] [CRED-5] [CRED-6] [CRED-7] manage API credentials through UI and API", async ({
        page,
        api,
        request,
    }) => {
        const suffix = uniqueSuffix();
        const credName = `E2E Store ${suffix}`;

        // [CRED-1] Scopes endpoint and Settings -> API credentials UI.
        const scopesRes = await api.http.get("/api/v1/credentials/scopes");
        expect(scopesRes.ok()).toBeTruthy();

        await page.goto("/settings?tab=api-credentials");
        await expect(
            page.getByRole("heading", { name: "API credentials" }),
        ).toBeVisible();
        await expect(
            page.getByRole("columnheader", { name: "Client ID" }),
        ).toBeVisible();

        // [CRED-2] Create a credential via "New credential" dialog.
        await page.getByRole("button", { name: "New credential" }).click();
        const dialog = page.getByRole("dialog");
        await expect(
            dialog.getByRole("heading", { name: "New API credential" }),
        ).toBeVisible();

        await dialog.getByLabel("Name").fill(credName);

        // Select locations:read and catalog:read scopes.
        const scopesFieldset = dialog.locator("fieldset", {
            hasText: "Scopes",
        });
        await scopesFieldset.locator('input[type="checkbox"]').first().check();
        const locationsScopeRow = scopesFieldset.locator("div", {
            hasText: /^locations/i,
        });
        await locationsScopeRow
            .locator('input[type="checkbox"]')
            .first()
            .check();

        // Select first location ("Test Store").
        const locFieldset = dialog.getByRole("group", { name: "Locations" });
        await locFieldset.locator('input[type="checkbox"]').first().check();

        // Set allowed origin and webhook URL so webhook signing secret + deliveries are enabled.
        await dialog
            .getByLabel(/Allowed origins/i)
            .fill("https://shop.example.test");
        await dialog
            .getByLabel(/Webhook URL/i)
            .fill("https://shop.example.test/hooks/tessellate");

        await dialog.getByRole("button", { name: "Create" }).click();

        // SecretDialog shows Client ID, Client secret, and Webhook signing secret once.
        await expect(
            dialog.getByRole("heading", { name: "Save these now" }),
        ).toBeVisible();
        const clientId = (
            await dialog.locator('code[aria-label="Client ID"]').textContent()
        )?.trim();
        const initialSecret = (
            await dialog
                .locator('code[aria-label="Client secret"]')
                .textContent()
        )?.trim();
        const webhookSecret = (
            await dialog
                .locator('code[aria-label="Webhook signing secret"]')
                .textContent()
        )?.trim();

        expect(clientId).toBeTruthy();
        expect(initialSecret).toBeTruthy();
        expect(webhookSecret).toBeTruthy();

        await dialog.getByRole("button", { name: "I've saved them" }).click();
        await expect(dialog).toBeHidden();

        // Credential row appears in table.
        const row = page.locator("tr", { hasText: credName });
        await expect(row).toBeVisible();
        await expect(row.getByText("Active")).toBeVisible();

        // Verify initial secret authenticates against gateway.
        const gwBefore = await request.get(
            `${E2E.baseURL}/gateway/v1/locations`,
            {
                headers: {
                    Authorization: basicAuth(clientId!, initialSecret!),
                },
            },
        );
        expect(gwBefore.status()).toBe(200);

        // [CRED-3] Edit credential scopes via PATCH.
        const patchRes = await api.http.patch(
            `/api/v1/credentials/${clientId}`,
            {
                data: {
                    scopes: [
                        "locations:read",
                        "catalog:read",
                        "customers:read",
                    ],
                },
            },
        );
        expect(patchRes.ok()).toBeTruthy();

        // [CRED-7] View webhook deliveries dialog ("No deliveries yet.").
        await row
            .getByRole("button", { name: `Webhook deliveries for ${credName}` })
            .click();
        await expect(dialog.getByText("No deliveries yet.")).toBeVisible();
        await dialog.getByRole("button", { name: "Close" }).click();
        await expect(dialog).toBeHidden();

        // [CRED-5] Rotate webhook signing secret via API.
        const rotWhRes = await api.http.post(
            `/api/v1/credentials/${clientId}/rotate-webhook-secret`,
        );
        expect(rotWhRes.ok()).toBeTruthy();
        const rotWhBody = (await rotWhRes.json()) as {
            webhook_secret?: string;
        };
        expect(rotWhBody.webhook_secret).toBeTruthy();
        expect(rotWhBody.webhook_secret).not.toBe(webhookSecret);

        // [CRED-4] Rotate client secret via UI (0 overlap -> old secret immediately invalid).
        await row
            .getByRole("button", { name: `Rotate secret for ${credName}` })
            .click();
        await dialog.getByRole("button", { name: /^Rotate/i }).click();
        await expect(
            dialog.getByRole("heading", { name: "Save these now" }),
        ).toBeVisible();
        const rotatedSecret = (
            await dialog
                .locator('code[aria-label="Client secret"]')
                .textContent()
        )?.trim();
        expect(rotatedSecret).toBeTruthy();
        expect(rotatedSecret).not.toBe(initialSecret);
        await dialog.getByRole("button", { name: "I've saved them" }).click();

        const gwOld = await request.get(`${E2E.baseURL}/gateway/v1/locations`, {
            headers: { Authorization: basicAuth(clientId!, initialSecret!) },
        });
        expect(gwOld.status()).toBe(401);

        const gwNew = await request.get(`${E2E.baseURL}/gateway/v1/locations`, {
            headers: { Authorization: basicAuth(clientId!, rotatedSecret!) },
        });
        expect(gwNew.status()).toBe(200);

        // [CRED-6] Revoke credential via UI -> rejected with 401.
        await row.getByRole("button", { name: `Revoke ${credName}` }).click();
        await dialog.getByRole("button", { name: /^Revoke/i }).click();
        await expect(row.getByText("Revoked")).toBeVisible();

        const gwRevoked = await request.get(
            `${E2E.baseURL}/gateway/v1/locations`,
            {
                headers: {
                    Authorization: basicAuth(clientId!, rotatedSecret!),
                },
            },
        );
        expect(gwRevoked.status()).toBe(401);
    });

    test("[GW-1] [GW-2] OpenAPI spec, docs, and gateway auth error responses", async ({
        api,
        request,
    }) => {
        const locations = await getLocations(api);
        const locId = locations[0].id;

        // [GW-1] Public OpenAPI JSON and Swagger/docs HTML.
        const specRes = await request.get(
            `${E2E.baseURL}/gateway/v1/openapi.json`,
        );
        expect(specRes.status()).toBe(200);
        const spec = (await specRes.json()) as {
            openapi: string;
            paths: Record<string, unknown>;
        };
        expect(spec.openapi).toMatch(/^3\./);
        expect(Object.keys(spec.paths).length).toBeGreaterThan(0);

        const docsRes = await request.get(`${E2E.baseURL}/gateway/v1/docs`);
        expect(docsRes.status()).toBe(200);

        // Create a limited-scope credential (only locations:read).
        const credRes = await api.http.post("/api/v1/credentials", {
            data: {
                name: `GW Auth ${uniqueSuffix()}`,
                scopes: ["locations:read"],
                location_ids: [locId],
            },
        });
        expect(credRes.status()).toBe(201);
        const { client_id, client_secret } = (await credRes.json()) as {
            client_id: string;
            client_secret: string;
        };

        try {
            // Scoped OpenAPI only includes operations for locations:read.
            const scopedSpecRes = await request.get(
                `${E2E.baseURL}/gateway/v1/openapi.json`,
                {
                    headers: {
                        Authorization: basicAuth(client_id, client_secret),
                    },
                },
            );
            expect(scopedSpecRes.status()).toBe(200);
            const scopedSpec = (await scopedSpecRes.json()) as {
                paths: Record<string, unknown>;
            };
            expect(Object.keys(scopedSpec.paths).length).toBeLessThan(
                Object.keys(spec.paths).length,
            );

            // [GW-2] No credentials -> 401.
            const noAuth = await request.get(
                `${E2E.baseURL}/gateway/v1/locations`,
            );
            expect(noAuth.status()).toBe(401);

            // Wrong secret -> 401.
            const badAuth = await request.get(
                `${E2E.baseURL}/gateway/v1/locations`,
                {
                    headers: {
                        Authorization: basicAuth(client_id, "wrong-secret"),
                    },
                },
            );
            expect(badAuth.status()).toBe(401);

            // Missing scope (customers:read not granted) -> 403.
            const wrongScope = await request.get(
                `${E2E.baseURL}/gateway/v1/customers`,
                {
                    headers: {
                        Authorization: basicAuth(client_id, client_secret),
                    },
                },
            );
            expect(wrongScope.status()).toBe(403);
        } finally {
            await api.http.post(`/api/v1/credentials/${client_id}/revoke`);
        }
    });

    test("[GW-3] [GW-4] [GW-5] [GW-6] [GW-7] [GW-10] gateway catalog, locations, customers, orders, idempotency, and cancel", async ({
        api,
        request,
    }) => {
        const suffix = uniqueSuffix();
        const locations = await getLocations(api);
        const locId = locations[0].id;

        // Create an online catalog item so GW-3 and GW-6 have a known variation.
        const itemRes = await api.http.post("/api/v1/catalog/items", {
            data: {
                name: `Gateway Espresso ${suffix}`,
                locationIds: [locId],
                variations: [
                    {
                        name: "Regular",
                        sku: `GW-${suffix}`,
                        priceMoney: { amount: 500, currency: "CAD" },
                    },
                ],
            },
        });
        expect(itemRes.ok()).toBeTruthy();
        const item = (await itemRes.json()) as {
            id: string;
            variations: Array<{ id: string }>;
        };
        const variationId = item.variations[0].id;
        await api.http.put(`/api/v1/catalog/items/${item.id}/channels`, {
            data: { channels: ["pos", "online"] },
        });

        // Create a full-scope gateway credential.
        const credRes = await api.http.post("/api/v1/credentials", {
            data: {
                name: `GW Full ${suffix}`,
                scopes: [
                    "catalog:read",
                    "locations:read",
                    "customers:read",
                    "customers:write",
                    "orders:read",
                    "orders:write",
                ],
                location_ids: [locId],
            },
        });
        expect(credRes.status()).toBe(201);
        const { client_id, client_secret } = (await credRes.json()) as {
            client_id: string;
            client_secret: string;
        };
        const auth = { Authorization: basicAuth(client_id, client_secret) };

        let customerId: string | undefined;
        try {
            // [GW-4] Locations list and single location.
            const locsRes = await request.get(
                `${E2E.baseURL}/gateway/v1/locations`,
                { headers: auth },
            );
            expect(locsRes.status()).toBe(200);
            const locsBody = (await locsRes.json()) as Array<{ id: string }>;
            expect(locsBody.some((l) => l.id === locId)).toBe(true);

            const oneLocRes = await request.get(
                `${E2E.baseURL}/gateway/v1/locations/${locId}`,
                { headers: auth },
            );
            expect(oneLocRes.status()).toBe(200);

            // [GW-3] Browse online catalog via gateway.
            const itemsList = await request.get(
                `${E2E.baseURL}/gateway/v1/items?limit=10`,
                { headers: auth },
            );
            expect(itemsList.status()).toBe(200);

            const itemsSearch = await request.get(
                `${E2E.baseURL}/gateway/v1/items/search?q=${encodeURIComponent(`GW-${suffix}`)}`,
                { headers: auth },
            );
            expect(itemsSearch.status()).toBe(200);
            const searchJson = (await itemsSearch.json()) as {
                items: Array<{ id: string }>;
            };
            expect(searchJson.items.some((i) => i.id === item.id)).toBe(true);

            const byId = await request.get(
                `${E2E.baseURL}/gateway/v1/items/by-id/${item.id}`,
                { headers: auth },
            );
            expect(byId.status()).toBe(200);

            const atLoc = await request.get(
                `${E2E.baseURL}/gateway/v1/items/${locId}`,
                { headers: auth },
            );
            expect(atLoc.status()).toBe(200);

            const cats = await request.get(
                `${E2E.baseURL}/gateway/v1/catalog/categories`,
                { headers: auth },
            );
            expect(cats.status()).toBe(200);

            // [GW-5] Customers create, read, update, list via gateway.
            const custCreate = await request.post(
                `${E2E.baseURL}/gateway/v1/customers`,
                {
                    headers: auth,
                    data: {
                        given_name: "Shopper",
                        family_name: `GW_${suffix}`,
                        company_name: "",
                        email: `shopper.${suffix}@example.test`,
                        phone_number: "",
                        note: "",
                        tags: [],
                    },
                },
            );
            expect(custCreate.status()).toBe(201);
            const cust = (await custCreate.json()) as { id: string };
            customerId = cust.id;

            const custGet = await request.get(
                `${E2E.baseURL}/gateway/v1/customers/${customerId}`,
                { headers: auth },
            );
            expect(custGet.status()).toBe(200);

            const custPatch = await request.patch(
                `${E2E.baseURL}/gateway/v1/customers/${customerId}`,
                { headers: auth, data: { note: "Gateway note" } },
            );
            expect(custPatch.status()).toBe(200);

            // [GW-6] Create an order with Idempotency-Key.
            const idemKey = `idem-${suffix}`;
            const orderBody = {
                location_id: locId,
                customer_id: customerId,
                line_items: [{ variation_id: variationId, quantity: "1" }],
            };
            const ord1 = await request.post(
                `${E2E.baseURL}/gateway/v1/orders`,
                {
                    headers: { ...auth, "Idempotency-Key": idemKey },
                    data: orderBody,
                },
            );
            expect(ord1.ok()).toBeTruthy();
            const createdOrder = (await ord1.json()) as { id: string };
            expect(createdOrder.id).toBeTruthy();

            // Same key + same body returns the same order.
            const ordReplay = await request.post(
                `${E2E.baseURL}/gateway/v1/orders`,
                {
                    headers: { ...auth, "Idempotency-Key": idemKey },
                    data: orderBody,
                },
            );
            expect(ordReplay.ok()).toBeTruthy();
            const replayed = (await ordReplay.json()) as { id: string };
            expect(replayed.id).toBe(createdOrder.id);

            // Same key + different body conflicts (422 per Idempotency-Key spec).
            const ordConflict = await request.post(
                `${E2E.baseURL}/gateway/v1/orders`,
                {
                    headers: { ...auth, "Idempotency-Key": idemKey },
                    data: {
                        location_id: locId,
                        line_items: [
                            { variation_id: variationId, quantity: "2" },
                        ],
                    },
                },
            );
            expect(ordConflict.status()).toBe(422);

            // [GW-7] List and read own orders.
            const listOrders = await request.get(
                `${E2E.baseURL}/gateway/v1/orders`,
                { headers: auth },
            );
            expect(listOrders.status()).toBe(200);
            const ordersPage = (await listOrders.json()) as {
                orders: Array<{ id: string }>;
            };
            expect(
                ordersPage.orders.some((o) => o.id === createdOrder.id),
            ).toBe(true);

            const getOrder = await request.get(
                `${E2E.baseURL}/gateway/v1/orders/${createdOrder.id}`,
                { headers: auth },
            );
            expect(getOrder.status()).toBe(200);

            // [GW-10] Cancel the unpaid order.
            const cancelRes = await request.post(
                `${E2E.baseURL}/gateway/v1/orders/${createdOrder.id}/cancel`,
                { headers: auth },
            );
            expect(cancelRes.ok()).toBeTruthy();
            const canceled = (await cancelRes.json()) as { state?: string };
            expect(canceled.state).toBe("CANCELED");
        } finally {
            await api.http.post(`/api/v1/credentials/${client_id}/revoke`);
            if (customerId) {
                await api.http.delete(`/api/v1/customers/${customerId}`);
            }
            await api.http.delete(`/api/v1/catalog/items/${item.id}?hard=true`);
        }
    });

    test("[GW-11] [GW-13] [GW-14] gateway rate limit, CORS preflight, and inbound webhook signature rejection", async ({
        api,
        request,
    }) => {
        const locations = await getLocations(api);
        const locId = locations[0].id;
        const allowedOrigin = "https://publishable.example.test";

        const credRes = await api.http.post("/api/v1/credentials", {
            data: {
                name: `GW Rate CORS ${uniqueSuffix()}`,
                scopes: ["locations:read"],
                location_ids: [locId],
                rate_limit_per_minute: 2,
                origins: [allowedOrigin],
            },
        });
        expect(credRes.status()).toBe(201);
        const { client_id, client_secret } = (await credRes.json()) as {
            client_id: string;
            client_secret: string;
        };

        try {
            // [GW-13] CORS preflight through the frontend proxy: allowed origin
            // gets allow-origin; foreign gets 204 without it.
            const preAllowed = await request.fetch(
                `${E2E.baseURL}/gateway/v1/locations`,
                {
                    method: "OPTIONS",
                    headers: {
                        Origin: allowedOrigin,
                        "Access-Control-Request-Method": "GET",
                    },
                },
            );
            expect(preAllowed.status()).toBe(204);
            expect(preAllowed.headers()["access-control-allow-origin"]).toBe(
                allowedOrigin,
            );

            const preForeign = await request.fetch(
                `${E2E.baseURL}/gateway/v1/locations`,
                {
                    method: "OPTIONS",
                    headers: {
                        Origin: "https://evil.example.test",
                        "Access-Control-Request-Method": "GET",
                    },
                },
            );
            expect(preForeign.status()).toBe(204);
            expect(
                preForeign.headers()["access-control-allow-origin"],
            ).toBeUndefined();

            // [GW-11] Rate limit: 2 allowed, 3rd returns 429.
            const auth = { Authorization: basicAuth(client_id, client_secret) };
            const r1 = await request.get(
                `${E2E.baseURL}/gateway/v1/locations`,
                {
                    headers: auth,
                },
            );
            const r2 = await request.get(
                `${E2E.baseURL}/gateway/v1/locations`,
                {
                    headers: auth,
                },
            );
            const r3 = await request.get(
                `${E2E.baseURL}/gateway/v1/locations`,
                {
                    headers: auth,
                },
            );
            expect(r1.status()).toBe(200);
            expect(r2.status()).toBe(200);
            expect(r3.status()).toBe(429);

            // [GW-14] Inbound payment webhook rejects unknown/unsigned payload.
            const badHook = await request.post(
                `${E2E.baseURL}/webhooks/square`,
                {
                    headers: {
                        "x-square-hmacsha256-signature": "invalid-sig",
                    },
                    data: { type: "payment.updated" },
                },
            );
            expect(badHook.status()).toBeGreaterThanOrEqual(400);
            expect(badHook.status()).toBeLessThan(500);
        } finally {
            await api.http.post(`/api/v1/credentials/${client_id}/revoke`);
        }
    });
});
