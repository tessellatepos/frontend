import { type ReactNode, useMemo } from "react";
import type { PluginContext } from "@tessellatepos/plugin-sdk";
import { useCartStore } from "@/stores/cart/useCartStore.ts";
import { useOrdersStore } from "@/stores/order/useOrdersStore.ts";
import { useSettingsStore } from "@/stores/settings/useSettingsStore.ts";
import { getDeviceToken } from "@/utils/apiFetch.ts";
import { useNavigate } from "react-router";
import { createHostPluginApiClient } from "./pluginApiClient.ts";
import { buildPluginContext } from "./pluginContext.ts";

interface Props {
    pluginName: string;
    /** The order being paid, for checkout surfaces. */
    orderId?: string | null;
    children: (context: PluginContext) => ReactNode;
}

/**
 * Builds a PluginContext from the host's Zustand stores and React Router,
 * scoped to a single plugin. The context is recreated when store state
 * changes so plugins always see current values.
 */
export function PluginContextProvider({
    pluginName,
    orderId,
    children,
}: Props) {
    const {
        cart,
        customer,
        addQuantity,
        removeQuantity,
        removeItem,
        clearCart,
    } = useCartStore();
    const { discounts, completedOrder } = useOrdersStore();
    const { locationId, deviceId, backendUrl } = useSettingsStore();
    const navigate = useNavigate();

    const api = useMemo(
        () =>
            createHostPluginApiClient(
                backendUrl || window.location.origin,
                pluginName,
                { getAuthToken: getDeviceToken },
            ),
        [backendUrl, pluginName],
    );

    const context = useMemo<PluginContext>(
        () =>
            buildPluginContext({
                cart,
                addQuantity,
                removeQuantity,
                removeItem,
                clearCart,
                discounts,
                completedOrder,
                locationId,
                deviceId,
                navigate: (path: string) => void navigate(path),
                api,
                customer,
                orderId,
            }),
        [
            cart,
            addQuantity,
            removeQuantity,
            removeItem,
            clearCart,
            discounts,
            completedOrder,
            locationId,
            deviceId,
            navigate,
            api,
            customer,
            orderId,
        ],
    );

    return <>{children(context)}</>;
}
