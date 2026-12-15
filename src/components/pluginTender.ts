import type { Order } from "@tessellatepos/sdk";
import { PluginUIMountPoint } from "@tessellatepos/plugin-sdk";
import type { ResolvedMount } from "@/plugin-host/resolveMounts.ts";

/** One entry of `GET /api/v1/orders/tenders`. */
export interface PluginTender {
    id: string;
    label: string;
    type: string;
    plugin: string;
}

interface PersistedPluginTender {
    tenderId?: unknown;
    pluginName?: unknown;
    label?: unknown;
    reference?: unknown;
}

type FetchFn = (path: string, init?: RequestInit) => Promise<Response>;

/**
 * The backend waits 10s for a tender's `authorize` and counts a timeout as a
 * decline (402). This guard only fires when the backend itself goes quiet.
 */
export const TENDER_REQUEST_TIMEOUT_MS = 15_000;

export const UNCONFIRMED_PAYMENT_MESSAGE =
    "Payment could not be confirmed. Check the order before taking another payment.";

/** A failed tender payment. `message` is what the cashier should read. */
export class TenderError extends Error {
    readonly status: number;
    readonly code: string | undefined;

    constructor(message: string, status: number, code: string | undefined) {
        super(message);
        this.name = "TenderError";
        this.status = status;
        this.code = code;
    }
}

/** The TENDER mount a plugin registered for this tender, if any. */
export function findTenderMount(
    mounts: ResolvedMount[],
    tender: PluginTender,
): ResolvedMount | undefined {
    return mounts.find(
        ({ pluginName, def }) =>
            def.mount === PluginUIMountPoint.TENDER &&
            def.tenderId === tender.id &&
            pluginName === tender.plugin,
    );
}

function extractPluginTenders(order: unknown): PersistedPluginTender[] {
    if (!order || typeof order !== "object") return [];
    const tenders = (order as { tenders?: unknown }).tenders;
    if (!Array.isArray(tenders)) return [];
    const out: PersistedPluginTender[] = [];
    for (const entry of tenders) {
        const pt = (entry as { pluginTender?: unknown })?.pluginTender;
        if (pt && typeof pt === "object") out.push(pt as PersistedPluginTender);
    }
    return out;
}

function nonEmptyString(value: unknown): string | undefined {
    return typeof value === "string" && value.trim() ? value : undefined;
}

/**
 * Reads the persisted tender label from `order.tenders[].pluginTender` for the
 * matching tender id (backend `src/services/tenders/pay.ts`), falling back to
 * any recorded plugin tender label if present.
 */
export function recordedTenderLabel(
    order: Order,
    tenderId?: string,
): string | undefined {
    const records = extractPluginTenders(order);
    if (tenderId) {
        const match = records.find((r) => r.tenderId === tenderId);
        const matchLabel = nonEmptyString(match?.label);
        if (matchLabel) return matchLabel;
    }
    for (const r of records) {
        const label = nonEmptyString(r.label);
        if (label) return label;
    }
    const top = (order as { pluginTender?: PersistedPluginTender })
        .pluginTender;
    return nonEmptyString(top?.label);
}

/**
 * Confirms a 200 pay-plugin payload is a completed order matching the requested
 * order id and tender id.
 */
export function isConfirmedTenderOrder(
    body: unknown,
    orderId: string,
    tenderId: string,
): body is Order {
    if (!body || typeof body !== "object" || Array.isArray(body)) return false;
    const candidate = body as { id?: unknown; state?: unknown };
    if (
        !orderId ||
        candidate.id !== orderId ||
        candidate.state !== "COMPLETED"
    ) {
        return false;
    }
    return extractPluginTenders(body).some((r) => r.tenderId === tenderId);
}

/** Maps a pay-plugin failure to a message for the cashier. */
export function tenderErrorMessage(
    status: number,
    code: string | undefined,
    message: string | undefined,
): string {
    switch (code) {
        case "order_not_payable":
            return "This order can no longer be paid (it may already be paid or canceled).";
        case "payment_in_progress":
            return "Another payment is already in progress for this order. Wait for it to finish.";
        case "tenders_unsupported":
            return "Plugin tenders are not available with the active provider. Use another payment method.";
        case "payment_not_completed":
            return "The tender approved the payment but the order could not be completed. Check the order before trying again.";
        case "tender_not_found":
            return "This tender is no longer available. Use another payment method.";
        case "payment_blocked":
            return message
                ? `Payment was blocked: ${message}`
                : "Payment was blocked by a plugin.";
        case "reversal_failed":
            return "The payment could not be reversed after a failure. Settle it by hand before taking another payment.";
    }
    if (status === 402) return message || "The tender declined the payment.";
    return `Tender payment failed (status ${status})`;
}

/** Fetches the registered tenders; an unreadable answer is an empty list. */
export async function loadTenders(fetchFn: FetchFn): Promise<PluginTender[]> {
    const response = await fetchFn("/api/v1/orders/tenders");
    if (!response.ok) return [];
    const body = (await response.json().catch(() => ({}))) as {
        tenders?: PluginTender[];
    };
    return Array.isArray(body.tenders) ? body.tenders : [];
}

function readJsonWithAbort(
    response: Response,
    signal: AbortSignal,
): Promise<unknown> {
    if (signal.aborted) {
        return Promise.reject(new DOMException("Aborted", "AbortError"));
    }
    return new Promise((resolve, reject) => {
        const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
        signal.addEventListener("abort", onAbort, { once: true });
        response.json().then(
            (val) => {
                signal.removeEventListener("abort", onAbort);
                resolve(val);
            },
            (err: unknown) => {
                signal.removeEventListener("abort", onAbort);
                reject(err);
            },
        );
    });
}

function timeoutError(): TenderError {
    return new TenderError(
        "The tender did not answer in time. Check the order before taking another payment.",
        0,
        "timeout",
    );
}

/**
 * Pays an order with a plugin tender. Resolves only with a verified COMPLETED
 * order matching `orderId` and `tenderId`; rejects with a cashier-safe
 * TenderError otherwise. On 402 the message is the plugin's own string reason.
 */
export async function payWithTender(opts: {
    fetchFn: FetchFn;
    orderId: string;
    tenderId: string;
    input?: unknown;
    deviceId?: string;
    timeoutMs?: number;
}): Promise<Order> {
    const controller = new AbortController();
    const timer = setTimeout(
        () => controller.abort(),
        opts.timeoutMs ?? TENDER_REQUEST_TIMEOUT_MS,
    );
    try {
        let response: Response;
        try {
            response = await opts.fetchFn(
                `/api/v1/orders/${encodeURIComponent(opts.orderId)}/pay-plugin/${encodeURIComponent(opts.tenderId)}`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(
                        {
                            input: opts.input,
                            deviceId: opts.deviceId || undefined,
                        },
                        (_, v) => (typeof v === "bigint" ? v.toString() : v),
                    ),
                    signal: controller.signal,
                },
            );
        } catch {
            if (controller.signal.aborted) throw timeoutError();
            throw new TenderError(
                "Could not reach the server. Check the connection and try again.",
                0,
                "network",
            );
        }

        if (!response.ok) {
            let errBody: unknown = {};
            try {
                errBody = await readJsonWithAbort(response, controller.signal);
            } catch {
                if (controller.signal.aborted) throw timeoutError();
                errBody = {};
            }
            const parsed =
                errBody && typeof errBody === "object"
                    ? (errBody as { message?: unknown; code?: unknown })
                    : {};
            const code = nonEmptyString(parsed.code);
            const message = nonEmptyString(parsed.message);
            throw new TenderError(
                tenderErrorMessage(response.status, code, message),
                response.status,
                code,
            );
        }

        let body: unknown;
        try {
            body = await readJsonWithAbort(response, controller.signal);
        } catch {
            if (controller.signal.aborted) throw timeoutError();
            throw new TenderError(
                UNCONFIRMED_PAYMENT_MESSAGE,
                response.status,
                "invalid_response",
            );
        }

        if (!isConfirmedTenderOrder(body, opts.orderId, opts.tenderId)) {
            throw new TenderError(
                UNCONFIRMED_PAYMENT_MESSAGE,
                response.status,
                "unconfirmed",
            );
        }
        return body;
    } finally {
        clearTimeout(timer);
    }
}
