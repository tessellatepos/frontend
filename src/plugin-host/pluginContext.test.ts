import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Cart, type Customer } from "@tessellatepos/sdk";
import { buildPluginContext } from "./pluginContext.ts";

const noop = () => {};
const base = {
    cart: new Cart(),
    addQuantity: noop,
    removeQuantity: noop,
    removeItem: noop,
    clearCart: noop,
    discounts: [],
    completedOrder: null,
    locationId: "L1",
    deviceId: "D1",
    navigate: noop,
    api: { call: async () => undefined as never },
};
const customer = { id: "c1", given_name: "Ada" } as Customer;

describe("buildPluginContext", () => {
    it("supplies the attached customer", () => {
        assert.equal(
            buildPluginContext({ ...base, customer }).customer,
            customer,
        );
    });

    it("has a null customer when none is attached", () => {
        assert.equal(
            buildPluginContext({ ...base, customer: null }).customer,
            null,
        );
    });

    it("sets orderId for checkout surfaces and null elsewhere", () => {
        assert.equal(
            buildPluginContext({ ...base, customer: null, orderId: "o1" })
                .orderId,
            "o1",
        );
        assert.equal(
            buildPluginContext({ ...base, customer: null }).orderId,
            null,
        );
    });
});
