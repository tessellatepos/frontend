/** Pure formatting helpers for the physical transactions screen. */

export interface WireMoneyLike {
    amount?: string | number | bigint | null;
    currency?: string | null;
}

export interface WireTenderLike {
    type?: string;
    tipMoney?: WireMoneyLike | null;
    cardDetails?: {
        card?: {
            cardBrand?: string;
            last4?: string;
        };
    };
}

const CARD_BRAND_LABELS: Record<string, string> = {
    VISA: "Visa",
    MASTERCARD: "Mastercard",
    AMERICAN_EXPRESS: "Amex",
    INTERAC: "Interac",
    DISCOVER: "Discover",
    JCB: "JCB",
    CHINA_UNIONPAY: "UnionPay",
    OTHER_BRAND: "Card",
};

const TENDER_TYPE_LABELS: Record<string, string> = {
    CASH: "Cash",
    CARD: "Card",
    THIRD_PARTY_CARD: "External card",
    GIFT_CARD: "Gift card",
    NO_SALE: "No sale",
    ACCOUNT: "Account",
    OTHER: "Other",
};

const ORDER_STATE_LABELS: Record<string, string> = {
    COMPLETED: "Completed",
    OPEN: "Open",
    CANCELED: "Canceled",
    DRAFT: "Draft",
};

/** Formats one tender as a compact label (e.g. "Cash", "Visa •••• 4242"). */
export function formatTender(tender: WireTenderLike): string {
    const type = tender.type ?? "";
    if (type === "CARD" || type === "THIRD_PARTY_CARD") {
        const card = tender.cardDetails?.card;
        if (card?.last4) {
            const brand =
                (card.cardBrand && CARD_BRAND_LABELS[card.cardBrand]) || "Card";
            return `${brand} •••• ${card.last4}`;
        }
        return TENDER_TYPE_LABELS[type] ?? "Card";
    }
    return TENDER_TYPE_LABELS[type] ?? (type || "—");
}

/** Summarizes an order's tenders into a single table cell string. */
export function formatTenderSummary(
    tenders: readonly WireTenderLike[] | null | undefined,
): string {
    if (!tenders || tenders.length === 0) return "—";
    return tenders.map(formatTender).join(", ");
}

/** Human-readable order state label. */
export function formatOrderState(state: string | null | undefined): string {
    if (!state) return "—";
    return ORDER_STATE_LABELS[state] ?? state;
}

/** Parses a device id out of a legacy source string (`From Device:<id>`). */
export function parseDeviceIdFromSource(
    sourceName: string | null | undefined,
): string | null {
    if (!sourceName) return null;
    const match = /From Device:([^\s]+)/.exec(sourceName);
    const id = match?.[1]?.trim();
    return id || null;
}

/** Resolves a display label for the till device that created an order. */
export function formatDeviceLabel(
    order: {
        deviceId?: string | null;
        source?: { name?: string | null } | null;
    },
    deviceNames: Record<string, string> = {},
): string {
    const id = order.deviceId || parseDeviceIdFromSource(order.source?.name);
    if (!id) return "—";
    return deviceNames[id] || id;
}

/** Extracts total tip money from an order, falling back to tender tips. */
export function extractTipMoney(order: {
    totalTipMoney?: WireMoneyLike | null;
    tenders?: readonly WireTenderLike[] | null;
}): { amount: string; currency: string } | null {
    const total = order.totalTipMoney;
    if (total?.amount != null && total.currency) {
        const amt = BigInt(String(total.amount));
        if (amt > 0n) {
            return { amount: amt.toString(), currency: total.currency };
        }
    }
    if (!order.tenders || order.tenders.length === 0) return null;
    let sum = 0n;
    let currency = "";
    for (const t of order.tenders) {
        if (t.tipMoney?.amount != null && t.tipMoney.currency) {
            sum += BigInt(String(t.tipMoney.amount));
            currency = currency || t.tipMoney.currency;
        }
    }
    return sum > 0n && currency ? { amount: sum.toString(), currency } : null;
}

/** Shortens a UUID or long order reference for table display. */
export function shortOrderRef(reference: string): string {
    return reference.length > 10 ? `${reference.slice(0, 8)}…` : reference;
}

/**
 * Converts a YYYY-MM-DD date input value into an ISO timestamp at the start or
 * end of that local calendar day. Returns undefined for empty/invalid inputs.
 */
export function dateInputToIsoRange(
    dateStr: string,
    bound: "start" | "end",
): string | undefined {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
    if (!match) return undefined;
    const year = Number(match[1]);
    const month = Number(match[2]) - 1;
    const day = Number(match[3]);
    const d =
        bound === "start"
            ? new Date(year, month, day, 0, 0, 0, 0)
            : new Date(year, month, day, 23, 59, 59, 999);
    if (
        Number.isNaN(d.getTime()) ||
        d.getFullYear() !== year ||
        d.getMonth() !== month ||
        d.getDate() !== day
    ) {
        return undefined;
    }
    return d.toISOString();
}
