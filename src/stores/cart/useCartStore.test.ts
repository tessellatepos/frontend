import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import type { CartItem, Money } from "@tessellatepos/sdk";
import { useCartStore } from "./useCartStore.ts";

const cad = (amount: bigint): Money => ({ amount, currency: "CAD" });
const coffee = (amount: bigint): CartItem => ({
    id: "coffee",
    name: "Coffee",
    pricingType: "VARIABLE",
    priceMoney: cad(amount),
});

/** What a state holds, as plain values to compare later. */
const lines = (cart: { getItems(): CartItem[] }) =>
    cart
        .getItems()
        .map((i) => `${i.id}@${i.priceMoney?.amount}x${i.quantity}`)
        .join(",");

afterEach(() => useCartStore.getState().clearCart());

describe("useCartStore publishes a new cart for every action", () => {
    const actions: [string, () => void][] = [
        [
            "addQuantity",
            () => useCartStore.getState().addQuantity(coffee(500n)),
        ],
        [
            "addQuantity at another price",
            () => useCartStore.getState().addQuantity(coffee(700n)),
        ],
        [
            "removeQuantity",
            () => useCartStore.getState().removeQuantity(coffee(500n)),
        ],
        ["removeItem", () => useCartStore.getState().removeItem(coffee(500n))],
        [
            "setItemPrice",
            () => useCartStore.getState().setItemPrice(coffee(500n), cad(900n)),
        ],
        ["clearCart", () => useCartStore.getState().clearCart()],
    ];

    for (const [name, act] of actions) {
        it(`${name} leaves the previously published cart as it was`, () => {
            const store = useCartStore.getState();
            store.addQuantity(coffee(500n));
            store.addQuantity(coffee(500n));
            store.addQuantity(coffee(700n));

            const before = useCartStore.getState().cart;
            const beforeLines = lines(before);
            const beforeTotal = before.getTotal();

            act();

            const after = useCartStore.getState().cart;
            assert.notEqual(after, before, "a new cart object is published");
            assert.equal(lines(before), beforeLines);
            assert.equal(before.getTotal(), beforeTotal);
            assert.equal(beforeTotal, 1700n);
        });
    }

    it("a state held across several actions keeps showing its own lines", () => {
        const store = useCartStore.getState();
        store.addQuantity(coffee(500n));
        const saved = useCartStore.getState().cart;
        store.addQuantity(coffee(500n));
        store.addQuantity(coffee(700n));
        store.setItemPrice(coffee(700n), cad(100n));
        assert.equal(lines(saved), "coffee@500x1");
        assert.equal(saved.getTotal(), 500n);
        assert.equal(
            lines(useCartStore.getState().cart),
            "coffee@500x2,coffee@100x1",
        );
    });

    it("one item at 5.00 and 7.00 is two lines worth 12.00", () => {
        const store = useCartStore.getState();
        store.addQuantity(coffee(500n));
        store.addQuantity(coffee(700n));
        assert.equal(
            lines(useCartStore.getState().cart),
            "coffee@500x1,coffee@700x1",
        );
        assert.equal(useCartStore.getState().cart.getTotal(), 1200n);
        store.addQuantity(coffee(500n));
        assert.equal(
            lines(useCartStore.getState().cart),
            "coffee@500x2,coffee@700x1",
        );
    });

    it("clearCart also drops the customer", () => {
        useCartStore.getState().setCustomer({ id: "c1" } as never);
        useCartStore.getState().clearCart();
        assert.equal(useCartStore.getState().customer, null);
    });
});
