/** What the POS app answers after a card charge on the reader. */
export type BridgeReply =
    | { type: "PAYMENT_RESULT"; paymentId: string }
    | { type: "PAYMENT_FAILED"; reason: string; unknown?: boolean };

/** The parts of a `message` event the decision depends on. */
export interface BridgeEventLike {
    origin: string;
    data: unknown;
}

export interface BridgeContext {
    /** This page's origin (`window.location.origin`). */
    pageOrigin: string;
    /** Whether `window.ReactNativeWebView` exists, i.e. we run in the POS app. */
    insideWebView: boolean;
    /** The order the reader is charging. */
    orderId: string | undefined;
}

/**
 * Decides whether a `message` event is the POS app's answer for this order.
 *
 * react-native-webview delivers `WebView.postMessage` as a synthetic event
 * whose origin is the empty string (Android dispatches it on `document`, iOS on
 * `window`). A real `window.postMessage` from another page or frame always
 * carries that sender's origin (an opaque one reads "null"), so an empty origin
 * cannot come from another window. It is only believed when the page really is
 * inside the POS WebView; otherwise only same-origin messages count.
 *
 * @returns the reply, or null when the event is not one to act on
 */
export function parseBridgeReply(
    event: BridgeEventLike,
    context: BridgeContext,
): BridgeReply | null {
    const fromWebView = event.origin === "" && context.insideWebView;
    if (!fromWebView && event.origin !== context.pageOrigin) return null;

    let data: unknown = event.data;
    if (typeof data === "string") {
        try {
            data = JSON.parse(data);
        } catch {
            return null;
        }
    }
    if (typeof data !== "object" || data === null) return null;
    const message = data as Record<string, unknown>;

    // An answer for another order (a late reply) must not pay this one.
    if (
        typeof message.orderId === "string" &&
        context.orderId !== undefined &&
        message.orderId !== context.orderId
    ) {
        return null;
    }

    if (message.type === "PAYMENT_RESULT") {
        return typeof message.paymentId === "string" && message.paymentId
            ? { type: "PAYMENT_RESULT", paymentId: message.paymentId }
            : null;
    }
    if (message.type === "PAYMENT_FAILED") {
        return {
            type: "PAYMENT_FAILED",
            ...(message.unknown === true && { unknown: true }),
            reason:
                typeof message.reason === "string" && message.reason
                    ? message.reason
                    : "Reader payment failed",
        };
    }
    return null;
}
