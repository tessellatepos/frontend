import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PluginApiError, PluginApiMethod } from "@tessellatepos/plugin-sdk";
import { createHostPluginApiClient } from "./pluginApiClient.ts";

interface CapturedCall {
    url: string;
    init: RequestInit | undefined;
}

function makeMockFetch(status = 200, responseBody: unknown = { ok: true }) {
    const calls: CapturedCall[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
        calls.push({ url: String(input), init });
        return new Response(JSON.stringify(responseBody), {
            status,
            headers: { "Content-Type": "application/json" },
        });
    };
    return { calls, fetchImpl };
}

describe("createHostPluginApiClient", () => {
    it("sends Bearer device token and includes credentials when paired", async () => {
        const { calls, fetchImpl } = makeMockFetch(200, { awarded: true });
        const client = createHostPluginApiClient(
            "http://localhost:5173",
            "loyalty-sidebar",
            {
                getAuthToken: () => "tsd_test_device_token",
                fetchImpl,
            },
        );

        const result = await client.call<{ awarded: boolean }>(
            "/api/orders/123/award",
            PluginApiMethod.POST,
            { source: "receipt" },
            { amountCents: 200n },
        );

        assert.deepEqual(result, { awarded: true });
        assert.equal(calls.length, 1);
        assert.equal(
            calls[0].url,
            "http://localhost:5173/plugins/loyalty-sidebar/api/orders/123/award?source=receipt",
        );
        assert.equal(calls[0].init?.method, "POST");
        assert.equal(calls[0].init?.credentials, "include");
        assert.deepEqual(calls[0].init?.headers, {
            "Content-Type": "application/json",
            Authorization: "Bearer tsd_test_device_token",
        });
        assert.equal(calls[0].init?.body, '{"amountCents":"200"}');
    });

    it("omits Authorization header and still includes credentials for staff sessions", async () => {
        const { calls, fetchImpl } = makeMockFetch(200, { entries: [] });
        const client = createHostPluginApiClient(
            "http://localhost:5173",
            "loyalty-sidebar",
            {
                getAuthToken: () => null,
                fetchImpl,
            },
        );

        const result = await client.call<{ entries: unknown[] }>(
            "/api/ledger",
            PluginApiMethod.GET,
        );

        assert.deepEqual(result, { entries: [] });
        assert.equal(calls.length, 1);
        assert.equal(calls[0].init?.credentials, "include");
        assert.deepEqual(calls[0].init?.headers, {});
        assert.equal(calls[0].init?.body, undefined);
    });

    it("reads the current auth token dynamically on each request", async () => {
        let token: string | null = null;
        const { calls, fetchImpl } = makeMockFetch();
        const client = createHostPluginApiClient(
            "http://localhost:5173",
            "loyalty-sidebar",
            {
                getAuthToken: () => token,
                fetchImpl,
            },
        );

        await client.call("/api/summary", PluginApiMethod.GET);
        token = "tsd_later_token";
        await client.call("/api/summary", PluginApiMethod.GET);

        assert.deepEqual(calls[0].init?.headers, {});
        assert.deepEqual(calls[1].init?.headers, {
            Authorization: "Bearer tsd_later_token",
        });
    });

    it("rejects path traversal and throws on non-OK responses", async () => {
        const { fetchImpl } = makeMockFetch(401, { error: "unauthorized" });
        const client = createHostPluginApiClient(
            "http://localhost:5173",
            "loyalty-sidebar",
            {
                getAuthToken: () => "tsd_test_device_token",
                fetchImpl,
            },
        );

        await assert.rejects(
            () => client.call("/../other/api/secret", PluginApiMethod.GET),
            /illegal path segment/,
        );
        await assert.rejects(
            () =>
                client.call(
                    "/%2e%2e/%2e%2e/api/v1/config/devices",
                    PluginApiMethod.GET,
                ),
            /illegal path segment/,
        );
        await assert.rejects(
            () =>
                client.call(
                    "/api/%2e%2e/%2e%2e/other/api/secret",
                    PluginApiMethod.GET,
                ),
            /illegal path segment/,
        );
        await assert.rejects(
            () => client.call("/api/..\\secret", PluginApiMethod.GET),
            /illegal path segment/,
        );
        await assert.rejects(
            () => client.call("/api/orders/123/award", PluginApiMethod.POST),
            /Plugin API call failed: POST \/api\/orders\/123\/award → 401/,
        );
    });

    it("attaches the Bearer device token on /plugins/<name>/ routes except assets", async () => {
        const { calls, fetchImpl } = makeMockFetch(200, { ok: true });
        const client = createHostPluginApiClient(
            "http://localhost:5173",
            "loyalty-sidebar",
            {
                getAuthToken: () => "tsd_test_device_token",
                fetchImpl,
            },
        );

        await client.call("/assets/client.js", PluginApiMethod.GET);
        await client.call("/legacy-status", PluginApiMethod.GET);
        await client.call("/api-fake/leak", PluginApiMethod.GET);
        await client.call("/api/summary", PluginApiMethod.GET);

        assert.deepEqual(calls[0].init?.headers, {});
        const bearer = { Authorization: "Bearer tsd_test_device_token" };
        assert.deepEqual(calls[1].init?.headers, bearer);
        assert.deepEqual(calls[2].init?.headers, bearer);
        assert.deepEqual(calls[3].init?.headers, bearer);
    });

    it("throws a PluginApiError carrying the status and parsed JSON body", async () => {
        const { fetchImpl } = makeMockFetch(409, {
            message: "Order already paid",
            code: "order_not_payable",
        });
        const client = createHostPluginApiClient(
            "http://localhost:5173",
            "loyalty-sidebar",
            { fetchImpl },
        );

        await assert.rejects(
            () => client.call("/api/pay", PluginApiMethod.POST, {}, { a: 1 }),
            (err: unknown) => {
                assert.ok(err instanceof PluginApiError);
                assert.equal(err.status, 409);
                assert.deepEqual(err.body, {
                    message: "Order already paid",
                    code: "order_not_payable",
                });
                return true;
            },
        );
    });

    it("keeps a non-JSON error body as text and an empty one as undefined", async () => {
        const make = (body: string) =>
            createHostPluginApiClient("http://localhost:5173", "p", {
                fetchImpl: async () => new Response(body, { status: 502 }),
            });

        await assert.rejects(
            () => make("Bad Gateway").call("/api/x", PluginApiMethod.GET),
            (err: unknown) =>
                err instanceof PluginApiError &&
                err.status === 502 &&
                err.body === "Bad Gateway",
        );
        await assert.rejects(
            () => make("").call("/api/x", PluginApiMethod.GET),
            (err: unknown) =>
                err instanceof PluginApiError && err.body === undefined,
        );
    });
});
