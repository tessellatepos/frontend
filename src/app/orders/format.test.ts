import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    customerLabel,
    deliveryNeed,
    isTransactionOrder,
    shortReference,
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
