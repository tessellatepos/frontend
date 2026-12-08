/** Pure helpers for the devices screen. */

interface DeviceLike {
    id: string;
    deviceType: string | null;
    deviceHardwareId: string | null;
    pairedAt: string | Date | null;
    pairingCode: string | null;
    squareDeviceId: string | null;
    squareDeviceCodeId: string | null;
}

/**
 * Where a device is in its life:
 *  - local: a till in a staff browser, never paired
 *  - pending: shows a code that nobody approved yet
 *  - terminal-pending: a Square terminal waiting for its code to be entered
 *  - paired: approved and usable
 */
export type DeviceStatus = "local" | "pending" | "terminal-pending" | "paired";

export function deviceStatus(device: DeviceLike): DeviceStatus {
    if (device.deviceType === "LOCAL") return "local";
    if (device.pairedAt) return "paired";
    if (device.squareDeviceCodeId && !device.squareDeviceId) {
        return "terminal-pending";
    }
    return "pending";
}

const TYPE_LABELS: Record<string, string> = {
    LOCAL: "Local till",
    TERMINAL: "Square Terminal",
    MOBILE_READER: "Mobile reader",
};

/** What to call a device: its name, else its kind, else a short id. */
export function deviceTitle(device: DeviceLike): string {
    return (
        device.deviceHardwareId?.trim() ||
        (device.deviceType && TYPE_LABELS[device.deviceType]) ||
        `Device ${device.id.slice(0, 8)}`
    );
}

/** "just now", "5 min ago", "3 h ago" or a date, for how long a code has waited. */
export function waitingFor(since: string | Date, now = Date.now()): string {
    const minutes = Math.floor((now - new Date(since).getTime()) / 60_000);
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes} min ago`;
    if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
    return new Date(since).toLocaleDateString();
}

/** The PIN that unlocks settings on a device: exactly 4 digits. */
export const ADMIN_PIN_LENGTH = 4;

export function isValidAdminPin(pin: string): boolean {
    return new RegExp(`^\\d{${ADMIN_PIN_LENGTH}}$`).test(pin);
}
