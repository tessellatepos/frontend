import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    deviceStatus,
    deviceTitle,
    isValidAdminPin,
    waitingFor,
} from "./format.ts";

const base = {
    id: "abcdef123456",
    deviceType: null,
    deviceHardwareId: null,
    pairedAt: null,
    pairingCode: null,
    squareDeviceId: null,
    squareDeviceCodeId: null,
};

describe("deviceStatus", () => {
    it("calls a LOCAL device local even though it is never paired", () => {
        assert.equal(deviceStatus({ ...base, deviceType: "LOCAL" }), "local");
    });

    it("is pending until pairedAt is set", () => {
        assert.equal(
            deviceStatus({ ...base, pairingCode: "ABCD1234" }),
            "pending",
        );
        assert.equal(
            deviceStatus({ ...base, pairedAt: "2026-11-17T10:00:00Z" }),
            "paired",
        );
    });

    it("tells a terminal waiting for its Square code from a tablet waiting for approval", () => {
        assert.equal(
            deviceStatus({ ...base, squareDeviceCodeId: "dc1" }),
            "terminal-pending",
        );
        assert.equal(
            deviceStatus({
                ...base,
                squareDeviceCodeId: "dc1",
                squareDeviceId: "sq1",
            }),
            "pending",
        );
    });
});

describe("deviceTitle", () => {
    it("prefers the name, then the kind, then a short id", () => {
        assert.equal(
            deviceTitle({ ...base, deviceHardwareId: " Front iPad " }),
            "Front iPad",
        );
        assert.equal(
            deviceTitle({ ...base, deviceType: "TERMINAL" }),
            "Square Terminal",
        );
        assert.equal(deviceTitle(base), "Device abcdef12");
    });
});

describe("waitingFor", () => {
    const now = Date.parse("2026-11-17T12:00:00Z");
    it("reads in minutes, then hours", () => {
        assert.equal(waitingFor("2026-11-17T11:59:40Z", now), "just now");
        assert.equal(waitingFor("2026-11-17T11:55:00Z", now), "5 min ago");
        assert.equal(waitingFor("2026-11-17T09:00:00Z", now), "3 h ago");
    });
});

describe("isValidAdminPin", () => {
    it("accepts exactly four digits", () => {
        assert.equal(isValidAdminPin("0482"), true);
    });

    it("rejects other lengths, letters and blanks", () => {
        for (const pin of ["", "123", "12345", "12a4", " 123", "１２３４"]) {
            assert.equal(isValidAdminPin(pin), false, pin);
        }
    });
});
