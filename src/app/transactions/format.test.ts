import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    dateInputToIsoRange,
    extractTipMoney,
    formatDeviceLabel,
    formatOrderState,
    formatTender,
    formatTenderSummary,
    parseDeviceIdFromSource,
    shortOrderRef,
} from "./format.ts";

describe("formatTender / formatTenderSummary", () => {
    it("formats cash and card tenders with brand and last4", () => {
        assert.equal(formatTender({ type: "CASH" }), "Cash");
        assert.equal(
            formatTender({
                type: "CARD",
                cardDetails: {
                    card: { cardBrand: "VISA", last4: "4242" },
                },
            }),
            "Visa •••• 4242",
        );
        assert.equal(
            formatTender({
                type: "THIRD_PARTY_CARD",
                cardDetails: {
                    card: { cardBrand: "AMERICAN_EXPRESS", last4: "0005" },
                },
            }),
            "Amex •••• 0005",
        );
        assert.equal(
            formatTender({ type: "THIRD_PARTY_CARD" }),
            "External card",
        );
        assert.equal(formatTender({ type: "GIFT_CARD" }), "Gift card");
    });

    it("joins multiple tenders and shows em-dash when empty", () => {
        assert.equal(formatTenderSummary(undefined), "—");
        assert.equal(formatTenderSummary([]), "—");
        assert.equal(
            formatTenderSummary([
                { type: "CASH" },
                {
                    type: "CARD",
                    cardDetails: {
                        card: { cardBrand: "MASTERCARD", last4: "1234" },
                    },
                },
            ]),
            "Cash, Mastercard •••• 1234",
        );
    });
});

describe("formatOrderState", () => {
    it("maps known states and falls back safely", () => {
        assert.equal(formatOrderState("COMPLETED"), "Completed");
        assert.equal(formatOrderState("OPEN"), "Open");
        assert.equal(formatOrderState("CANCELED"), "Canceled");
        assert.equal(formatOrderState("DRAFT"), "Draft");
        assert.equal(formatOrderState(undefined), "—");
    });
});

describe("formatDeviceLabel / parseDeviceIdFromSource", () => {
    it("prefers deviceId, falls back to source name, and maps known labels", () => {
        assert.equal(
            parseDeviceIdFromSource("Tessellate POS - From Device:dev-42"),
            "dev-42",
        );
        assert.equal(
            parseDeviceIdFromSource("Tessellate POS - From Device:"),
            null,
        );
        assert.equal(
            formatDeviceLabel(
                { deviceId: "dev-1" },
                { "dev-1": "Front Counter" },
            ),
            "Front Counter",
        );
        assert.equal(
            formatDeviceLabel({
                source: { name: "Tessellate POS - From Device:dev-9" },
            }),
            "dev-9",
        );
        assert.equal(formatDeviceLabel({}), "—");
    });
});

describe("extractTipMoney", () => {
    it("uses totalTipMoney or sums tender tips, returning null when zero", () => {
        assert.deepEqual(
            extractTipMoney({
                totalTipMoney: { amount: "200", currency: "CAD" },
            }),
            { amount: "200", currency: "CAD" },
        );
        assert.deepEqual(
            extractTipMoney({
                tenders: [
                    { tipMoney: { amount: "100", currency: "USD" } },
                    { tipMoney: { amount: "150", currency: "USD" } },
                ],
            }),
            { amount: "250", currency: "USD" },
        );
        assert.equal(
            extractTipMoney({
                totalTipMoney: { amount: "0", currency: "CAD" },
                tenders: [],
            }),
            null,
        );
    });
});

describe("shortOrderRef", () => {
    it("shortens long references and leaves short ones intact", () => {
        assert.equal(shortOrderRef("abc"), "abc");
        assert.equal(shortOrderRef("0123456789abcdef"), "01234567…");
    });
});

describe("dateInputToIsoRange", () => {
    it("converts valid YYYY-MM-DD dates and rejects invalid ones", () => {
        const start = dateInputToIsoRange("2026-12-04", "start");
        const end = dateInputToIsoRange("2026-12-04", "end");
        assert.ok(start);
        assert.ok(end);
        assert.ok(new Date(start).getTime() < new Date(end).getTime());
        assert.equal(dateInputToIsoRange("", "start"), undefined);
        assert.equal(dateInputToIsoRange("2026-02-31", "start"), undefined);
    });
});
