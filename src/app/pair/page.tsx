import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useSettingsStore } from "@/stores/settings/useSettingsStore.ts";
import {
    getDeviceToken,
    getStoredDeviceId,
    setDeviceToken,
    setStoredDeviceId,
} from "@/utils/apiFetch.ts";
import {
    PairingError,
    formatPairingCode,
    isApproved,
    startPairing,
    type PendingPairing,
} from "@/utils/devicePairing.ts";
import { Spinner } from "@/components/ui/spinner.tsx";
import { buttonVariants } from "@/components/ui/button.tsx";

const POLL_MS = 2000;

/**
 * `/pair`: turns a browser with no login into a paired till. It shows a code
 * for an admin to approve under Settings → Devices, then opens the storefront
 * on its own. The token is only kept once approved, so a reload while waiting
 * simply asks for a new code.
 */
export default function Pair() {
    const navigate = useNavigate();
    const backendUrl = useSettingsStore((s) => s.backendUrl);
    const [pairing, setPairing] = useState<PendingPairing | null>(null);
    const [error, setError] = useState("");
    const started = useRef(false);

    // Raw fetch on purpose: apiFetch would drop the token on the 401 that
    // means "not approved yet".
    const raw = useCallback(
        (path: string, init: RequestInit = {}) =>
            fetch(`${backendUrl}${path}`, { ...init, credentials: "include" }),
        [backendUrl],
    );

    const begin = useCallback(async () => {
        setError("");
        setPairing(null);
        try {
            setPairing(await startPairing(raw));
        } catch (err) {
            setError(
                err instanceof PairingError
                    ? err.message
                    : "Could not reach the server. Try again.",
            );
        }
    }, [raw]);

    // An already-paired browser has nothing to do here.
    const knownDeviceId = getDeviceToken() && getStoredDeviceId();
    useEffect(() => {
        if (knownDeviceId) {
            void navigate(`/storefront/${knownDeviceId}`, { replace: true });
        } else if (!started.current) {
            started.current = true;
            void begin();
        }
    }, [knownDeviceId, begin, navigate]);

    useEffect(() => {
        if (!pairing) return;
        const poll = setInterval(() => {
            isApproved(raw, pairing)
                .then((approved) => {
                    if (!approved) return;
                    clearInterval(poll);
                    setDeviceToken(pairing.token);
                    setStoredDeviceId(pairing.deviceId);
                    void navigate(`/storefront/${pairing.deviceId}`, {
                        replace: true,
                    });
                })
                .catch(() => {
                    // Transient network error; try again next tick.
                });
        }, POLL_MS);
        return () => clearInterval(poll);
    }, [pairing, raw, navigate]);

    return (
        <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 p-5 text-center">
            <h1 className="text-3xl">Set up this device</h1>
            {error ? (
                <>
                    <p
                        role="alert"
                        className="text-red-600">
                        {error}
                    </p>
                    <button
                        className={buttonVariants({ className: "mx-auto" })}
                        onClick={() => void begin()}>
                        Try again
                    </button>
                </>
            ) : pairing ? (
                <>
                    <p>
                        On a signed-in device, open{" "}
                        <strong>Settings → Devices</strong>, choose{" "}
                        <strong>Approve a device</strong> and enter this code.
                    </p>
                    <p
                        aria-label={`Pairing code ${pairing.pairingCode.split("").join(" ")}`}
                        className="font-mono text-5xl tracking-widest">
                        {formatPairingCode(pairing.pairingCode)}
                    </p>
                    <p
                        className="flex items-center justify-center gap-2 text-sm text-gray-500"
                        role="status">
                        <Spinner /> Waiting for approval
                    </p>
                    <button
                        className={buttonVariants({
                            variant: "outline",
                            className: "mx-auto",
                        })}
                        onClick={() => void begin()}>
                        Get a new code
                    </button>
                </>
            ) : (
                <div className="flex justify-center">
                    <Spinner />
                </div>
            )}
            <Link
                to="/login"
                className="text-sm text-blue-600 underline">
                Staff? Sign in instead
            </Link>
        </main>
    );
}
