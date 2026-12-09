"use client";
import { apiFetch, setStoredDeviceId } from "@/utils/apiFetch.ts";
import { useEffect, useRef, useState } from "react";
import type { CartItem, Item } from "@tessellatepos/sdk";
import type { IConfigDevice, Location } from "@tessellatepos/sdk";
import { PluginUIMountPoint } from "@tessellatepos/plugin-sdk";
// import { configDotenv } from "dotenv";
import { Logger } from "tslog";
import ItemCard from "@/components/ItemCard.tsx";
import Cart from "@/components/Cart.tsx";
import { Spinner } from "@/components/ui/spinner.tsx";
import { useParams } from "react-router";
import { useSettingsStore } from "@/stores/settings/useSettingsStore.ts";
import { useOrdersStore } from "@/stores/order/useOrdersStore.ts";
import { PluginHost } from "@/plugin-host/PluginHost.tsx";
import { useWebSocketStore } from "@/stores/websocket/useWebSocketStore.ts";
import {
    LatestRequestTracker,
    shouldShowCatalogSpinner,
} from "./catalogLoader.ts";

const logger = new Logger();

// configDotenv();

export default function Storefront() {
    const [loading, setLoading] = useState<boolean>(true);
    const [error, setError] = useState<string | null>(null);
    const [items, setItems] = useState<Item[]>([]);
    const { deviceId } = useParams();
    const { setLocationId, setDeviceId, setDeviceType } = useSettingsStore();
    const clearCompletedOrder = useOrdersStore((s) => s.clearCompletedOrder);
    // The backend announces catalog edits; refetch so the till never sells
    // from a stale price list.
    const catalogVersion = useWebSocketStore((s) => s.catalogVersion);
    const loadedDeviceIdRef = useRef<string | undefined>(undefined);
    const requestTracker = useRef(new LatestRequestTracker());

    // Returning to the storefront starts a fresh customer session: drop any
    // previous receipt snapshot even if the cashier didn't click "New Order".
    useEffect(() => {
        clearCompletedOrder();
    }, [clearCompletedOrder]);

    useEffect(() => {
        const tracker = requestTracker.current;
        const token = tracker.next();
        const showSpinner = shouldShowCatalogSpinner(
            loadedDeviceIdRef.current,
            deviceId,
        );

        async function fetchDeviceConfig(): Promise<string | null> {
            if (!deviceId) {
                throw new Error("Device ID is missing");
            }

            setDeviceId(deviceId);
            setStoredDeviceId(deviceId);

            const response = await apiFetch(
                `/api/v1/config/devices/${deviceId}`,
            );
            if (!tracker.isCurrent(token)) return null;

            if (!response.ok) {
                throw new Error(
                    "Failed to fetch device configurations from backend",
                );
            }

            const deviceConfig: IConfigDevice = await response.json();
            if (!tracker.isCurrent(token)) return null;

            if (!deviceConfig) {
                throw new Error(
                    "No device configurations found in backend response",
                );
            }

            // A LOCAL till has no hardware, so the payment panel offers cash
            // only for it.
            setDeviceType(deviceConfig.deviceType ?? "");

            // Devices may not pin a location. Fall back to the location of
            // the deployment's Square connection, if it has one, then to the
            // only location when there's just one.
            let location = deviceConfig.squareLocation;
            if (!location) {
                const statusResponse = await apiFetch(
                    `/api/v1/square/oauth/status`,
                );
                if (!tracker.isCurrent(token)) return null;
                if (statusResponse.ok) {
                    location =
                        (
                            (await statusResponse.json()) as {
                                locationId: string | null;
                            }
                        ).locationId ?? null;
                    if (!tracker.isCurrent(token)) return null;
                }
            }

            if (!location) {
                const locationsResponse = await apiFetch(`/api/v1/locations`);
                if (!tracker.isCurrent(token)) return null;
                if (locationsResponse.ok) {
                    const locations =
                        (await locationsResponse.json()) as Location[];
                    if (!tracker.isCurrent(token)) return null;
                    if (locations.length === 1) location = locations[0].id;
                }
            }

            if (!location) {
                throw new Error(
                    "This device has no location. Choose one under Settings → Devices.",
                );
            }

            logger.debug("Fetched device config with location:", location);
            setLocationId(location);
            return location;
        }

        async function fetchItemsResponse() {
            const locationId = await fetchDeviceConfig();
            if (!locationId || !tracker.isCurrent(token)) return;
            const response = await apiFetch(
                `/api/v1/items/by-location/${locationId}`,
            );
            if (!tracker.isCurrent(token)) return;
            if (!response.ok) {
                throw new Error("Failed to fetch items from backend");
            }

            const items: Item[] = await response.json();
            if (!tracker.isCurrent(token)) return;

            logger.debug("Fetched items:", items);

            if (items) {
                loadedDeviceIdRef.current = deviceId;
                setItems(items);
                setError(null);
                setLoading(false);
            } else {
                throw new Error("No items found in backend response");
            }
        }

        void (async () => {
            if (showSpinner) setLoading(true);
            try {
                await fetchItemsResponse();
            } catch (err) {
                if (!tracker.isCurrent(token)) return;
                logger.error("Storefront fetch error:", err);
                setError(
                    err instanceof Error ? err.message : "Failed to load data",
                );
                setLoading(false);
            }
        })();

        return () => {
            tracker.cancelAll();
        };
    }, [deviceId, setDeviceId, setDeviceType, setLocationId, catalogVersion]);

    return (
        <section className="w-full min-h-screen dark:bg-gray-900">
            <div className="grid grid-cols-[5fr_2fr] h-screen w-full">
                <main className="overflow-auto overscroll-auto no-scrollbar">
                    {error ? (
                        <div className="flex items-center justify-center h-full text-red-500">
                            <p>{error}</p>
                        </div>
                    ) : loading ? (
                        <div className="flex items-center justify-center h-full">
                            <Spinner />
                        </div>
                    ) : (
                        <div className="m-4 grid grid-cols-3 gap-4 auto-rows-max">
                            {items.map((item) => {
                                // if the parent has exactly one variation, build a CartItem and pass parent info
                                if ((item.variations?.length ?? 0) === 1) {
                                    const v = item.variations![0];
                                    const cartItem: CartItem = {
                                        ...v,
                                        itemId: v.itemId,
                                        imageURL: item.image ?? "",
                                        parent: {
                                            id: item.id,
                                            name: item.name,
                                        },
                                    };

                                    return (
                                        <div key={item.id}>
                                            <ItemCard item={cartItem} />
                                        </div>
                                    );
                                }

                                return (
                                    <div key={item.id}>
                                        <ItemCard parentItem={item} />
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </main>
                <aside className="overflow-auto overscroll-auto no-scrollbar flex flex-col h-full">
                    <Cart />
                    <PluginHost mount={PluginUIMountPoint.CART_SIDEBAR} />
                </aside>
            </div>
        </section>
    );
}
