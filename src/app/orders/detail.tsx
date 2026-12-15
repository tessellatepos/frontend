import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import { Button } from "@/components/ui/button.tsx";
import { Spinner } from "@/components/ui/spinner.tsx";
import { formatMoney } from "@/app/dashboard/format.ts";
import {
    invoiceIsOpen,
    statusLabel,
} from "@/app/settings/pages/payments/format.ts";
import { PaymentsApiError } from "@/app/settings/pages/payments/api.ts";
import { roleHasScope } from "@/utils/scopes.ts";
import { useAuthStore } from "@/stores/auth/useAuthStore.ts";
import {
    type Attempt,
    failureMessage,
    getCustomer,
    cancelOrder,
    getOnlineOrder,
    type OrderDetail,
} from "./api.ts";
import {
    canRefundOrder,
    customerLabel,
    isTransactionOrder,
    orderStatus,
    pluginTenders,
    refundMessage,
    tenderLabel,
    tenderState,
} from "./format.ts";
import { CancelInvoiceDialog, CreateInvoiceDialog } from "./InvoiceDialogs.tsx";

const when = (iso: string | null | undefined) =>
    iso ? new Date(iso).toLocaleString() : "—";

/** Order detail: payment attempts, invoice, and invoice actions. */
export default function OnlineOrderDetail() {
    const { orderId = "" } = useParams();
    const location = useLocation();
    const from = (location.state as { from?: string } | null)?.from;
    const role = useAuthStore((s) => s.user?.role);
    // Invoicing is manager-level (payments:read); cancelling an unpaid order
    // is open to anyone who can write orders.
    const canWrite = roleHasScope(role, "payments:read");
    const canCancelOrder = roleHasScope(role, "orders:write");
    const [cancelingOrder, setCancelingOrder] = useState(false);
    const [order, setOrder] = useState<OrderDetail | null>(null);
    const [customer, setCustomer] = useState("");
    const [error, setError] = useState("");
    const [creating, setCreating] = useState(false);
    const [canceling, setCanceling] = useState(false);

    const [attempt, setAttempt] = useState(0);
    const reload = () => setAttempt((n) => n + 1);

    const fromTransactions = isTransactionOrder(from, order);
    const backTo = fromTransactions ? "/transactions" : "/orders";
    const backLabel = fromTransactions
        ? "Back to transactions"
        : "Back to online orders";

    useEffect(() => {
        void (async () => {
            try {
                const loaded = await getOnlineOrder(orderId);
                setOrder(loaded);
                setError("");
                const found = loaded.customerId
                    ? await getCustomer(loaded.customerId)
                    : null;
                setCustomer(
                    found ? customerLabel(found) : (loaded.customerId ?? ""),
                );
            } catch (err) {
                setError(failureMessage(err));
            }
        })();
    }, [orderId, attempt]);

    if (!order) {
        return (
            <div className="flex flex-col gap-3 p-5">
                <BackLink
                    to={backTo}
                    label={backLabel}
                />
                {error ? (
                    <p
                        role="alert"
                        className="text-red-600">
                        {error}
                    </p>
                ) : (
                    <Spinner />
                )}
            </div>
        );
    }

    const invoice = order.invoice;
    const invoiceOpen = !!invoice && invoiceIsOpen(invoice.status);
    const livePayment = order.payments.some((p) =>
        ["created", "draft", "sent", "viewed", "overdue"].includes(p.status),
    );
    const orderCancellable =
        canCancelOrder &&
        order.state === "OPEN" &&
        order.payment_status !== "paid" &&
        order.payment_status !== "refunded" &&
        !invoiceOpen &&
        !livePayment;
    const tenders = pluginTenders(order.tenders);
    const status = orderStatus(
        order.state,
        order.payment_status,
        order.tenders,
    );
    const refundable = canRefundOrder(
        order.state,
        order.tenders,
        canCancelOrder,
    );
    const onRefund = async () => {
        if (
            !window.confirm(
                `Refund ${formatMoney(order.totalMoney)} to the customer? The order will be canceled.`,
            )
        ) {
            return;
        }
        setCancelingOrder(true);
        try {
            await cancelOrder(order.referenceId ?? order.id ?? orderId);
            setError("");
            reload();
        } catch (err) {
            setError(
                err instanceof PaymentsApiError
                    ? refundMessage(err.status, err.code)
                    : failureMessage(err),
            );
        } finally {
            setCancelingOrder(false);
        }
    };
    const onCancelOrder = async () => {
        if (!window.confirm("Cancel this unpaid order?")) return;
        setCancelingOrder(true);
        try {
            await cancelOrder(order.referenceId ?? order.id ?? orderId);
            reload();
        } catch (err) {
            setError(failureMessage(err));
        } finally {
            setCancelingOrder(false);
        }
    };
    const canInvoice =
        canWrite &&
        order.state === "OPEN" &&
        order.payment_status !== "paid" &&
        order.payment_status !== "refunded" &&
        !invoiceOpen;

    return (
        <div className="flex w-full flex-col gap-5 p-5">
            <BackLink
                to={backTo}
                label={backLabel}
            />
            <div className="flex items-baseline justify-between">
                <h1 className="text-3xl">
                    {fromTransactions ? "Transaction" : "Online order"}{" "}
                    <code className="text-2xl">
                        {order.referenceId ?? order.id}
                    </code>
                </h1>
                <span className="flex items-center gap-3 text-lg">
                    {statusLabel(status)}
                    {refundable && (
                        <Button
                            variant="destructive"
                            disabled={cancelingOrder}
                            onClick={() => void onRefund()}>
                            Refund order
                        </Button>
                    )}
                    {orderCancellable && (
                        <Button
                            variant="outline"
                            disabled={cancelingOrder}
                            onClick={() => void onCancelOrder()}>
                            Cancel order
                        </Button>
                    )}
                </span>
            </div>
            {error && (
                <p
                    role="alert"
                    className="text-sm text-red-600">
                    {error}
                </p>
            )}
            <dl className="grid max-w-xl grid-cols-[10rem_1fr] gap-y-1 text-sm">
                <dt className="text-gray-500">Source</dt>
                <dd>{order.source?.name || "—"}</dd>
                <dt className="text-gray-500">State</dt>
                <dd>{order.state ?? "—"}</dd>
                <dt className="text-gray-500">Total</dt>
                <dd>{formatMoney(order.totalMoney)}</dd>
                <dt className="text-gray-500">Customer</dt>
                <dd>{customer || "None on the order"}</dd>
                <dt className="text-gray-500">Created</dt>
                <dd>{when(order.createdAt)}</dd>
            </dl>

            <section
                aria-label="Invoice"
                className="flex flex-col gap-2 rounded border p-4">
                <div className="flex items-center justify-between">
                    <h2 className="text-lg">Invoice</h2>
                    <div className="flex gap-2">
                        {canInvoice && (
                            <Button
                                size="sm"
                                onClick={() => setCreating(true)}>
                                Create invoice
                            </Button>
                        )}
                        {canWrite && invoiceOpen && (
                            <Button
                                size="sm"
                                variant="destructive"
                                onClick={() => setCanceling(true)}>
                                Cancel invoice
                            </Button>
                        )}
                    </div>
                </div>
                {invoice ? (
                    <dl className="grid max-w-xl grid-cols-[10rem_1fr] gap-y-1 text-sm">
                        <dt className="text-gray-500">Status</dt>
                        <dd>{statusLabel(invoice.status)}</dd>
                        <dt className="text-gray-500">Processor</dt>
                        <dd>{invoice.processor}</dd>
                        <dt className="text-gray-500">Amount</dt>
                        <dd>{formatMoney(invoice.amount)}</dd>
                        <dt className="text-gray-500">Due date</dt>
                        <dd>{invoice.due_date ?? "—"}</dd>
                        <dt className="text-gray-500">Link</dt>
                        <dd>
                            {invoice.url ? (
                                <a
                                    href={invoice.url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="break-all underline">
                                    Open invoice
                                </a>
                            ) : (
                                "—"
                            )}
                        </dd>
                    </dl>
                ) : (
                    <p className="text-sm text-gray-600">
                        This order has no invoice.
                    </p>
                )}
                {!canInvoice && canWrite && !invoiceOpen && (
                    <p className="text-xs text-gray-500">
                        {order.payment_status === "paid"
                            ? "Paid orders cannot be invoiced."
                            : order.state !== "OPEN"
                              ? "Only open orders can be invoiced."
                              : ""}
                    </p>
                )}
                {livePayment && !invoiceOpen && canInvoice && (
                    <p className="text-xs text-gray-500">
                        A payment link is still live; the server will ask you to
                        wait for it to expire before invoicing.
                    </p>
                )}
            </section>

            {tenders.length > 0 && (
                <section
                    aria-label="Tenders"
                    className="flex flex-col gap-2">
                    <h2 className="text-lg">Tenders</h2>
                    <ul className="flex max-w-xl flex-col gap-1 text-sm">
                        {tenders.map((t, i) => (
                            <li
                                key={t.id ?? i}
                                className="flex justify-between border-b py-1">
                                <span>{tenderLabel(t)}</span>
                                <span>
                                    {formatMoney(t.amountMoney)} ·{" "}
                                    {tenderState(t)}
                                </span>
                            </li>
                        ))}
                    </ul>
                </section>
            )}

            <section
                aria-label="Payment attempts"
                className="flex flex-col gap-2">
                <h2 className="text-lg">Payment attempts</h2>
                {order.payments.length === 0 ? (
                    <p className="text-sm text-gray-600">
                        {tenders.length > 0
                            ? "No online payment attempts. See Tenders above."
                            : "No payment has been attempted yet."}
                    </p>
                ) : (
                    <table className="w-full text-left text-sm">
                        <thead>
                            <tr className="border-b">
                                <th className="p-2">Kind</th>
                                <th className="p-2">Processor</th>
                                <th className="p-2">Status</th>
                                <th className="p-2">Amount</th>
                                <th className="p-2">Expires / due</th>
                                <th className="p-2">Created</th>
                                <th className="p-2">Link</th>
                            </tr>
                        </thead>
                        <tbody>
                            {order.payments.map((a) => (
                                <AttemptRow
                                    key={a.id}
                                    attempt={a}
                                />
                            ))}
                        </tbody>
                    </table>
                )}
            </section>

            <CreateInvoiceDialog
                open={creating}
                order={order}
                onClose={() => setCreating(false)}
                onCreated={() => reload()}
            />
            <CancelInvoiceDialog
                open={canceling}
                orderId={order.referenceId ?? order.id ?? orderId}
                onClose={() => setCanceling(false)}
                onCanceled={() => reload()}
            />
        </div>
    );
}

function BackLink({ to, label }: { to: string; label: string }) {
    return (
        <Link
            to={to}
            className="text-sm underline">
            {label}
        </Link>
    );
}

function AttemptRow({ attempt }: { attempt: Attempt }) {
    return (
        <tr className="border-b">
            <td className="p-2 capitalize">{attempt.kind}</td>
            <td className="p-2">{attempt.processor}</td>
            <td className="p-2">{statusLabel(attempt.status)}</td>
            <td className="p-2">{formatMoney(attempt.amount)}</td>
            <td className="p-2">
                {attempt.kind === "invoice" && attempt.due_date
                    ? attempt.due_date
                    : when(attempt.expires_at)}
            </td>
            <td className="p-2">{when(attempt.created_at)}</td>
            <td className="p-2">
                {attempt.url ? (
                    <a
                        href={attempt.url}
                        target="_blank"
                        rel="noreferrer"
                        className="underline">
                        Open
                    </a>
                ) : (
                    "—"
                )}
            </td>
        </tr>
    );
}
