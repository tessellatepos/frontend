/** Pure helpers for the online orders screens. */

/** A customer's name for a list, falling back to company, email, then id. */
export function customerLabel(customer: {
    id: string;
    given_name?: string;
    family_name?: string;
    company_name?: string;
    email?: string;
}): string {
    const name = [customer.given_name, customer.family_name]
        .filter(Boolean)
        .join(" ");
    return name || customer.company_name || customer.email || customer.id;
}

/** What the invoice delivery method needs from the customer, or "" if nothing. */
export function deliveryNeed(
    delivery: "EMAIL" | "SMS" | "SHARE_MANUALLY",
): string {
    if (delivery === "EMAIL") return "an email address";
    if (delivery === "SMS") return "a phone number";
    return "";
}

/** A short form of an order reference for lists. */
export function shortReference(reference: string): string {
    return reference.length > 10 ? `${reference.slice(0, 8)}…` : reference;
}

/** Whether the order detail screen should treat the order as a physical transaction. */
export function isTransactionOrder(
    from: string | undefined,
    order: {
        deviceId?: string | null;
        source?: { name?: string | null };
    } | null,
): boolean {
    if (from === "/transactions") return true;
    if (from) return false;
    return (
        Boolean(order?.deviceId) ||
        Boolean(order?.source?.name?.includes("From Device:"))
    );
}

/** Just what the order screens read from a tender. */
export interface TenderLike {
    amountMoney?: { amount?: string | number; currency?: string };
    pluginTender?: { label?: string; pluginName?: string; reversedAt?: string };
}

/** The tenders a plugin took, in order. Card and cash tenders are skipped. */
export function pluginTenders<T extends TenderLike>(tenders?: T[]): T[] {
    return (tenders ?? []).filter((t) => t.pluginTender);
}

/** What a plugin tender shows as: its label, else the plugin's name. */
export function tenderLabel(tender: TenderLike): string {
    return (
        tender.pluginTender?.label ||
        tender.pluginTender?.pluginName ||
        "Plugin"
    );
}

export type TenderState = "Paid" | "Refunded";

/** Whether the plugin reversed this tender (the refund went through). */
export function tenderState(tender: TenderLike): TenderState {
    return tender.pluginTender?.reversedAt ? "Refunded" : "Paid";
}

/**
 * The status to show for an order. The server reports a canceled order whose
 * plugin tenders were reversed as "unpaid", so refunded is worked out here.
 */
export function orderStatus(
    state: string | undefined,
    paymentStatus: string,
    tenders?: TenderLike[],
): string {
    const plugin = pluginTenders(tenders);
    if (
        state === "CANCELED" &&
        plugin.length > 0 &&
        plugin.every((t) => tenderState(t) === "Refunded")
    ) {
        return "refunded";
    }
    return paymentStatus;
}

/** Whether staff can refund: a completed order with a plugin tender not yet reversed. */
export function canRefundOrder(
    state: string | undefined,
    tenders: TenderLike[] | undefined,
    hasScope: boolean,
): boolean {
    return (
        hasScope &&
        state === "COMPLETED" &&
        pluginTenders(tenders).some((t) => tenderState(t) === "Paid")
    );
}

/** A refusal from the refund route, as the cashier should read it. */
export function refundMessage(
    status: number | undefined,
    code: string | undefined,
): string {
    if (code === "refund_in_progress") {
        return "A refund for this order is already running or needs checking. Ask a manager before trying again.";
    }
    if (status === 502 || code === "reverse_failed") {
        return "The tender could not be refunded, so the order is still paid. Try again, or ask a manager.";
    }
    if (code === "order_not_refundable") {
        return "This order can no longer be refunded.";
    }
    if (code === "tender_unavailable") {
        return "The plugin that took this payment is not available. Ask a manager.";
    }
    if (code === "payment_in_progress") {
        return "A payment is still in progress on this order. Wait for it to finish.";
    }
    return "The refund could not be completed. Try again, or ask a manager.";
}
