import type {
    Cart,
    CartItem,
    Customer,
    Discount,
    Order,
} from "@tessellatepos/sdk";
import type { PluginApiClient, PluginContext } from "@tessellatepos/plugin-sdk";

export interface PluginContextInputs {
    /** The cart as of this render. */
    cart: Cart;
    /**
     * Returns the current cart. The cart is replaced on every change, so a
     * plugin that keeps its context across an await must read through this
     * each time, not through the `cart` it was handed. Defaults to `cart`.
     */
    getCart?: () => Cart;
    addQuantity: (item: CartItem) => void;
    removeQuantity: (item: CartItem) => void;
    removeItem: (item: CartItem) => void;
    clearCart: () => void;
    discounts: Discount[];
    completedOrder: Order | null;
    locationId: string;
    deviceId: string;
    navigate: (path: string) => void;
    api: PluginApiClient;
    /** The customer attached to the cart, if any. */
    customer: Customer | null;
    /** The order being paid; only checkout surfaces have one. */
    orderId?: string | null;
}

/** Assembles the PluginContext a plugin component receives. */
export function buildPluginContext(inputs: PluginContextInputs): PluginContext {
    const current = () => inputs.getCart?.() ?? inputs.cart;
    return {
        cart: {
            getItems: () => current().getItems(),
            getTotal: () => current().getTotal(),
            addQuantity: inputs.addQuantity,
            removeQuantity: inputs.removeQuantity,
            removeItem: inputs.removeItem,
            clearCart: inputs.clearCart,
        },
        order: {
            discounts: inputs.discounts,
            completedOrder: inputs.completedOrder,
        },
        settings: {
            locationId: inputs.locationId,
            deviceId: inputs.deviceId,
        },
        navigate: inputs.navigate,
        api: inputs.api,
        customer: inputs.customer,
        orderId: inputs.orderId ?? null,
    };
}
