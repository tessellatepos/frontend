import { useCallback, useEffect, useState } from "react";
import type { IConfigDevice, Location } from "@tessellatepos/sdk";
import { buttonVariants } from "@/components/ui/button.tsx";
import { useSettingsStore } from "@/stores/settings/useSettingsStore.ts";
import { useAuthStore } from "@/stores/auth/useAuthStore.ts";
import AddDevice from "@/app/settings/pages/devices/addDevice/addDevice.tsx";
import PairSquareTerminal from "@/app/settings/pages/devices/pairSquareTerminal/pairSquareTerminal.tsx";
import AddLocalDevice from "@/app/settings/pages/devices/addLocalDevice/addLocalDevice.tsx";
import { ApproveDeviceDialog } from "./ApproveDeviceDialog.tsx";
import { DeviceCard } from "./DeviceCard.tsx";
import { AdminPinSection } from "./AdminPinSection.tsx";
import {
    DevicesApiError,
    listDevices,
    listLocations,
    removeDevice,
    revokeAccess,
    updateDevice,
    type DevicePatch,
} from "./api.ts";
import { deviceStatus, deviceTitle } from "./format.ts";

/** How often the list refreshes, so a tablet showing a code appears by itself. */
const REFRESH_MS = 5000;

export default function Devices() {
    const { deviceView, setDeviceView } = useSettingsStore();
    const isOwner = useAuthStore((s) => s.user?.role === "owner");
    const [devices, setDevices] = useState<IConfigDevice[]>([]);
    const [locations, setLocations] = useState<Location[]>([]);
    const [error, setError] = useState("");
    // `code` is set when approving from a waiting device's own card.
    const [approving, setApproving] = useState<{ code?: string } | null>(null);

    const refresh = useCallback(
        () =>
            listDevices()
                .then((list) => {
                    setDevices(list);
                    setError("");
                })
                .catch((err: unknown) => {
                    console.error("Devices fetch error", err);
                    setError(
                        err instanceof Error
                            ? err.message
                            : "Failed to load devices.",
                    );
                }),
        [],
    );

    useEffect(() => {
        listLocations()
            .then(setLocations)
            .catch((err) => console.error("Failed to fetch locations", err));
    }, []);

    // Reload on returning to the list, then keep it fresh while it shows.
    useEffect(() => {
        if (deviceView !== "list" && deviceView !== undefined) return;
        void refresh();
        const timer = setInterval(() => void refresh(), REFRESH_MS);
        return () => clearInterval(timer);
    }, [deviceView, refresh]);

    /** Runs a change, then reloads; failures are shown above the list. */
    async function change(action: () => Promise<unknown>) {
        try {
            await action();
            setError("");
        } catch (err) {
            setError(
                err instanceof DevicesApiError
                    ? err.message
                    : "Could not reach the server. Try again.",
            );
        }
        await refresh();
    }

    const patch = (device: IConfigDevice, changes: DevicePatch) =>
        change(() => updateDevice(device.id, changes));

    const revoke = (device: IConfigDevice) => {
        if (
            window.confirm(
                `Revoke access for ${deviceTitle(device)}? It will have to be paired again to sell.`,
            )
        ) {
            void change(() => revokeAccess(device.id));
        }
    };

    const remove = (device: IConfigDevice) => {
        const waiting = ["pending", "terminal-pending"].includes(
            deviceStatus(device),
        );
        if (
            waiting ||
            window.confirm(
                `Remove ${deviceTitle(device)}? Its access ends immediately.`,
            )
        ) {
            void change(() => removeDevice(device.id));
        }
    };

    if (deviceView == "list" || deviceView == undefined) {
        const waiting = devices.filter((d) =>
            ["pending", "terminal-pending"].includes(deviceStatus(d)),
        );
        const active = devices.filter((d) => !waiting.includes(d));
        const card = (device: IConfigDevice) => (
            <DeviceCard
                key={device.id}
                device={device}
                locations={locations}
                onApprove={(code) => setApproving({ code })}
                onSetLocation={(id) =>
                    void patch(device, { squareLocation: id || null })
                }
                onSetCustomerFacing={(value) =>
                    void patch(device, { customerFacing: value })
                }
                onRevoke={() => revoke(device)}
                onRemove={() => remove(device)}
            />
        );

        return (
            <div className="flex h-full w-full flex-col gap-5 p-5">
                <div>
                    <h1 className="text-2xl">Devices</h1>
                    <p className="text-sm text-gray-500">
                        A paired device opens the storefront without anyone
                        signing in. To pair a tablet, open <code>/pair</code> on
                        it and approve the code it shows.
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <button
                        className={buttonVariants()}
                        onClick={() => setApproving({})}>
                        Approve a device
                    </button>
                    <button
                        className={buttonVariants({ variant: "outline" })}
                        onClick={() => setDeviceView("add")}>
                        Pair a phone
                    </button>
                    <button
                        className={buttonVariants({ variant: "outline" })}
                        onClick={() => setDeviceView("pair-terminal")}>
                        Pair Square Terminal
                    </button>
                    {isOwner && (
                        <button
                            className={buttonVariants({ variant: "outline" })}
                            onClick={() => setDeviceView("add-local")}>
                            Add local till
                        </button>
                    )}
                </div>
                {error && (
                    <div
                        role="alert"
                        className="rounded bg-red-100 p-3 text-red-700">
                        {error}
                    </div>
                )}
                {waiting.length > 0 && (
                    <section className="flex flex-col gap-2">
                        <h2 className="text-lg">Waiting</h2>
                        <ul className="flex flex-col gap-2">
                            {waiting.map(card)}
                        </ul>
                    </section>
                )}
                <section className="flex flex-col gap-2">
                    <h2 className="text-lg">Paired devices</h2>
                    {active.length === 0 ? (
                        <p className="text-sm text-gray-500">No devices yet.</p>
                    ) : (
                        <ul className="flex flex-col gap-2">
                            {active.map(card)}
                        </ul>
                    )}
                </section>
                {isOwner && <AdminPinSection />}
                <ApproveDeviceDialog
                    open={approving !== null}
                    code={approving?.code}
                    locations={locations}
                    onClose={() => setApproving(null)}
                    onApproved={() => void refresh()}
                />
            </div>
        );
    }

    if (deviceView == "add") {
        return (
            <div className={`flex p-5 w-full`}>
                <AddDevice />
            </div>
        );
    }

    if (deviceView == "pair-terminal") {
        return (
            <div className={`flex p-5 w-full`}>
                <PairSquareTerminal />
            </div>
        );
    }

    if (deviceView == "add-local") {
        return (
            <div className={`flex p-5 w-full`}>
                <AddLocalDevice />
            </div>
        );
    }
}
