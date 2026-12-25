import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { orderLineKey } from "./lineKey.ts";

describe("orderLineKey", () => {
    const at = (amount: bigint) => ({
        itemId: "v1",
        priceMoney: { amount, currency: "CAD" as const },
    });

    it("tells one item at two prices apart, and a repeated line by position", () => {
        const keys = [at(500n), at(700n), at(500n)].map(orderLineKey);
        assert.equal(new Set(keys).size, 3);
    });

    it("does not throw for an ad-hoc line with no catalog id", () => {
        assert.equal(orderLineKey({ name: "Custom" }, 2), "Custom#2");
        assert.equal(orderLineKey({}, 0), "line#0");
    });
});
