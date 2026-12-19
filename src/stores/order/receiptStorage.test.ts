import { describe, it } from "node:test";
import assert from "node:assert/strict";
import type { Order } from "@tessellatepos/sdk";
import {
    RECEIPT_STORAGE_KEY,
    clearReceiptSnapshot,
    loadReceiptSnapshot,
    paymentMethodLabel,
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

    it("strips customerId and card/tender metadata before persisting to sessionStorage", () => {
        const storage = makeMemoryStorage();
        const order: Order = {
            id: "order-456",
            referenceId: "ref-456",
            locationId: "loc-1",
            customerId: "cust-pii-123",
            source: { name: "Tessellate POS - From Device:dev-1" },
            deviceId: "dev-1",
            discounts: [],
            totalMoney: { amount: 1200n, currency: "CAD" },
            tenders: [
                {
                    id: "tender-1",
                    locationId: "loc-1",
                    transactionId: "tx-1",
                    type: "CARD",
                    customerId: "cust-pii-123",
                    paymentId: "sq-pay-999",
                    cardDetails: {
                        status: "CAPTURED",
                        entryMethod: "CONTACTLESS",
                        card: {
                            cardBrand: "VISA",
                            last4: "4242",
                            expMonth: 12,
                            expYear: 2029,
                        },
                    },
                },
            ],
        };

        saveReceiptSnapshot(
            {
                completedOrder: order,
                paymentMethod: "MOBILE_READER",
                changeDueCents: null,
            },
            storage,
        );

        const raw = storage.getItem(RECEIPT_STORAGE_KEY) ?? "";
        assert.ok(!raw.includes("cust-pii-123"));
        assert.ok(!raw.includes("4242"));
        assert.ok(!raw.includes("sq-pay-999"));
        assert.ok(!raw.includes("cardDetails"));

        const loaded = loadReceiptSnapshot(storage);
        assert.ok(loaded);
        assert.equal(loaded.completedOrder.id, "order-456");
        assert.equal(loaded.completedOrder.customerId, undefined);
        assert.equal(loaded.completedOrder.tenders, undefined);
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

describe("plugin tender receipts", () => {
    const order: Order = { id: "o1", locationId: "loc-1", discounts: [] };

    it("round-trips the tender label with the TENDER method", () => {
        const storage = makeMemoryStorage();
        saveReceiptSnapshot(
            {
                completedOrder: order,
                paymentMethod: "TENDER",
                changeDueCents: null,
                tenderLabel: "House account",
            },
            storage,
        );
        const loaded = loadReceiptSnapshot(storage);
        assert.equal(loaded?.paymentMethod, "TENDER");
        assert.equal(loaded?.tenderLabel, "House account");
    });

    it("has no tender label for built-in methods", () => {
        const storage = makeMemoryStorage();
        saveReceiptSnapshot(
            {
                completedOrder: order,
                paymentMethod: "CASH",
                changeDueCents: 0n,
            },
            storage,
        );
        assert.equal(loadReceiptSnapshot(storage)?.tenderLabel, null);
    });

    it("labels a tender receipt with the tender's label", () => {
        assert.equal(
            paymentMethodLabel("TENDER", "House account"),
            "House account",
        );
        assert.equal(paymentMethodLabel("TENDER", null), "Plugin tender");
        assert.equal(paymentMethodLabel("CASH", null), "Cash");
        assert.equal(paymentMethodLabel(null, null), "Unknown");
    });
});
