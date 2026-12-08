import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import type { OrderState, TenderType } from "@tessellatepos/sdk";
import { Button } from "@/components/ui/button.tsx";
import { Spinner } from "@/components/ui/spinner.tsx";
import { formatMoney } from "@/app/dashboard/format.ts";
import { useAuthStore } from "@/stores/auth/useAuthStore.ts";
import { useSettingsStore } from "@/stores/settings/useSettingsStore.ts";
import { roleHasScope } from "@/utils/scopes.ts";
import {
    type DeviceOption,
    listDevices,
    listLocations,
    listPhysicalOrders,
    type LocationOption,
    type PhysicalOrder,
    physicalOrderKey,
    type PhysicalTransactionFilters,
} from "./api.ts";
import {
    extractTipMoney,
    formatDeviceLabel,
    formatOrderState,
    formatTenderSummary,
    shortOrderRef,
} from "./format.ts";
import { LoadMoreGuard } from "./pagination.ts";

const TENDER_OPTIONS: { value: TenderType; label: string }[] = [
    { value: "CASH", label: "Cash" },
    { value: "CARD", label: "Card" },
    { value: "THIRD_PARTY_CARD", label: "External card" },
    { value: "GIFT_CARD", label: "Gift card" },
    { value: "NO_SALE", label: "No sale" },
    { value: "ACCOUNT", label: "Account" },
    { value: "OTHER", label: "Other" },
];

const STATE_OPTIONS: { value: OrderState; label: string }[] = [
    { value: "COMPLETED", label: "Completed" },
    { value: "OPEN", label: "Open" },
    { value: "CANCELED", label: "Canceled" },
    { value: "DRAFT", label: "Draft" },
];

/**
 * All physical transactions view.
 *
 * "Physical" means in-person till orders: created on a till device rather than
 * by an online API credential, without online payment links or invoices, and
 * paid (or pending/canceled) with an in-person tender such as Cash, Card,
 * Square Terminal, or Mobile Reader. Every order state is shown by default.
 */
export default function PhysicalTransactions() {
    const currentLocationId = useSettingsStore((s) => s.locationId);
    // The order page reads payments data, which cashiers and viewers may not
    // see: for them the reference is shown, not linked.
    const role = useAuthStore((s) => s.user?.role);
    const canOpenOrders = roleHasScope(role, "payments:read");
    const canListDevices = roleHasScope(role, "devices:read");
    const [locations, setLocations] = useState<LocationOption[] | null>(null);
    const [devices, setDevices] = useState<DeviceOption[] | null>(null);
    const [filters, setFilters] = useState<PhysicalTransactionFilters>({
        locationId: "",
        deviceId: "",
        tenderType: "",
        state: "",
        from: "",
        to: "",
    });
    const [orders, setOrders] = useState<PhysicalOrder[] | null>(null);
    const [cursor, setCursor] = useState<string | null>(null);
    const [loadingMore, setLoadingMore] = useState(false);
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);
    const loadMoreGuard = useRef(new LoadMoreGuard());

    const deviceNames = useMemo(
        () => Object.fromEntries((devices ?? []).map((d) => [d.id, d.label])),
        [devices],
    );

    useEffect(() => {
        void (async () => {
            try {
                const [locList, devList] = await Promise.all([
                    listLocations(),
                    canListDevices ? listDevices() : Promise.resolve([]),
                ]);
                setLocations(locList);
                setDevices(devList);
                const defaultLoc =
                    (currentLocationId &&
                        locList.some((l) => l.id === currentLocationId) &&
                        currentLocationId) ||
                    locList[0]?.id ||
                    "all";
                setFilters((f) =>
                    f.locationId ? f : { ...f, locationId: defaultLoc },
                );
            } catch {
                setLocations([]);
                setDevices([]);
                setFilters((f) =>
                    f.locationId ? f : { ...f, locationId: "all" },
                );
                setError("Could not load locations. Try again.");
            }
        })();
    }, [currentLocationId, canListDevices]);

    useEffect(() => {
        if (!filters.locationId) return;
        const guard = loadMoreGuard.current;
        guard.reset();
        let stale = false;
        void (async () => {
            try {
                const page = await listPhysicalOrders(filters);
                if (stale) return;
                setOrders(page.orders);
                setCursor(page.next_cursor);
                setLoadingMore(false);
                setError("");
            } catch (err) {
                if (stale) return;
                setOrders([]);
                setCursor(null);
                setLoadingMore(false);
                setError(
                    err instanceof Error
                        ? err.message
                        : "Could not load physical transactions.",
                );
            }
        })();
        return () => {
            stale = true;
            guard.reset();
        };
    }, [filters, attempt]);

    async function loadMore(after: string) {
        const guard = loadMoreGuard.current;
        const token = guard.begin();
        if (token === null) return;
        setLoadingMore(true);
        try {
            const page = await listPhysicalOrders(filters, after);
            if (!guard.isCurrent(token)) return;
            setOrders((prev) => [...(prev ?? []), ...page.orders]);
            setCursor(page.next_cursor);
        } catch (err) {
            if (!guard.isCurrent(token)) return;
            setError(
                err instanceof Error
                    ? err.message
                    : "Could not load more transactions.",
            );
        } finally {
            if (guard.finish(token)) {
                setLoadingMore(false);
            }
        }
    }

    const setFilter = (change: Partial<PhysicalTransactionFilters>) => {
        setOrders(null);
        setCursor(null);
        setLoadingMore(false);
        setFilters((f) => ({ ...f, ...change }));
    };

    const hasActiveFilter = Boolean(
        filters.deviceId ||
        filters.tenderType ||
        filters.state ||
        filters.from ||
        filters.to,
    );

    return (
        <div className="flex w-full flex-col gap-4 p-5">
            <h1 className="text-4xl">Transactions</h1>
            <p className="max-w-2xl text-sm text-gray-600">
                In-person till orders taken on a device (cash, card, Terminal,
                and Mobile Reader) across every order state. Online store and
                invoiced orders appear under Online orders.
            </p>
            <div className="flex flex-wrap items-end gap-3">
                {locations && locations.length > 1 && (
                    <label className="flex flex-col gap-1 text-sm">
                        Location
                        <select
                            value={filters.locationId}
                            onChange={(e) =>
                                setFilter({ locationId: e.target.value })
                            }
                            className="rounded border px-2 py-1">
                            <option value="all">All locations</option>
                            {locations.map((l) => (
                                <option
                                    key={l.id}
                                    value={l.id}>
                                    {l.name}
                                </option>
                            ))}
                        </select>
                    </label>
                )}
                <label className="flex flex-col gap-1 text-sm">
                    Device
                    {canListDevices ? (
                        <select
                            disabled={devices === null}
                            value={filters.deviceId}
                            onChange={(e) =>
                                setFilter({ deviceId: e.target.value })
                            }
                            className="rounded border px-2 py-1">
                            <option value="">All devices</option>
                            {(devices ?? []).map((d) => (
                                <option
                                    key={d.id}
                                    value={d.id}>
                                    {d.label}
                                </option>
                            ))}
                        </select>
                    ) : (
                        <input
                            value={filters.deviceId}
                            onChange={(e) =>
                                setFilter({ deviceId: e.target.value.trim() })
                            }
                            placeholder="Device ID"
                            className="rounded border px-2 py-1"
                        />
                    )}
                </label>
                <label className="flex flex-col gap-1 text-sm">
                    Tender
                    <select
                        value={filters.tenderType}
                        onChange={(e) =>
                            setFilter({
                                tenderType: e.target.value as TenderType | "",
                            })
                        }
                        className="rounded border px-2 py-1">
                        <option value="">All tenders</option>
                        {TENDER_OPTIONS.map((t) => (
                            <option
                                key={t.value}
                                value={t.value}>
                                {t.label}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="flex flex-col gap-1 text-sm">
                    State
                    <select
                        value={filters.state}
                        onChange={(e) =>
                            setFilter({
                                state: e.target.value as OrderState | "",
                            })
                        }
                        className="rounded border px-2 py-1">
                        <option value="">All</option>
                        {STATE_OPTIONS.map((s) => (
                            <option
                                key={s.value}
                                value={s.value}>
                                {s.label}
                            </option>
                        ))}
                    </select>
                </label>
                <label className="flex flex-col gap-1 text-sm">
                    From
                    <input
                        type="date"
                        value={filters.from}
                        onChange={(e) => setFilter({ from: e.target.value })}
                        className="rounded border px-2 py-1"
                    />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                    To
                    <input
                        type="date"
                        value={filters.to}
                        onChange={(e) => setFilter({ to: e.target.value })}
                        className="rounded border px-2 py-1"
                    />
                </label>
            </div>
            {error && (
                <p
                    role="alert"
                    className="text-sm text-red-600">
                    {error}{" "}
                    <button
                        className="underline"
                        onClick={() => {
                            setOrders(null);
                            setCursor(null);
                            setLoadingMore(false);
                            setAttempt((n) => n + 1);
                        }}>
                        Retry
                    </button>
                </p>
            )}
            <table className="w-full text-left text-sm">
                <thead>
                    <tr className="border-b">
                        <th className="p-2">Order</th>
                        <th className="p-2">Time</th>
                        <th className="p-2">Device</th>
                        <th className="p-2">Tender</th>
                        <th className="p-2">Amount</th>
                        <th className="p-2">Tip</th>
                        <th className="p-2">State</th>
                    </tr>
                </thead>
                <tbody>
                    {orders?.map((o) => {
                        const key = physicalOrderKey(o);
                        const tip = extractTipMoney(o);
                        return (
                            <tr
                                key={key}
                                className="border-b">
                                <td className="p-2">
                                    {canOpenOrders ? (
                                        <Link
                                            to={`/orders/${encodeURIComponent(key)}`}
                                            state={{ from: "/transactions" }}
                                            className="underline">
                                            {shortOrderRef(key)}
                                        </Link>
                                    ) : (
                                        shortOrderRef(key)
                                    )}
                                </td>
                                <td className="p-2">
                                    {o.createdAt
                                        ? new Date(o.createdAt).toLocaleString()
                                        : "—"}
                                </td>
                                <td className="p-2">
                                    {formatDeviceLabel(o, deviceNames)}
                                </td>
                                <td className="p-2">
                                    {formatTenderSummary(o.tenders)}
                                </td>
                                <td className="p-2">
                                    {formatMoney(o.totalMoney)}
                                </td>
                                <td className="p-2">
                                    {tip ? formatMoney(tip) : "—"}
                                </td>
                                <td className="p-2">
                                    {formatOrderState(o.state)}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
            {orders === null && !error && <Spinner />}
            {orders?.length === 0 && !error && (
                <p>
                    {hasActiveFilter
                        ? "No physical transactions match these filters."
                        : "No physical transactions yet."}
                </p>
            )}
            {cursor && (
                <div>
                    <Button
                        variant="outline"
                        disabled={loadingMore}
                        onClick={() => void loadMore(cursor)}>
                        {loadingMore ? "Loading…" : "Load more"}
                    </Button>
                </div>
            )}
        </div>
    );
}
