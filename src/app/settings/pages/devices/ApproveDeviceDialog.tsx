import { type FormEvent, useState } from "react";
import type { Location } from "@tessellatepos/sdk";
import { buttonVariants } from "@/components/ui/button.tsx";
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog.tsx";
import { FormField } from "@/components/FormField.tsx";
import { normalizePairingCode } from "@/utils/devicePairing.ts";
import { approveDevice, DevicesApiError } from "./api.ts";

interface Props {
    open: boolean;
    /** Code to start with, when approving from a waiting device's card. */
    code?: string;
    locations: Location[];
    onClose: () => void;
    onApproved: () => void;
}

/** Approves the device that is showing a pairing code. */
export function ApproveDeviceDialog({
    open,
    code,
    locations,
    onClose,
    onApproved,
}: Props) {
    return (
        <Dialog
            open={open}
            onOpenChange={(next) => !next && onClose()}>
            <DialogContent>
                {/* Remounts on each open so the form starts fresh. */}
                {open && (
                    <ApproveForm
                        code={code}
                        locations={locations}
                        onClose={onClose}
                        onApproved={onApproved}
                    />
                )}
            </DialogContent>
        </Dialog>
    );
}

function ApproveForm({
    code: initialCode = "",
    locations,
    onClose,
    onApproved,
}: Omit<Props, "open">) {
    const [code, setCode] = useState(initialCode);
    const [name, setName] = useState("");
    const [locationId, setLocationId] = useState("");
    const [customerFacing, setCustomerFacing] = useState(false);
    const [error, setError] = useState("");
    const [busy, setBusy] = useState(false);

    async function submit(event: FormEvent) {
        event.preventDefault();
        setBusy(true);
        setError("");
        try {
            await approveDevice(normalizePairingCode(code), {
                name: name.trim(),
                customerFacing,
                locationId,
            });
            onApproved();
            onClose();
        } catch (err) {
            setError(
                err instanceof DevicesApiError
                    ? err.message
                    : "Could not reach the server. Try again.",
            );
        } finally {
            setBusy(false);
        }
    }

    return (
        <form
            onSubmit={(e) => void submit(e)}
            className="flex flex-col gap-4">
            <DialogHeader>
                <DialogTitle>Approve a device</DialogTitle>
                <DialogDescription>
                    Enter the code shown on the device. Approving gives that
                    screen access to the storefront without a login.
                </DialogDescription>
            </DialogHeader>
            <FormField
                label="Code on the device"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                className="font-mono tracking-widest"
                required
            />
            <FormField
                label="Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                hint="For you, e.g. Front counter iPad."
                required
            />
            <div className="flex flex-col gap-1">
                <label
                    htmlFor="approve-location"
                    className="text-sm font-medium">
                    Location
                </label>
                <select
                    id="approve-location"
                    className="h-9 rounded-md border px-2"
                    value={locationId}
                    onChange={(e) => setLocationId(e.target.value)}>
                    <option value="">Use deployment default</option>
                    {locations.map((location) => (
                        <option
                            key={location.id}
                            value={location.id}>
                            {location.name}
                        </option>
                    ))}
                </select>
            </div>
            <label className="flex items-start gap-2 text-sm">
                <input
                    type="checkbox"
                    className="mt-1"
                    checked={customerFacing}
                    onChange={(e) => setCustomerFacing(e.target.checked)}
                />
                <span>
                    Customer-facing
                    <span className="block text-xs text-gray-500">
                        For screens customers can reach. It can sell, but
                        can&apos;t read or change customer records.
                    </span>
                </span>
            </label>
            {error && (
                <p
                    role="alert"
                    className="text-sm text-red-600">
                    {error}
                </p>
            )}
            <DialogFooter>
                <button
                    type="button"
                    className={buttonVariants({ variant: "outline" })}
                    onClick={onClose}>
                    Cancel
                </button>
                <button
                    type="submit"
                    disabled={busy}
                    className={buttonVariants()}>
                    {busy ? "Approving…" : "Approve"}
                </button>
            </DialogFooter>
        </form>
    );
}
