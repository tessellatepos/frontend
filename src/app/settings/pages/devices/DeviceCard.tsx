import type { IConfigDevice, Location } from "@tessellatepos/sdk";
import { buttonVariants } from "@/components/ui/button.tsx";
import { formatPairingCode } from "@/utils/devicePairing.ts";
import { deviceStatus, deviceTitle, waitingFor } from "./format.ts";

interface Props {
    device: IConfigDevice;
    locations: Location[];
    onApprove: (code: string) => void;
    onSetLocation: (locationId: string) => void;
    onSetCustomerFacing: (value: boolean) => void;
    onRevoke: () => void;
    onRemove: () => void;
}

function Badge({ children }: { children: string }) {
    return (
        <span className="rounded bg-gray-200 px-2 py-0.5 text-xs text-gray-800">
            {children}
        </span>
    );
}

/** One device: its state, and what an admin can do with it. */
export function DeviceCard({
    device,
    locations,
    onApprove,
    onSetLocation,
    onSetCustomerFacing,
    onRevoke,
    onRemove,
}: Props) {
    const status = deviceStatus(device);
    const title = deviceTitle(device);

    if (status === "pending" || status === "terminal-pending") {
        return (
            <li className="flex flex-wrap items-center gap-4 rounded border border-dashed p-4">
                <div className="flex-1">
                    <p className="font-medium">
                        {status === "pending"
                            ? "Waiting for approval"
                            : "Waiting for the terminal"}
                    </p>
                    {device.pairingCode && status === "pending" && (
                        <p className="font-mono text-2xl tracking-widest">
                            {formatPairingCode(device.pairingCode)}
                        </p>
                    )}
                    {device.codeCreatedAt && (
                        <p className="text-xs text-gray-500">
                            Asked {waitingFor(device.codeCreatedAt)}
                        </p>
                    )}
                </div>
                {status === "pending" && device.pairingCode && (
                    <button
                        className={buttonVariants()}
                        onClick={() => onApprove(device.pairingCode!)}>
                        Approve
                    </button>
                )}
                <button
                    className={buttonVariants({ variant: "outline" })}
                    onClick={onRemove}>
                    Remove
                </button>
            </li>
        );
    }

    const isLocal = status === "local";
    return (
        <li className="flex flex-col gap-3 rounded border p-4">
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-medium">{title}</h3>
                {isLocal && <Badge>Local till</Badge>}
                {device.deviceType && !isLocal && (
                    <Badge>
                        {device.deviceType === "TERMINAL"
                            ? "Square Terminal"
                            : "Mobile reader"}
                    </Badge>
                )}
                {device.customerFacing && <Badge>Customer-facing</Badge>}
            </div>
            <p className="text-xs text-gray-500">
                {isLocal
                    ? "Runs in a staff browser on the staff login."
                    : `Paired ${new Date(device.pairedAt!).toLocaleString()}`}
                {` · Created ${new Date(device.createdAt).toLocaleString()}`}
                {!isLocal && device.squareDeviceId
                    ? ` · Square device ${device.squareDeviceId}`
                    : ""}
            </p>
            <div className="flex flex-wrap items-end gap-4">
                <label className="flex flex-col gap-1 text-sm">
                    Location
                    <select
                        className="h-9 rounded-md border px-2"
                        value={device.squareLocation ?? ""}
                        onChange={(e) => onSetLocation(e.target.value)}>
                        <option value="">Use deployment default</option>
                        {locations.map((location) => (
                            <option
                                key={location.id}
                                value={location.id}>
                                {location.name}
                            </option>
                        ))}
                    </select>
                </label>
                {!isLocal && (
                    <label className="flex items-center gap-2 pb-2 text-sm">
                        <input
                            type="checkbox"
                            checked={device.customerFacing}
                            onChange={(e) =>
                                onSetCustomerFacing(e.target.checked)
                            }
                        />
                        Customer-facing
                    </label>
                )}
            </div>
            <div className="flex flex-wrap gap-2">
                <a
                    className={buttonVariants({
                        variant: "outline",
                        size: "sm",
                    })}
                    href={`/storefront/${device.id}`}
                    target="_blank"
                    rel="noopener noreferrer">
                    Open storefront
                </a>
                {!isLocal && (
                    <button
                        className={buttonVariants({
                            variant: "outline",
                            size: "sm",
                        })}
                        onClick={onRevoke}>
                        Revoke access
                    </button>
                )}
                <button
                    className={buttonVariants({
                        variant: "destructive",
                        size: "sm",
                    })}
                    onClick={onRemove}>
                    Remove
                </button>
            </div>
        </li>
    );
}
