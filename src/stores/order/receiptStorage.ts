import { bigintReplacer, type Order } from "@tessellatepos/sdk";

export type PaymentMethod = "CASH" | "TERMINAL" | "MOBILE_READER";

export interface ReceiptSnapshot {
    completedOrder: Order;
    paymentMethod: PaymentMethod | null;
    changeDueCents: bigint | null;
}

export const RECEIPT_STORAGE_KEY = "tessellate.completedReceipt";

const VALID_PAYMENT_METHODS = new Set<string>([
    "CASH",
    "TERMINAL",
    "MOBILE_READER",
]);

function defaultSessionStorage(): Storage | null {
    try {
        return typeof sessionStorage !== "undefined" ? sessionStorage : null;
    } catch {
        return null;
    }
}

function parseChangeDueCents(value: unknown): bigint | null {
    if (value === null || value === undefined) return null;
    if (typeof value === "bigint") return value;
    if (typeof value === "number" && Number.isInteger(value)) {
        return BigInt(value);
    }
    if (typeof value === "string" && /^-?\d+$/.test(value)) {
        return BigInt(value);
    }
    return null;
}

/**
 * Persists the completed receipt in sessionStorage so reloading
 * `/storefront/receipt` keeps the order visible until the cashier starts a
 * new order.
 */
export function saveReceiptSnapshot(
    snapshot: ReceiptSnapshot,
    storage: Pick<Storage, "setItem"> | null = defaultSessionStorage(),
): void {
    if (!storage) return;
    try {
        storage.setItem(
            RECEIPT_STORAGE_KEY,
            JSON.stringify(snapshot, bigintReplacer),
        );
    } catch {
        // Storage can be unavailable or full (private mode, blocked site data).
    }
}

/**
 * Loads the persisted receipt snapshot from sessionStorage, returning null if
 * none is stored or if the stored payload is malformed.
 */
export function loadReceiptSnapshot(
    storage: Pick<Storage, "getItem"> | null = defaultSessionStorage(),
): ReceiptSnapshot | null {
    if (!storage) return null;
    try {
        const raw = storage.getItem(RECEIPT_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Record<string, unknown> | null;
        if (
            !parsed ||
            typeof parsed !== "object" ||
            !parsed.completedOrder ||
            typeof parsed.completedOrder !== "object"
        ) {
            return null;
        }
        const rawMethod = parsed.paymentMethod;
        const paymentMethod: PaymentMethod | null =
            typeof rawMethod === "string" &&
            VALID_PAYMENT_METHODS.has(rawMethod)
                ? (rawMethod as PaymentMethod)
                : null;
        return {
            completedOrder: parsed.completedOrder as Order,
            paymentMethod,
            changeDueCents: parseChangeDueCents(parsed.changeDueCents),
        };
    } catch {
        return null;
    }
}

/** Removes the persisted receipt snapshot when starting a new order. */
export function clearReceiptSnapshot(
    storage: Pick<Storage, "removeItem"> | null = defaultSessionStorage(),
): void {
    if (!storage) return;
    try {
        storage.removeItem(RECEIPT_STORAGE_KEY);
    } catch {
        // Storage can be unavailable.
    }
}

/**
 * Resolves where the receipt page returns for "New Order" or when opened with
 * no completed order. Falls back to the persisted till device id, or `/` if
 * this browser has no till — never the undefined `/storefront` route.
 */
export function resolveReceiptStorefrontPath(
    deviceId: string | null | undefined,
    storedDeviceId: string | null | undefined,
): string {
    const resolved = deviceId?.trim() || storedDeviceId?.trim();
    return resolved ? `/storefront/${resolved}` : "/";
}
