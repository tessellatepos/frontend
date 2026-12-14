import type {
    Cart,
    CartItem,
    Customer,
    Discount,
    Order,
} from "@tessellatepos/sdk";
import type { PluginApiClient, PluginContext } from "@tessellatepos/plugin-sdk";

export interface PluginContextInputs {
    cart: Cart;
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
    const { cart } = inputs;
    return {
        cart: {
            getItems: () => cart.getItems(),
            getTotal: () => cart.getTotal(),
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
