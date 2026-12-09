import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
    PairingError,
    formatPairingCode,
    isApproved,
    normalizePairingCode,
    startPairing,
} from "./devicePairing.ts";

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status });

describe("startPairing", () => {
    it("requests a code, then exchanges it for a token", async () => {
        const calls: string[] = [];
        const pairing = await startPairing((path, init) => {
            calls.push(`${init?.method ?? "GET"} ${path}`);
            return Promise.resolve(
                path.endsWith("/pair-device/")
                    ? json({ id: "dev1", pairing_code: "ABCD1234" })
                    : json({ token: "tsd_x", deviceId: "dev1" }),
            );
        });
        assert.deepEqual(pairing, {
            deviceId: "dev1",
            pairingCode: "ABCD1234",
            token: "tsd_x",
        });
        assert.deepEqual(calls, [
            "GET /api/v1/config/devices/pair-device/",
            "POST /api/v1/auth/device-token",
        ]);
    });

    it("sends the code it was given in the exchange", async () => {
        let body = "";
        await startPairing((path, init) => {
            if (init?.body) body = String(init.body);
            return Promise.resolve(
                path.endsWith("/pair-device/")
                    ? json({ id: "dev1", pairing_code: "ABCD1234" })
                    : json({ token: "tsd_x" }),
            );
        });
        assert.deepEqual(JSON.parse(body), {
            deviceId: "dev1",
            pairingCode: "ABCD1234",
        });
    });

    it("explains a rate limit and reports any other refusal generally", async () => {
        await assert.rejects(
            startPairing(() => Promise.resolve(json({}, 429))),
            (err: PairingError) =>
                err.status === 429 && /Too many attempts/.test(err.message),
        );
        await assert.rejects(
            startPairing(() => Promise.resolve(json({}, 500))),
            (err: PairingError) =>
                err.status === 500 &&
                /Could not start pairing/.test(err.message),
        );
    });

    it("stops when the exchange is refused", async () => {
        await assert.rejects(
            startPairing((path) =>
                Promise.resolve(
                    path.endsWith("/pair-device/")
                        ? json({ id: "dev1", pairing_code: "ABCD1234" })
                        : json({}, 401),
                ),
            ),
            PairingError,
        );
    });
});

describe("isApproved", () => {
    it("is false while the token is still rejected", async () => {
        assert.equal(
            await isApproved(() => Promise.resolve(json({}, 401)), {
                deviceId: "dev1",
                token: "tsd_x",
            }),
            false,
        );
    });

    it("is true once the backend accepts the token, and sends it as a bearer", async () => {
        let auth: string | null = null;
        const ok = await isApproved(
            (_path, init) => {
                auth = new Headers(init?.headers).get("authorization");
                return Promise.resolve(json({ id: "dev1" }));
            },
            { deviceId: "dev1", token: "tsd_x" },
        );
        assert.equal(ok, true);
        assert.equal(auth, "Bearer tsd_x");
    });
});

describe("pairing code text", () => {
    it("groups a code for reading", () => {
        assert.equal(formatPairingCode("ABCD1234"), "ABCD 1234");
    });

    it("reads a typed code back, ignoring case and spaces", () => {
        assert.equal(normalizePairingCode(" abcd 1234 "), "ABCD1234");
    });
});
