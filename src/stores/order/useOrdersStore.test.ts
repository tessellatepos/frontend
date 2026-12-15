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
        const d = { id: "d1", name: "10% off" } as Discount;
        const o = { id: "ord-1", state: "COMPLETED" } as Order;
        useOrdersStore.getState().setDiscounts([d]);
        assert.deepEqual(useOrdersStore.getState().discounts, [d]);
        useOrdersStore.getState().setCompletedOrder(o, "CASH", 250n);
        assert.equal(useOrdersStore.getState().completedOrder?.id, "ord-1");
        assert.equal(useOrdersStore.getState().paymentMethod, "CASH");
        assert.equal(useOrdersStore.getState().changeDueCents, 250n);
        assert.equal(loadReceiptSnapshot()?.completedOrder.id, "ord-1");

        useOrdersStore
            .getState()
            .setCompletedOrder(o, "TENDER", null, "House tab");
        assert.equal(useOrdersStore.getState().paymentMethod, "TENDER");
        assert.equal(useOrdersStore.getState().tenderLabel, "House tab");
        assert.equal(loadReceiptSnapshot()?.tenderLabel, "House tab");

        useOrdersStore.getState().clearCompletedOrder();
        assert.equal(useOrdersStore.getState().completedOrder, null);
        assert.equal(useOrdersStore.getState().paymentMethod, null);
        assert.equal(useOrdersStore.getState().tenderLabel, null);
        assert.equal(loadReceiptSnapshot(), null);
    });
});
