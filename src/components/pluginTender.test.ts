import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PluginUIMountPoint } from "@tessellatepos/plugin-sdk";
import {
    TenderError,
    UNCONFIRMED_PAYMENT_MESSAGE,
    findTenderMount,
    isConfirmedTenderOrder,
    loadTenders,
    payWithTender,
    recordedTenderLabel,
    tenderErrorMessage,
    type PluginTender,
} from "./pluginTender.ts";

const house: PluginTender = {
    id: "acme-tab",
    label: "House account",
    type: "ACCOUNT",
    plugin: "acme",
};

function json(status: number, body: unknown): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
    });
}

function completedOrder(
    id = "o1",
    tenderId = "acme-tab",
    label = "House Tab Persisted",
) {
    return {
        id,
        state: "COMPLETED",
        tenders: [
            {
                type: "ACCOUNT",
                pluginTender: {
                    tenderId,
                    pluginName: "acme",
                    label,
                    reference: "ref-1",
                },
            },
        ],
    };
}

describe("loadTenders", () => {
    it("reads the tender list", async () => {
        const list = await loadTenders(async (path) => {
            assert.equal(path, "/api/v1/orders/tenders");
            return json(200, { tenders: [house] });
        });
        assert.deepEqual(list, [house]);
    });

    it("treats a failed or empty tender list as empty", async () => {
        assert.deepEqual(
            await loadTenders(async () => json(403, { message: "no" })),
            [],
        );
        assert.deepEqual(
            await loadTenders(async () => json(200, { tenders: [] })),
            [],
        );
    });
});

describe("findTenderMount", () => {
    const component = () => null;
    const mounts = [
        {
            key: "other:0",
            pluginName: "other",
            def: {
                mount: PluginUIMountPoint.TENDER as const,
                tenderId: "acme-tab",
                component,
            },
        },
        {
            key: "acme:0",
            pluginName: "acme",
            def: {
                mount: PluginUIMountPoint.TENDER as const,
                tenderId: "acme-tab",
                component,
            },
        },
    ];

    it("matches by tender id and owning plugin", () => {
        assert.equal(findTenderMount(mounts, house)?.key, "acme:0");
        assert.equal(
            findTenderMount(mounts, { ...house, id: "cash-ish" }),
            undefined,
        );
    });
});

describe("payWithTender", () => {
    it("posts input and deviceId and resolves with a confirmed completed order", async () => {
        let seen: { path: string; init?: RequestInit } | undefined;
        const order = await payWithTender({
            fetchFn: async (path, init) => {
                seen = { path, init };
                return json(200, completedOrder("o1", "acme-tab", "Tab"));
            },
            orderId: "o1",
            tenderId: "acme-tab",
            input: { pin: "1234" },
            deviceId: "till-1",
        });
        assert.equal(order.id, "o1");
        assert.equal(seen?.path, "/api/v1/orders/o1/pay-plugin/acme-tab");
        assert.equal(seen?.init?.method, "POST");
        assert.deepEqual(JSON.parse(String(seen?.init?.body)), {
            input: { pin: "1234" },
            deviceId: "till-1",
        });
    });

    it("rejects a 200 payload that is not a matching completed order with a cashier-safe message", async () => {
        for (const bad of [
            { message: "ok" },
            { id: "o1", state: "OPEN", tenders: [] },
            completedOrder("other-order", "acme-tab"),
            completedOrder("o1", "other-tender"),
        ]) {
            await assert.rejects(
                payWithTender({
                    fetchFn: async () => json(200, bad),
                    orderId: "o1",
                    tenderId: "acme-tab",
                }),
                (err: unknown) =>
                    err instanceof TenderError &&
                    err.code === "unconfirmed" &&
                    err.message === UNCONFIRMED_PAYMENT_MESSAGE,
            );
        }
    });

    it("maps malformed plain-text 200 bodies to a cashier-safe message without raw parser text", async () => {
        await assert.rejects(
            payWithTender({
                fetchFn: async () =>
                    new Response("<html>proxy gateway ok</html>", {
                        status: 200,
                        headers: { "Content-Type": "text/html" },
                    }),
                orderId: "o1",
                tenderId: "acme-tab",
            }),
            (err: unknown) =>
                err instanceof TenderError &&
                err.code === "invalid_response" &&
                err.message === UNCONFIRMED_PAYMENT_MESSAGE &&
                !/SyntaxError|proxy gateway/.test(err.message),
        );
    });

    it("enforces the timeout while reading a stalled response body", async () => {
        const stalledResponse = {
            ok: true,
            status: 200,
            json: () => new Promise(() => {}),
        } as unknown as Response;

        await assert.rejects(
            payWithTender({
                fetchFn: async () => stalledResponse,
                orderId: "o1",
                tenderId: "acme-tab",
                timeoutMs: 15,
            }),
            (err: unknown) =>
                err instanceof TenderError &&
                err.code === "timeout" &&
                /did not answer in time/.test(err.message),
        );
    });

    it("enforces the timeout while reading a stalled error body", async () => {
        const stalledError = {
            ok: false,
            status: 500,
            json: () => new Promise(() => {}),
        } as unknown as Response;

        await assert.rejects(
            payWithTender({
                fetchFn: async () => stalledError,
                orderId: "o1",
                tenderId: "acme-tab",
                timeoutMs: 15,
            }),
            (err: unknown) =>
                err instanceof TenderError && err.code === "timeout",
        );
    });

    it("rejects a 402 decline with the plugin's string reason and ignores non-string messages", async () => {
        await assert.rejects(
            payWithTender({
                fetchFn: async () =>
                    json(402, {
                        message: "Over credit limit",
                        code: "declined",
                    }),
                orderId: "o1",
                tenderId: "acme-tab",
            }),
            (err: unknown) =>
                err instanceof TenderError &&
                err.message === "Over credit limit" &&
                err.status === 402,
        );
        await assert.rejects(
            payWithTender({
                fetchFn: async () =>
                    json(402, { message: { raw: true }, code: 123 }),
                orderId: "o1",
                tenderId: "acme-tab",
            }),
            (err: unknown) =>
                err instanceof TenderError &&
                err.message === "The tender declined the payment.",
        );
    });

    it("maps a request timeout and unreachable server", async () => {
        await assert.rejects(
            payWithTender({
                fetchFn: (_p, init) =>
                    new Promise((_resolve, reject) => {
                        init?.signal?.addEventListener("abort", () =>
                            reject(new Error("aborted")),
                        );
                    }),
                orderId: "o1",
                tenderId: "acme-tab",
                timeoutMs: 10,
            }),
            (err: unknown) =>
                err instanceof TenderError && err.code === "timeout",
        );
        await assert.rejects(
            payWithTender({
                fetchFn: async () => {
                    throw new TypeError("fetch failed");
                },
                orderId: "o1",
                tenderId: "acme-tab",
            }),
            (err: unknown) =>
                err instanceof TenderError && err.code === "network",
        );
    });
});

describe("tenderErrorMessage", () => {
    it("maps each backend code to its own message and falls back safely", () => {
        const codes = [
            "order_not_payable",
            "payment_in_progress",
            "tenders_unsupported",
            "payment_not_completed",
            "tender_not_found",
            "reversal_failed",
        ];
        const messages = codes.map((c) => tenderErrorMessage(409, c, "raw"));
        assert.equal(new Set(messages).size, codes.length);
        for (const m of messages) assert.notEqual(m, "raw");
        assert.equal(
            tenderErrorMessage(400, "payment_blocked", "Drawer closed"),
            "Payment was blocked: Drawer closed",
        );
        assert.equal(
            tenderErrorMessage(502, undefined, undefined),
            "Tender payment failed (status 502)",
        );
    });
});

describe("recordedTenderLabel and isConfirmedTenderOrder", () => {
    it("reads the label from the matching order.tenders[].pluginTender entry", () => {
        const order = {
            id: "o1",
            state: "COMPLETED",
            tenders: [
                {
                    type: "ACCOUNT",
                    pluginTender: {
                        tenderId: "other-tab",
                        label: "Other label",
                    },
                },
                {
                    type: "ACCOUNT",
                    pluginTender: {
                        tenderId: "acme-tab",
                        label: "Recorded House Tab",
                    },
                },
            ],
        };
        assert.equal(
            recordedTenderLabel(order as never, "acme-tab"),
            "Recorded House Tab",
        );
        assert.equal(isConfirmedTenderOrder(order, "o1", "acme-tab"), true);
        assert.equal(isConfirmedTenderOrder(null, "o1", "acme-tab"), false);
        assert.equal(recordedTenderLabel({} as never, "acme-tab"), undefined);
    });
});
