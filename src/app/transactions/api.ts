import type { OrderState, TenderType } from "@tessellatepos/sdk";
import { apiFetch } from "@/utils/apiFetch.ts";
import { dateInputToIsoRange, type WireTenderLike } from "./format.ts";

export interface WireMoney {
    amount: string;
    currency: string;
}

export interface PhysicalOrder {
    id?: string;
    locationId: string;
    referenceId?: string | null;
    deviceId?: string | null;
    source?: { name?: string | null };
    state?: OrderState;
    createdAt?: string;
    totalMoney?: WireMoney;
    totalTipMoney?: WireMoney;
    tenders?: WireTenderLike[];
}

export interface PhysicalTransactionFilters {
    locationId: string;
    deviceId: string;
    tenderType: TenderType | "";
    state: OrderState | "";
    from: string;
    to: string;
}

export interface LocationOption {
    id: string;
    name: string;
}

export interface DeviceOption {
    id: string;
    label: string;
}

/** Identifier used in `/orders/:orderId` links. */
export const physicalOrderKey = (order: PhysicalOrder): string =>
    (order.referenceId ?? order.id) as string;

export async function listPhysicalOrders(
    filters: PhysicalTransactionFilters,
    cursor?: string,
): Promise<{ orders: PhysicalOrder[]; next_cursor: string | null }> {
    const query = new URLSearchParams({ limit: "25" });
    if (filters.locationId) query.set("location_id", filters.locationId);
    if (filters.deviceId) query.set("device_id", filters.deviceId);
    if (filters.tenderType) query.set("tender_type", filters.tenderType);
    if (filters.state) query.set("state", filters.state);
    const fromIso = dateInputToIsoRange(filters.from, "start");
    if (fromIso) query.set("from", fromIso);
    const toIso = dateInputToIsoRange(filters.to, "end");
    if (toIso) query.set("to", toIso);
    if (cursor) query.set("cursor", cursor);

    const res = await apiFetch(`/api/v1/orders/physical?${query}`);
    if (!res.ok) {
        let message = `Request failed (${res.status})`;
        try {
            const body = (await res.json()) as { message?: string };
            if (body?.message) message = body.message;
        } catch {
            // keep status fallback
        }
        throw new Error(message);
    }
    return (await res.json()) as {
        orders: PhysicalOrder[];
        next_cursor: string | null;
    };
}

export async function listLocations(): Promise<LocationOption[]> {
    const res = await apiFetch("/api/v1/locations");
    if (!res.ok) throw new Error(String(res.status));
    return (await res.json()) as LocationOption[];
}

/**
 * Loads configured till devices for labeling and filtering. Returns an empty
 * list if the caller lacks `devices:read` (e.g. cashier or viewer).
 */
export async function listDevices(): Promise<DeviceOption[]> {
    try {
        const res = await apiFetch("/api/v1/config/devices");
        if (!res.ok) return [];
        const rows = (await res.json()) as {
            id: string;
            deviceHardwareId?: string | null;
            deviceType?: string | null;
        }[];
        return rows.map((d) => ({
            id: d.id,
            label: d.deviceHardwareId
                ? `${d.deviceHardwareId} (${d.id})`
                : d.id,
        }));
    } catch {
        return [];
    }
}
