import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseBridgeReply, type BridgeContext } from "./mobileReaderBridge.ts";

const page = "https://pos.example.test";
const inApp: BridgeContext = {
    pageOrigin: page,
    insideWebView: true,
    orderId: "order-1",
};
const result = JSON.stringify({
    type: "PAYMENT_RESULT",
    orderId: "order-1",
    paymentId: "pay-1",
});

describe("parseBridgeReply", () => {
    it("accepts the empty origin the Android WebView uses, inside the app", () => {
        assert.deepEqual(
            parseBridgeReply({ origin: "", data: result }, inApp),
            {
                type: "PAYMENT_RESULT",
                paymentId: "pay-1",
            },
        );
    });

    it("accepts a same-origin message", () => {
        assert.deepEqual(
            parseBridgeReply({ origin: page, data: result }, inApp),
            { type: "PAYMENT_RESULT", paymentId: "pay-1" },
        );
    });

    it("ignores an empty origin when the page is not inside the POS WebView", () => {
        assert.equal(
            parseBridgeReply(
                { origin: "", data: result },
                { ...inApp, insideWebView: false },
            ),
            null,
        );
    });

    it("ignores other windows, including opaque origins", () => {
        for (const origin of ["https://evil.example.test", "null"]) {
            assert.equal(
                parseBridgeReply({ origin, data: result }, inApp),
                null,
            );
        }
    });

    it("reads PAYMENT_FAILED with its reason, or a default", () => {
        const failed = (reason?: unknown) =>
            parseBridgeReply(
                {
                    origin: "",
                    data: JSON.stringify({ type: "PAYMENT_FAILED", reason }),
                },
                inApp,
            );
        assert.deepEqual(failed("Card declined"), {
            type: "PAYMENT_FAILED",
            reason: "Card declined",
        });
        assert.deepEqual(failed(), {
            type: "PAYMENT_FAILED",
            reason: "Reader payment failed",
        });
        assert.deepEqual(failed(42), {
            type: "PAYMENT_FAILED",
            reason: "Reader payment failed",
        });
    });

    it("takes an already-parsed object as well as a JSON string", () => {
        assert.deepEqual(
            parseBridgeReply(
                {
                    origin: "",
                    data: { type: "PAYMENT_RESULT", paymentId: "p" },
                },
                inApp,
            ),
            { type: "PAYMENT_RESULT", paymentId: "p" },
        );
    });

    it("ignores a reply for a different order", () => {
        const late = JSON.stringify({
            type: "PAYMENT_RESULT",
            orderId: "order-0",
            paymentId: "pay-0",
        });
        assert.equal(parseBridgeReply({ origin: "", data: late }, inApp), null);
    });

    it("rejects malformed messages without throwing", () => {
        for (const data of [
            "not json",
            "null",
            "42",
            '"text"',
            null,
            undefined,
            [],
            {},
            { type: "PAYMENT_RESULT" },
            { type: "PAYMENT_RESULT", paymentId: "" },
            { type: "PAYMENT_RESULT", paymentId: 7 },
            { type: "START_PAYMENT", orderId: "order-1", amount: "100" },
        ]) {
            assert.equal(
                parseBridgeReply({ origin: "", data }, inApp),
                null,
                JSON.stringify(data),
            );
        }
    });
});
