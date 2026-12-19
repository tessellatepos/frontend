import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    canRefundOrder,
    customerLabel,
    deliveryNeed,
    isTransactionOrder,
    orderStatus,
    pluginTenders,
    refundMessage,
    shortReference,
    tenderLabel,
    tenderState,
} from "./format.ts";

describe("customerLabel", () => {
    it("prefers the name, then company, then email, then id", () => {
        assert.equal(
            customerLabel({ id: "c1", given_name: "Ada", family_name: "L" }),
            "Ada L",
        );
        assert.equal(
            customerLabel({ id: "c1", company_name: "Acme", email: "a@b.c" }),
            "Acme",
        );
        assert.equal(customerLabel({ id: "c1", email: "a@b.c" }), "a@b.c");
        assert.equal(customerLabel({ id: "c1" }), "c1");
    });
});

describe("deliveryNeed", () => {
    it("names what each method needs", () => {
        assert.equal(deliveryNeed("EMAIL"), "an email address");
        assert.equal(deliveryNeed("SMS"), "a phone number");
        assert.equal(deliveryNeed("SHARE_MANUALLY"), "");
    });
});

describe("shortReference", () => {
    it("shortens only long references", () => {
        assert.equal(shortReference("abc"), "abc");
        assert.equal(shortReference("0123456789abcdef"), "01234567…");
    });
});

describe("isTransactionOrder", () => {
    it("respects explicit navigation state", () => {
        assert.equal(isTransactionOrder("/transactions", null), true);
        assert.equal(
            isTransactionOrder("/orders", {
                deviceId: "dev-1",
                source: { name: "Tessellate POS - From Device:dev-1" },
            }),
            false,
        );
    });

    it("detects till orders on refresh via deviceId or source name substring", () => {
        assert.equal(
            isTransactionOrder(undefined, { deviceId: "dev-1" }),
            true,
        );
        assert.equal(
            isTransactionOrder(undefined, {
                source: { name: "Tessellate POS - From Device:dev-1" },
            }),
            true,
        );
        assert.equal(
            isTransactionOrder(undefined, {
                source: { name: "From Device:dev-1" },
            }),
            true,
        );
        assert.equal(
            isTransactionOrder(undefined, {
                source: { name: "Online Store" },
            }),
            false,
        );
        assert.equal(isTransactionOrder(undefined, null), false);
    });
});

const paid = { pluginTender: { label: "House tab" } };
const reversed = {
    pluginTender: { label: "House tab", reversedAt: "2026-12-15T00:00:00Z" },
};

describe("tender helpers", () => {
    it("keeps only plugin tenders and names them", () => {
        assert.deepEqual(pluginTenders([paid, {}]), [paid]);
        assert.deepEqual(pluginTenders(undefined), []);
        assert.equal(tenderLabel(paid), "House tab");
        assert.equal(
            tenderLabel({ pluginTender: { pluginName: "tab" } }),
            "tab",
        );
        assert.equal(tenderLabel({ pluginTender: {} }), "Plugin");
        assert.equal(tenderState(paid), "Paid");
        assert.equal(tenderState(reversed), "Refunded");
    });

    it("works out refunded for a canceled order with reversed tenders", () => {
        assert.equal(orderStatus("CANCELED", "unpaid", [reversed]), "refunded");
        assert.equal(orderStatus("CANCELED", "unpaid", [paid]), "unpaid");
        assert.equal(orderStatus("CANCELED", "unpaid", []), "unpaid");
        assert.equal(orderStatus("COMPLETED", "paid", [paid]), "paid");
    });

    it("offers a refund only on a completed order with a live plugin tender", () => {
        assert.equal(canRefundOrder("COMPLETED", [paid], true), true);
        assert.equal(canRefundOrder("COMPLETED", [paid], false), false);
        assert.equal(canRefundOrder("OPEN", [paid], true), false);
        assert.equal(canRefundOrder("COMPLETED", [reversed], true), false);
        assert.equal(canRefundOrder("COMPLETED", [{}], true), false);
        assert.equal(canRefundOrder("COMPLETED", undefined, true), false);
    });

    it("words each refusal for a cashier", () => {
        assert.match(
            refundMessage(409, "refund_in_progress"),
            /already running/,
        );
        assert.match(refundMessage(502, "reverse_failed"), /still paid/);
        assert.match(refundMessage(502, undefined), /still paid/);
        assert.match(refundMessage(409, "order_not_refundable"), /no longer/);
        assert.match(refundMessage(409, "tender_unavailable"), /not available/);
        assert.match(refundMessage(409, "payment_in_progress"), /in progress/);
        assert.match(refundMessage(500, "other"), /could not be completed/);
    });
});
