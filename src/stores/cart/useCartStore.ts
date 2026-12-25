import { create } from "zustand";
import {
    Cart,
    type CartItem,
    type Customer,
    type Money,
} from "@tessellatepos/sdk";

interface CartState {
    cart: Cart;
    /** The customer attached to this sale, if any. Cleared with the cart. */
    customer: Customer | null;
    setCustomer: (customer: Customer | null) => void;
    addQuantity: (item: CartItem) => void;
    removeQuantity: (item: CartItem) => void;
    removeItem: (item: CartItem) => void;
    setItemPrice: (item: CartItem, priceMoney: Money) => void;
    clearCart: () => void;
}

/**
 * Publishes a changed copy of the cart. A cart that has been published is never
 * changed afterwards, so a state saved earlier, or compared by reference,
 * still shows what the cart held then.
 */
function change(edit: (cart: Cart) => void) {
    return (state: CartState) => {
        const next = state.cart.clone();
        edit(next);
        return { cart: next };
    };
}

export const useCartStore = create<CartState>((set) => ({
    cart: new Cart(),
    customer: null,
    setCustomer: (customer) => set({ customer }),
    addQuantity: (item) => set(change((cart) => cart.addQuantity(item))),
    removeQuantity: (item) => set(change((cart) => cart.removeQuantity(item))),
    removeItem: (item) => set(change((cart) => cart.removeItem(item))),
    setItemPrice: (item, priceMoney) =>
        set(change((cart) => cart.setItemPrice(item, priceMoney))),
    clearCart: () => set({ cart: new Cart(), customer: null }),
}));
