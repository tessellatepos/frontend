import { apiFetch } from "@/utils/apiFetch.ts";
import type { IConfigDevice, Location } from "@tessellatepos/sdk";

/** A failed devices call: the HTTP status plus a message fit for the screen. */
export class DevicesApiError extends Error {
    readonly status: number;

    constructor(message: string, status: number) {
        super(message);
        this.status = status;
    }
}

async function request<T>(
    path: string,
    init?: RequestInit,
    messages: Record<number, string> = {},
): Promise<T> {
    const response = await apiFetch(path, init);
    if (response.ok) return (await response.json()) as T;
    const body = (await response.json().catch(() => ({}))) as {
        message?: string;
    };
    throw new DevicesApiError(
        messages[response.status] ??
            body.message ??
            `The server answered ${response.status}.`,
        response.status,
    );
}

const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
});

/** Every device, pending ones included. Dates arrive as ISO strings. */
export const listDevices = () =>
    request<IConfigDevice[]>("/api/v1/config/devices");

/** The locations a device can be pinned to. */
export const listLocations = () => request<Location[]>("/api/v1/locations");

export interface Approval {
    /** What the admin calls the device; stored as its hardware id. */
    name: string;
    customerFacing: boolean;
    /** Empty means the deployment default. */
    locationId: string;
}

/**
 * Approves the device showing `code`, then pins its location when one was
 * chosen. The device's own token starts working at the first step.
 */
export async function approveDevice(
    code: string,
    approval: Approval,
): Promise<IConfigDevice> {
    const approved = await request<IConfigDevice>(
        `/api/v1/config/devices/pair-device/${encodeURIComponent(code)}`,
        json("PUT", {
            deviceHardwareId: approval.name,
            customerFacing: approval.customerFacing,
        }),
        {
            400: "That code isn't waiting for approval. Check it against the screen, or get a new code.",
            403: "Only an owner or manager can approve devices.",
        },
    );
    if (approval.locationId) {
        await updateDevice(approved.id, {
            squareLocation: approval.locationId,
        });
    }
    return approved;
}

export type DevicePatch = Partial<
    Pick<IConfigDevice, "squareLocation" | "customerFacing">
>;

/** Changes a device's pinned location or whether it faces customers. */
export const updateDevice = (id: string, patch: DevicePatch) =>
    request<DevicePatch>(
        `/api/v1/config/devices/${encodeURIComponent(id)}`,
        json("POST", patch),
        { 403: "Only an owner or manager can change devices." },
    );

/** Stops the device's token working; the device stays listed. */
export const revokeAccess = (id: string) =>
    request<{ message: string }>(
        `/api/v1/auth/device-token/${encodeURIComponent(id)}`,
        { method: "DELETE" },
    );

/** Deletes the device record, which also ends its access. */
export const removeDevice = (id: string) =>
    request<{ message: string }>(
        `/api/v1/config/devices/${encodeURIComponent(id)}`,
        { method: "DELETE" },
    );

/** Whether a settings PIN is set. The PIN itself is never returned. */
export async function getAdminPinStatus(): Promise<boolean> {
    const response = await apiFetch("/api/v1/config/settings/admin-pin");
    if (!response.ok) throw new Error(`PIN status returned ${response.status}`);
    return ((await response.json()) as { configured: boolean }).configured;
}

export async function setAdminPin(pin: string): Promise<void> {
    const response = await apiFetch("/api/v1/config/settings/admin-pin", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin }),
    });
    if (!response.ok)
        throw new Error(`Saving the PIN returned ${response.status}`);
}

export async function clearAdminPin(): Promise<void> {
    const response = await apiFetch("/api/v1/config/settings/admin-pin", {
        method: "DELETE",
    });
    if (!response.ok)
        throw new Error(`Removing the PIN returned ${response.status}`);
}
