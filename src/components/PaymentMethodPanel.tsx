import { apiFetch } from "@/utils/apiFetch.ts";
import { useCallback, useEffect, useRef, useState } from "react";
import { Logger } from "tslog";
import type { Order } from "@tessellatepos/sdk";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { convertCentsToDollars, toBigIntAmount } from "@tessellatepos/sdk";
import type { PaymentMethod } from "@/stores/order/useOrdersStore.ts";
import { useSettingsStore } from "@/stores/settings/useSettingsStore.ts";
import { PluginUIMountPoint } from "@tessellatepos/plugin-sdk";
import { PluginHost } from "@/plugin-host/PluginHost.tsx";
import { usePluginMounts } from "@/plugin-host/usePluginMounts.ts";
import { usePluginStore } from "@/stores/plugins/pluginStore.ts";
import { parseBridgeReply } from "./mobileReaderBridge.ts";
import {
    TenderError,
    findTenderMount,
    loadTenders,
    payWithTender,
    recordedTenderLabel,
    type PluginTender,
} from "./pluginTender.ts";

const logger = new Logger();

const TERMINAL_POLL_INTERVAL_MS = 2000;

type Stage =
    | "select"
    | "cash"
    | "terminal-waiting"
    | "terminal-failed"
    | "mobile-waiting"
    | "mobile-failed"
    | "tender";

type Props = {
    order: Order;
    onPaid: (
        order: Order,
        method: PaymentMethod,
        changeDueCents?: bigint | null,
        tenderLabel?: string | null,
    ) => void;
};

function jsonBody(body: unknown) {
    return JSON.stringify(body, (_, v) =>
        typeof v === "bigint" ? v.toString() : v,
    );
}

export default function PaymentMethodPanel(props: Props) {
    return (
        <OrderPayment
            key={props.order.id}
            {...props}
        />
    );
}

function OrderPayment({ order, onPaid: notifyPaid }: Props) {
    const listening = useRef(false);
    // After checking Square, a new reader attempt and a late result can
    // share an order ID. Keep both visible for reconciliation.
    const checkedUnknown = useRef(false);
    const approval = useRef<string | null>(null);
    const finished = useRef(false);
    const confirming = useRef(false);
    const postedConfirmation = useRef(false);
    const [review, setReview] = useState<
        "conflict" | "late" | "confirming" | "retry" | "unknown" | null
    >(null);
    const [paymentIds, setPaymentIds] = useState<string[]>([]);
    const onPaid = useCallback<Props["onPaid"]>(
        (paid, method, ...details) => {
            if (finished.current) return;
            if (approval.current && method !== "MOBILE_READER") {
                setReview("conflict");
                finished.current = true;
                return;
            }
            finished.current = true;
            notifyPaid(paid, method, ...details);
        },
        [notifyPaid],
    );

    const [stage, setStage] = useState<Stage>("select");
    const [amountTendered, setAmountTendered] = useState<string>("");
    const [submitting, setSubmitting] = useState<boolean>(false);
    const [errorMessage, setErrorMessage] = useState<string>("");
    const pollTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(
        undefined,
    );
    const deviceId = useSettingsStore((s) => s.deviceId);
    // A LOCAL till has no card hardware, so it offers cash only.
    const isLocalTill = useSettingsStore((s) => s.deviceType) === "LOCAL";

    const [tenders, setTenders] = useState<PluginTender[]>([]);
    const [activeTender, setActiveTender] = useState<PluginTender | null>(null);
    const [authorizing, setAuthorizing] = useState<boolean>(false);
    const authorizingRef = useRef<boolean>(false);
    const tenderHeadingRef = useRef<HTMLParagraphElement | null>(null);
    const alertRef = useRef<HTMLParagraphElement | null>(null);
    const tenderButtonRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
    const returnFocusKeyRef = useRef<string | null>(null);
    const pluginsLoaded = usePluginStore((s) => s.loaded);
    const tenderMounts = usePluginMounts(PluginUIMountPoint.TENDER);

    const totalCents = toBigIntAmount(order.totalMoney?.amount);

    useEffect(() => {
        finished.current = false;
        return () => {
            finished.current = true;
            if (pollTimeoutRef.current) clearTimeout(pollTimeoutRef.current);
        };
    }, []);

    // Plugin tenders are not card payments, so every till type lists them.
    // The backend returns only the tenders the active provider can record
    // (none on Square), so the list is shown as is.
    useEffect(() => {
        let cancelled = false;
        void (async () => {
            try {
                const list = await loadTenders(apiFetch);
                if (!cancelled) setTenders(list);
            } catch (err) {
                logger.error("Failed to load plugin tenders", err);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    useEffect(() => {
        if (stage === "tender" && activeTender) {
            tenderHeadingRef.current?.focus();
        } else if (stage === "select" && returnFocusKeyRef.current) {
            const key = returnFocusKeyRef.current;
            returnFocusKeyRef.current = null;
            tenderButtonRefs.current.get(key)?.focus();
        }
    }, [stage, activeTender]);

    useEffect(() => {
        if (stage === "tender" && errorMessage) {
            alertRef.current?.focus();
        }
    }, [stage, errorMessage]);

    // Handed to the tender's mount as `submit`. Resolves once the order is
    // paid; rejects with the plugin's reason (a decline) or a mapped message.
    const submitTender = useCallback(
        async (tender: PluginTender, input?: unknown) => {
            if (authorizingRef.current || approval.current) {
                throw new Error("A payment is already being authorized");
            }
            authorizingRef.current = true;
            setAuthorizing(true);
            setErrorMessage("");
            try {
                const paid = await payWithTender({
                    fetchFn: apiFetch,
                    orderId: order.id ?? "",
                    tenderId: tender.id,
                    input,
                    deviceId,
                });
                onPaid(
                    paid,
                    "TENDER",
                    null,
                    recordedTenderLabel(paid, tender.id) ?? tender.label,
                );
            } catch (err) {
                const mapped =
                    err instanceof TenderError
                        ? err
                        : new TenderError("Payment failed", 0, "unknown");
                setErrorMessage(mapped.message);
                throw mapped;
            } finally {
                authorizingRef.current = false;
                setAuthorizing(false);
            }
        },
        [order.id, deviceId, onPaid],
    );

    async function submitCashPayment() {
        if (approval.current) return;
        setSubmitting(true);
        setErrorMessage("");
        try {
            const tenderedDollars = parseFloat(amountTendered);
            if (!Number.isFinite(tenderedDollars)) {
                setErrorMessage("Enter a valid amount");
                setSubmitting(false);
                return;
            }
            const tenderedCents = BigInt(Math.round(tenderedDollars * 100));

            const response = await apiFetch(
                `/api/v1/orders/${order.id}/pay-cash`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: jsonBody({ amountTendered: tenderedCents }),
                },
            );

            if (!response.ok) {
                setErrorMessage(
                    `Cash payment failed (status ${response.status})`,
                );
                setSubmitting(false);
                return;
            }

            // pay-cash answers { order, changeDue }
            const body: { order?: Order } = await response.json();
            const changeDueCents = tenderedCents - totalCents;
            onPaid(body.order ?? order, "CASH", changeDueCents);
        } catch (err) {
            logger.error("Cash payment failed", err);
            setErrorMessage("Cash payment failed — check backend logs");
            setSubmitting(false);
        }
    }

    async function pollTerminalStatus(checkoutId: string) {
        try {
            const response = await apiFetch(
                `/api/v1/orders/${order.id}/checkout/${checkoutId}`,
            );
            if (!response.ok) {
                throw new Error(`status endpoint returned ${response.status}`);
            }
            const body: { status?: string; order?: Order } =
                await response.json();

            if (body.status === "COMPLETED") {
                onPaid(body.order ?? order, "TERMINAL");
                return;
            }
            if (body.status === "CANCELED") {
                setStage("terminal-failed");
                setErrorMessage("Terminal checkout was canceled");
                return;
            }
            pollTimeoutRef.current = setTimeout(
                () => void pollTerminalStatus(checkoutId),
                TERMINAL_POLL_INTERVAL_MS,
            );
        } catch (err) {
            logger.error("Failed to poll terminal checkout status", err);
            setStage("terminal-failed");
            setErrorMessage("Lost contact with the Terminal — try again");
        }
    }

    async function startTerminalCheckout() {
        if (approval.current) return;
        setStage("terminal-waiting");
        setErrorMessage("");
        try {
            const response = await apiFetch(
                `/api/v1/orders/${order.id}/checkout`,
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: jsonBody({ deviceId }),
                },
            );
            if (!response.ok) {
                setStage("terminal-failed");
                setErrorMessage(
                    `Could not start Terminal checkout (status ${response.status})`,
                );
                return;
            }
            const body: { checkoutId: string; status?: string; order?: Order } =
                await response.json();

            if (body.status === "COMPLETED") {
                onPaid(body.order ?? order, "TERMINAL");
                return;
            }
            await pollTerminalStatus(body.checkoutId);
        } catch (err) {
            logger.error("Failed to start terminal checkout", err);
            setStage("terminal-failed");
            setErrorMessage("Could not reach the Terminal device");
        }
    }

    const confirmReader = useCallback(
        async (paymentId: string, retry = false) => {
            if (confirming.current || finished.current) return;
            confirming.current = true;
            setReview("confirming");
            const path = `/api/v1/orders/${order.id}`;
            try {
                // A lost response can mean that the POST already completed. Local
                // rejects a repeat and Square would emit completion events again.
                if (retry) {
                    const current = await apiFetch(path);
                    if (!current.ok) throw new Error("Could not check order");
                    const existing: Order = await current.json();
                    if (existing.state === "COMPLETED") {
                        const card =
                            existing.tenders?.length === 1 &&
                            existing.tenders[0];
                        if (
                            !card ||
                            card.type !== "CARD" ||
                            (card.paymentId
                                ? card.paymentId !== paymentId
                                : !postedConfirmation.current)
                        ) {
                            setReview("conflict");
                            finished.current = true;
                            return;
                        }
                        onPaid(existing, "MOBILE_READER");
                        return;
                    }
                    if (existing.state !== "OPEN")
                        throw new Error("Order is not open");
                }
                if (finished.current) return;
                postedConfirmation.current = true;
                const response = await apiFetch(path + "/pay-mobile-reader", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: jsonBody({ paymentId, deviceId }),
                });
                if (!response.ok)
                    throw new Error(
                        `Reader confirmation returned ${response.status}`,
                    );
                const paid: Order = await response.json();
                onPaid(paid, "MOBILE_READER");
            } catch (err) {
                logger.error("Failed to confirm mobile reader payment", err);
                if (!finished.current) setReview("retry");
            } finally {
                confirming.current = false;
            }
        },
        [order.id, deviceId, onPaid],
    );

    // 0.0.3 retries in the native sheet. Keep accepting approvals even
    // while the cashier is choosing another method after a decline.
    useEffect(() => {
        function handleBridgeMessage(event: MessageEvent) {
            const reply = parseBridgeReply(event, {
                pageOrigin: window.location.origin,
                insideWebView: Boolean(
                    (window as unknown as { ReactNativeWebView?: unknown })
                        .ReactNativeWebView,
                ),
                orderId: order.id,
            });
            if (!reply || !listening.current || finished.current) return;
            if (reply.type === "PAYMENT_RESULT") {
                if (approval.current === reply.paymentId) return;
                setPaymentIds((ids) =>
                    ids.includes(reply.paymentId)
                        ? ids
                        : [...ids, reply.paymentId],
                );
                if (approval.current) {
                    finished.current = true;
                    setReview("late");
                    return;
                }
                approval.current = reply.paymentId;
                if (
                    checkedUnknown.current ||
                    stage === "cash" ||
                    stage === "tender" ||
                    stage === "terminal-waiting" ||
                    stage === "terminal-failed"
                ) {
                    setReview("late");
                    return;
                }
                void confirmReader(reply.paymentId);
            } else if (!approval.current && stage === "mobile-waiting") {
                if (reply.unknown) setReview("unknown");
                setStage("mobile-failed");
                setErrorMessage(reply.reason);
            }
        }

        // React Native WebView delivers messages via `window` on iOS and via
        // `document` on Android — listen on both per the WebView bridge protocol.
        window.addEventListener("message", handleBridgeMessage);
        document.addEventListener(
            "message",
            handleBridgeMessage as EventListener,
        );
        return () => {
            window.removeEventListener("message", handleBridgeMessage);
            document.removeEventListener(
                "message",
                handleBridgeMessage as EventListener,
            );
        };
    }, [stage, order.id, confirmReader]);

    function startMobileReaderPayment() {
        if (approval.current) return;
        setStage("mobile-waiting");
        setErrorMessage("");
        const bridge = (
            window as unknown as {
                ReactNativeWebView?: { postMessage: (msg: string) => void };
            }
        ).ReactNativeWebView;
        if (!bridge) {
            setStage("mobile-failed");
            setErrorMessage(
                "Mobile reader bridge not available (not running inside the POS WebView)",
            );
            return;
        }
        listening.current = true;
        bridge.postMessage(
            JSON.stringify({
                type: "START_PAYMENT",
                orderId: order.id,
                amount: totalCents.toString(),
            }),
        );
    }

    if (review === "unknown") {
        return (
            <div className="flex flex-col gap-3">
                <p
                    role="alert"
                    className="font-medium">
                    {errorMessage}
                </p>
                <p>
                    Look for this order’s payment of $
                    {convertCentsToDollars(totalCents)} in Square. Only continue
                    if you find no charge.
                </p>
                <Button
                    className="h-auto whitespace-normal"
                    onClick={() => {
                        if (approval.current) return;
                        checkedUnknown.current = true;
                        setErrorMessage("");
                        setReview(null);
                        setStage("select");
                    }}>
                    No charge in Square, choose another method
                </Button>
            </div>
        );
    }
    if (review) {
        const multiple = paymentIds.length > 1;
        const conflict = review === "conflict" || multiple;
        return (
            <div className="flex flex-col gap-2">
                <p
                    role="alert"
                    className="font-medium">
                    {multiple
                        ? "Multiple reader approvals"
                        : conflict
                          ? "Another payment was recorded. Reconcile both payments."
                          : review === "late"
                            ? "Late reader approval"
                            : review === "retry"
                              ? "Could not confirm reader payment"
                              : "Confirming reader payment…"}
                </p>
                <p>Payment ID: {paymentIds.join(", ")}</p>
                {review === "confirming" && !multiple ? (
                    <Spinner />
                ) : (
                    <>
                        <p>
                            Do not charge again. Check Square and any other
                            payment before continuing.
                        </p>
                        {!conflict && (
                            <Button
                                disabled={
                                    submitting ||
                                    authorizing ||
                                    stage === "terminal-waiting"
                                }
                                onClick={() =>
                                    void confirmReader(paymentIds[0], true)
                                }>
                                {review === "retry"
                                    ? "Retry confirmation"
                                    : "Confirm reader payment"}
                            </Button>
                        )}
                    </>
                )}
            </div>
        );
    }

    if (stage === "tender" && activeTender) {
        const tender = activeTender;
        const mount = findTenderMount(tenderMounts, tender);
        const submit = (input: unknown) => submitTender(tender, input);
        return (
            <div className="flex flex-col gap-2">
                <p
                    ref={tenderHeadingRef}
                    tabIndex={-1}
                    className="font-medium focus:outline-none">
                    {tender.label}
                </p>
                <div
                    inert={authorizing}
                    aria-busy={authorizing}>
                    {!pluginsLoaded ? (
                        <Spinner />
                    ) : mount ? (
                        <PluginHost
                            mount={PluginUIMountPoint.TENDER}
                            pluginName={mount.pluginName}
                            entryKey={mount.key}
                            orderId={order.id}
                            componentProps={{ order, submit }}
                        />
                    ) : (
                        <Button
                            onClick={() =>
                                void submit(undefined).catch(() => {})
                            }>
                            Pay with {tender.label}
                        </Button>
                    )}
                </div>
                {authorizing && (
                    <div
                        className="flex items-center gap-2"
                        role="status">
                        <Spinner />
                        <p>Waiting for {tender.label} to authorize…</p>
                    </div>
                )}
                {errorMessage && (
                    <p
                        ref={alertRef}
                        tabIndex={-1}
                        className="text-destructive text-sm focus:outline-none"
                        role="alert">
                        {errorMessage}
                    </p>
                )}
                <Button
                    variant="outline"
                    disabled={authorizing}
                    onClick={() => {
                        returnFocusKeyRef.current = `${tender.plugin}:${tender.id}`;
                        setErrorMessage("");
                        setActiveTender(null);
                        setStage("select");
                    }}>
                    Choose another method
                </Button>
            </div>
        );
    }

    if (stage === "select") {
        return (
            <div className="flex flex-col gap-2">
                <p className="font-medium">Select payment method</p>
                <div className="flex flex-col gap-2 sm:flex-row">
                    <Button onClick={() => setStage("cash")}>Cash</Button>
                    {!isLocalTill && (
                        <>
                            <Button
                                onClick={() => void startTerminalCheckout()}>
                                Card — Terminal
                            </Button>
                            <Button onClick={() => startMobileReaderPayment()}>
                                Card — Mobile Reader
                            </Button>
                        </>
                    )}
                    {tenders.map((tender) => {
                        const key = `${tender.plugin}:${tender.id}`;
                        return (
                            <Button
                                key={key}
                                ref={(el) => {
                                    if (el)
                                        tenderButtonRefs.current.set(key, el);
                                    else tenderButtonRefs.current.delete(key);
                                }}
                                onClick={() => {
                                    setErrorMessage("");
                                    setActiveTender(tender);
                                    setStage("tender");
                                }}>
                                {tender.label}
                            </Button>
                        );
                    })}
                </div>
            </div>
        );
    }

    if (stage === "cash") {
        const parsedTendered = parseFloat(amountTendered);
        const tenderedCents = Number.isFinite(parsedTendered)
            ? BigInt(Math.round(parsedTendered * 100))
            : null;
        const changeCents =
            tenderedCents !== null ? tenderedCents - totalCents : null;

        return (
            <Dialog
                open
                onOpenChange={(open) => !open && setStage("select")}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>Cash payment</DialogTitle>
                        <DialogDescription>
                            Total due: ${convertCentsToDollars(totalCents)}
                        </DialogDescription>
                    </DialogHeader>
                    <Input
                        type="number"
                        step="0.01"
                        placeholder="Amount tendered"
                        value={amountTendered}
                        onChange={(e) => setAmountTendered(e.target.value)}
                    />
                    {changeCents !== null && changeCents >= 0n && (
                        <p>Change due: ${convertCentsToDollars(changeCents)}</p>
                    )}
                    {errorMessage && (
                        <p className="text-destructive text-sm">
                            {errorMessage}
                        </p>
                    )}
                    <DialogFooter>
                        <Button
                            variant="outline"
                            onClick={() => setStage("select")}
                            disabled={submitting}>
                            Cancel
                        </Button>
                        <Button
                            onClick={() => void submitCashPayment()}
                            disabled={
                                submitting ||
                                tenderedCents === null ||
                                tenderedCents < totalCents
                            }>
                            {submitting ? <Spinner /> : "Confirm"}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        );
    }

    if (stage === "terminal-waiting") {
        return (
            <div className="flex flex-col items-center gap-2">
                <Spinner />
                <p>Waiting for Terminal…</p>
            </div>
        );
    }

    if (stage === "mobile-waiting") {
        return (
            <div className="flex flex-col items-center gap-2">
                <Spinner />
                <p>Waiting for Mobile Reader…</p>
            </div>
        );
    }

    // terminal-failed / mobile-failed
    return (
        <div className="flex flex-col gap-2">
            <p className="text-destructive text-sm">{errorMessage}</p>
            <Button onClick={() => setStage("select")}>Try again</Button>
        </div>
    );
}
