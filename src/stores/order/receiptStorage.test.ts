import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Order } from "@tessellatepos/sdk";
import {
    RECEIPT_STORAGE_KEY,
    clearReceiptSnapshot,
    loadReceiptSnapshot,
    resolveReceiptStorefrontPath,
    saveReceiptSnapshot,
} from "./receiptStorage.ts";

function makeMemoryStorage(): Storage {
    const map = new Map<string, string>();
    return {
        get length() {
            return map.size;
        },
        clear() {
            map.clear();
        },
        getItem(key: string) {
            return map.get(key) ?? null;
        },
        key(index: number) {
            return Array.from(map.keys())[index] ?? null;
        },
        removeItem(key: string) {
            map.delete(key);
        },
        setItem(key: string, value: string) {
            map.set(key, value);
        },
    };
}

describe("receiptStorage", () => {
    it("round-trips a completed order, payment method, and bigint changeDueCents", () => {
        const storage = makeMemoryStorage();
        const order: Order = {
            id: "order-123",
            locationId: "loc-1",
            discounts: [],
            totalMoney: { amount: 500n, currency: "CAD" },
            lineItems: [
                {
                    itemId: "item-1",
                    name: "Coke",
                    quantity: 1n,
                    priceMoney: { amount: 200n, currency: "CAD" },
                },
            ],
        };

        saveReceiptSnapshot(
            {
                completedOrder: order,
                paymentMethod: "CASH",
                changeDueCents: 500n,
            },
            storage,
        );

        const loaded = loadReceiptSnapshot(storage);
        assert.ok(loaded);
        assert.equal(loaded.completedOrder.id, "order-123");
        assert.equal(loaded.paymentMethod, "CASH");
        assert.equal(loaded.changeDueCents, 500n);
        assert.equal(loaded.completedOrder.lineItems?.[0]?.name, "Coke");
    });

    it("returns null when empty, cleared, or corrupt", () => {
        const storage = makeMemoryStorage();
        assert.equal(loadReceiptSnapshot(storage), null);

        storage.setItem(RECEIPT_STORAGE_KEY, "{not-valid-json");
        assert.equal(loadReceiptSnapshot(storage), null);

        storage.setItem(RECEIPT_STORAGE_KEY, JSON.stringify({ foo: "bar" }));
        assert.equal(loadReceiptSnapshot(storage), null);

        saveReceiptSnapshot(
            {
                completedOrder: {
                    id: "o-1",
                    locationId: "loc-1",
                    discounts: [],
                },
                paymentMethod: "TERMINAL",
                changeDueCents: null,
            },
            storage,
        );
        assert.ok(loadReceiptSnapshot(storage));
        clearReceiptSnapshot(storage);
        assert.equal(loadReceiptSnapshot(storage), null);
    });

    it("resolves storefront path from memory, localStorage fallback, or root", () => {
        assert.equal(
            resolveReceiptStorefrontPath("dev-live", "dev-stored"),
            "/storefront/dev-live",
        );
        assert.equal(
            resolveReceiptStorefrontPath("", "dev-stored"),
            "/storefront/dev-stored",
        );
        assert.equal(resolveReceiptStorefrontPath("", null), "/");
        assert.equal(resolveReceiptStorefrontPath(undefined, ""), "/");
    });
});
