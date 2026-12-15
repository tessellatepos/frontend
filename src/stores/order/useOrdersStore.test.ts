import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Discount, Order } from "@tessellatepos/sdk";
import { useOrdersStore } from "./useOrdersStore.ts";
import { loadReceiptSnapshot } from "./receiptStorage.ts";

afterEach(() => {
    useOrdersStore.getState().clearCompletedOrder();
    useOrdersStore.getState().setDiscounts([]);
});

describe("useOrdersStore", () => {
    it("stores discounts, persists completed orders, and clears both state and storage", () => {
        const discount = { id: "d1", name: "10% off" } as Discount;
        const order = { id: "ord-1", state: "COMPLETED" } as Order;

        useOrdersStore.getState().setDiscounts([discount]);
        assert.deepEqual(useOrdersStore.getState().discounts, [discount]);

        useOrdersStore.getState().setCompletedOrder(order, "CASH", 250n);
        assert.equal(useOrdersStore.getState().completedOrder?.id, "ord-1");
        assert.equal(useOrdersStore.getState().paymentMethod, "CASH");
        assert.equal(useOrdersStore.getState().changeDueCents, 250n);
        assert.equal(loadReceiptSnapshot()?.completedOrder.id, "ord-1");

        useOrdersStore.getState().clearCompletedOrder();
        assert.equal(useOrdersStore.getState().completedOrder, null);
        assert.equal(useOrdersStore.getState().paymentMethod, null);
        assert.equal(loadReceiptSnapshot(), null);
    });
});
