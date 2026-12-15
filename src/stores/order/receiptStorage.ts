import { bigintReplacer, type Order } from "@tessellatepos/sdk";

/** "TENDER" is a plugin tender; its name is the snapshot's `tenderLabel`. */
export type PaymentMethod = "CASH" | "TERMINAL" | "MOBILE_READER" | "TENDER";

export interface ReceiptSnapshot {
    completedOrder: Order;
    paymentMethod: PaymentMethod | null;
    changeDueCents: bigint | null;
    /** The plugin tender's label, for "TENDER" payments. */
    tenderLabel?: string | null;
}

export const RECEIPT_STORAGE_KEY = "tessellate.completedReceipt";

const PAYMENT_METHOD_LABEL: Record<string, string> = {
    CASH: "Cash",
    TERMINAL: "Card — Terminal",
    MOBILE_READER: "Card — Mobile Reader",
};

/** A plugin tender shows its own label; the built-ins use the table. */
export function paymentMethodLabel(
    method: string | null,
    tenderLabel: string | null,
): string {
    if (!method) return "Unknown";
    if (method === "TENDER") return tenderLabel ?? "Plugin tender";
    return PAYMENT_METHOD_LABEL[method] ?? method;
}

const VALID_PAYMENT_METHODS = new Set<string>([
    "CASH",
    "TERMINAL",
    "MOBILE_READER",
    "TENDER",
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
 * Keeps only the display fields needed by ReceiptPage and RECEIPT_EXTRA plugins
 * so customer IDs and card/tender metadata (last4, expiry, paymentId) are never
 * written to sessionStorage on a shared till.
 */
export function sanitizeOrderForReceipt(order: Order): Order {
    return {
        ...(order.id !== undefined ? { id: order.id } : {}),
        ...(order.referenceId !== undefined
            ? { referenceId: order.referenceId }
            : {}),
        locationId: order.locationId,
        discounts: [],
        ...(order.lineItems
            ? {
                  lineItems: order.lineItems.map((item) => ({
                      ...(item.itemId !== undefined
                          ? { itemId: item.itemId }
                          : {}),
                      ...(item.name !== undefined ? { name: item.name } : {}),
                      ...(item.parent
                          ? {
                                parent: {
                                    id: item.parent.id,
                                    name: item.parent.name,
                                },
                            }
                          : {}),
                      ...(item.quantity !== undefined
                          ? { quantity: item.quantity }
                          : {}),
                      ...(item.priceMoney !== undefined
                          ? { priceMoney: item.priceMoney }
                          : {}),
                  })),
              }
            : {}),
        ...(order.netAmount
            ? {
                  netAmount: {
                      ...(order.netAmount.totalMoney !== undefined
                          ? { totalMoney: order.netAmount.totalMoney }
                          : {}),
                      ...(order.netAmount.taxMoney !== undefined
                          ? { taxMoney: order.netAmount.taxMoney }
                          : {}),
                  },
              }
            : {}),
        ...(order.totalMoney !== undefined
            ? { totalMoney: order.totalMoney }
            : {}),
    };
}

/**
 * Persists a minimized receipt snapshot in sessionStorage so reloading
 * `/storefront/receipt` keeps the order visible until the cashier starts a
 * new order, returns to the storefront, or signs out.
 */
export function saveReceiptSnapshot(
    snapshot: ReceiptSnapshot,
    storage: Pick<Storage, "setItem"> | null = defaultSessionStorage(),
): void {
    if (!storage) return;
    try {
        const sanitized: ReceiptSnapshot = {
            completedOrder: sanitizeOrderForReceipt(snapshot.completedOrder),
            paymentMethod: snapshot.paymentMethod,
            changeDueCents: snapshot.changeDueCents,
            tenderLabel: snapshot.tenderLabel ?? null,
        };
        storage.setItem(
            RECEIPT_STORAGE_KEY,
            JSON.stringify(sanitized, bigintReplacer),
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
            tenderLabel:
                typeof parsed.tenderLabel === "string" && parsed.tenderLabel
                    ? parsed.tenderLabel
                    : null,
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
