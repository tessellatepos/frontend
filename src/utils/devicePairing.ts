/**
 * Device-side pairing: how a tablet with no login becomes a paired till.
 *
 * The tablet asks for a pairing code and trades it for a device token at
 * once. The token does nothing until an admin approves the code in
 * Settings → Devices, so showing the code on the tablet is the proof that
 * the admin is approving the right screen.
 */

export interface PendingPairing {
    deviceId: string;
    pairingCode: string;
    token: string;
}

type Fetcher = (path: string, init?: RequestInit) => Promise<Response>;

/** A pairing call the backend refused, with a message fit for the screen. */
export class PairingError extends Error {
    readonly status: number;

    constructor(message: string, status: number) {
        super(message);
        this.status = status;
    }
}

function refusal(status: number): PairingError {
    return new PairingError(
        status === 429
            ? "Too many attempts. Wait a few minutes and try again."
            : "Could not start pairing. Check the connection and try again.",
        status,
    );
}

/**
 * Requests a pairing code and exchanges it for a device token.
 * @param fetcher fetch against the backend; must not send a stored token
 * @returns the new device's id, its code to show, and its (inert) token
 * @throws PairingError when the backend refuses either step
 */
export async function startPairing(fetcher: Fetcher): Promise<PendingPairing> {
    const created = await fetcher("/api/v1/config/devices/pair-device/");
    if (!created.ok) throw refusal(created.status);
    const device = (await created.json()) as {
        id: string;
        pairingCode: string;
    };

    const exchanged = await fetcher("/api/v1/auth/device-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            deviceId: device.id,
            pairingCode: device.pairingCode,
        }),
    });
    if (!exchanged.ok) throw refusal(exchanged.status);
    const { token } = (await exchanged.json()) as { token: string };

    return {
        deviceId: device.id,
        pairingCode: device.pairingCode,
        token,
    };
}

/**
 * Whether an admin has approved this device yet. Until then the backend
 * answers 401 for the token; that is "not yet", not an error.
 * @param fetcher raw fetch against the backend (a 401 must not clear the token)
 * @param pairing the pending pairing
 * @returns true once the token is accepted
 */
export async function isApproved(
    fetcher: Fetcher,
    pairing: Pick<PendingPairing, "deviceId" | "token">,
): Promise<boolean> {
    const response = await fetcher(
        `/api/v1/config/devices/${pairing.deviceId}`,
        { headers: { Authorization: `Bearer ${pairing.token}` } },
    );
    return response.ok;
}

/** Groups a pairing code for reading aloud and comparing: "ABCD 1234". */
export function formatPairingCode(code: string): string {
    return code.replace(/(.{4})(?=.)/g, "$1 ");
}

/** Reads a typed code back into what the backend stores. */
export function normalizePairingCode(input: string): string {
    return input.replace(/\s+/g, "").toUpperCase();
}
