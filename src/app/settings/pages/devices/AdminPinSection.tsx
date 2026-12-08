import { type FormEvent, useEffect, useState } from "react";
import { buttonVariants } from "@/components/ui/button.tsx";
import { FormField } from "@/components/FormField.tsx";
import { clearAdminPin, getAdminPinStatus, setAdminPin } from "./api.ts";
import { ADMIN_PIN_LENGTH, isValidAdminPin } from "./format.ts";

/**
 * Owner-only. The PIN guards the settings screen of paired phones and tablets
 * (press and hold a corner of the till). It is checked on the server, so the
 * device never holds it, and it is write-only: it can be replaced or removed
 * here but never read back.
 */
export function AdminPinSection() {
    const [configured, setConfigured] = useState<boolean | null>(null);
    const [pin, setPin] = useState("");
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        getAdminPinStatus()
            .then(setConfigured)
            .catch((err) => {
                console.error("Failed to read the PIN status", err);
                setError("Could not read the PIN status.");
            });
    }, []);

    const run = async (action: () => Promise<void>, done: string) => {
        setBusy(true);
        setError("");
        setMessage("");
        try {
            await action();
            setMessage(done);
        } catch (err) {
            console.error("Admin PIN change failed", err);
            setError("That didn't save. Try again.");
        } finally {
            setBusy(false);
        }
    };

    const save = (event: FormEvent) => {
        event.preventDefault();
        if (!isValidAdminPin(pin)) {
            setError(`The PIN must be exactly ${ADMIN_PIN_LENGTH} digits.`);
            return;
        }
        void run(async () => {
            await setAdminPin(pin);
            setConfigured(true);
            setPin("");
        }, "PIN saved.");
    };

    return (
        <section
            aria-labelledby="admin-pin-heading"
            className="flex max-w-md flex-col gap-2">
            <h2
                id="admin-pin-heading"
                className="text-lg">
                Device settings PIN
            </h2>
            <p className="text-sm text-gray-500">
                Staff enter this PIN to open settings on a paired phone or
                tablet.{" "}
                {configured === false &&
                    "None is set, so settings can't be opened on devices yet."}
            </p>
            <form
                onSubmit={save}
                className="flex flex-col gap-2">
                <FormField
                    label={configured ? "New PIN" : "PIN"}
                    type="password"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={ADMIN_PIN_LENGTH}
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                />
                <div className="flex gap-2">
                    <button
                        type="submit"
                        disabled={busy || pin.length === 0}
                        className={buttonVariants()}>
                        {configured ? "Change PIN" : "Set PIN"}
                    </button>
                    {configured && (
                        <button
                            type="button"
                            disabled={busy}
                            className={buttonVariants({ variant: "outline" })}
                            onClick={() =>
                                void run(async () => {
                                    await clearAdminPin();
                                    setConfigured(false);
                                }, "PIN removed.")
                            }>
                            Remove PIN
                        </button>
                    )}
                </div>
            </form>
            {error && (
                <p
                    role="alert"
                    className="text-sm text-red-600">
                    {error}
                </p>
            )}
            {message && (
                <p
                    role="status"
                    className="text-sm text-green-700">
                    {message}
                </p>
            )}
        </section>
    );
}
