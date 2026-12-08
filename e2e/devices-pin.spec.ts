import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { E2E } from "./env.ts";
import {
    anonymousRequest,
    createPendingDevice,
    ownerRequest,
    pairDevice,
    removePairedDevices,
} from "./helpers/eb.ts";

/**
 * Devices and the settings PIN. Every test starts from "no PIN, no paired
 * devices" and leaves it that way, so they can run in any order.
 *
 * The pairing endpoints are rate-limited per IP (20 new codes per 15 min), so
 * these tests ask for as few codes as they can: setup that is not the subject
 * of the test pairs through one shared helper and the API.
 */

test.afterEach(async ({ api }) => {
    await api.setAdminPin(null);
    await removePairedDevices(api.http);
});

const statusUrl = "/api/v1/config/settings/admin-pin";
const verifyPinUrl = (deviceId: string) =>
    `/api/v1/config/devices/${deviceId}/verify-pin`;

function bearer(token: string) {
    return { Authorization: `Bearer ${token}` };
}

/** A browser with no login asks for a code on /pair; returns it as typed. */
async function openPairPage(page: Page) {
    await page.goto("/pair");
    await expect(
        page.getByRole("heading", { name: "Set up this device" }),
    ).toBeVisible();
    await expect(page.getByText("Waiting for approval")).toBeVisible();
    const label = await page
        .locator('[aria-label^="Pairing code "]')
        .getAttribute("aria-label");
    if (!label) throw new Error("Pairing code was not rendered");
    return label.slice("Pairing code ".length).replaceAll(" ", "");
}

async function openDevices(page: Page) {
    await page.goto("/settings?tab=devices");
    await expect(
        page.getByRole("heading", { name: "Devices", exact: true }),
    ).toBeVisible();
}

test.describe("device settings PIN", () => {
    test("[PIN-1, PIN-2, PIN-3, PIN-4] set, change and clear the PIN, checked from a paired device", async ({
        api,
        page,
    }) => {
        const owner = await ownerRequest();
        const device = await pairDevice(owner, `E-B pin ${Date.now()}`);
        const check = async (pin: string) =>
            (
                await owner.post(verifyPinUrl(device.id), {
                    headers: bearer(device.token),
                    data: { pin },
                })
            ).json();

        await openDevices(page);
        await expect(
            page.getByText(
                "None is set, so settings can't be opened on devices yet.",
            ),
        ).toBeVisible();

        // PIN-2: exactly four digits.
        await page.getByRole("textbox", { name: "PIN" }).fill("123");
        await page.getByRole("button", { name: "Set PIN" }).click();
        await expect(page.getByRole("alert")).toContainText(
            "The PIN must be exactly 4 digits.",
        );
        expect(await (await api.http.get(statusUrl)).json()).toMatchObject({
            configured: false,
        });

        // PIN-1: set.
        await page.getByRole("textbox", { name: "PIN" }).fill("1234");
        await page.getByRole("button", { name: "Set PIN" }).click();
        await expect(page.getByRole("status")).toHaveText("PIN saved.");
        expect(await (await api.http.get(statusUrl)).json()).toMatchObject({
            configured: true,
            length: 4,
        });
        expect(await check("1234")).toMatchObject({
            valid: true,
            configured: true,
        });

        // PIN-3: change. The old PIN stops working, the new one works.
        await page.getByRole("textbox", { name: "New PIN" }).fill("5678");
        await page.getByRole("button", { name: "Change PIN" }).click();
        await expect(page.getByRole("status")).toHaveText("PIN saved.");
        expect(await check("1234")).toMatchObject({ valid: false });
        expect(await check("5678")).toMatchObject({
            valid: true,
            configured: true,
        });

        // PIN-4: remove.
        await page.getByRole("button", { name: "Remove PIN" }).click();
        await expect(page.getByRole("status")).toHaveText("PIN removed.");
        expect(await (await api.http.get(statusUrl)).json()).toMatchObject({
            configured: false,
        });
        expect(await check("5678")).toMatchObject({
            valid: false,
            configured: false,
        });
        await owner.dispose();
    });

    test("[PIN-5] a device checks the PIN: right, wrong, unset, malformed, someone else's", async ({
        api,
    }) => {
        const owner = await ownerRequest();
        const mine = await pairDevice(owner, `E-B pin-a ${Date.now()}`);
        const other = await pairDevice(owner, `E-B pin-b ${Date.now()}`);
        const post = (
            id: string,
            token: string,
            pin: unknown,
        ): Promise<{ status: number; body: unknown }> =>
            owner
                .post(verifyPinUrl(id), {
                    headers: token ? bearer(token) : {},
                    data: { pin },
                })
                .then(async (res) => ({
                    status: res.status(),
                    body: await res.json().catch(() => null),
                }));

        // Nothing set: not an error, just "not configured".
        expect(await post(mine.id, mine.token, "1234")).toEqual({
            status: 200,
            body: { valid: false, configured: false },
        });

        await api.setAdminPin("1234");
        // The PIN check answers 200 with `valid` rather than failing the
        // request (FLOWS.md said 403 for a wrong PIN; the code and the mobile
        // client both use 200 + valid:false).
        expect(await post(mine.id, mine.token, "1234")).toEqual({
            status: 200,
            body: { valid: true, configured: true },
        });
        expect(await post(mine.id, mine.token, "9999")).toEqual({
            status: 200,
            body: { valid: false, configured: true },
        });
        // Malformed PINs are refused before they are compared.
        for (const bad of ["12", "12345", "abcd", 1234, null]) {
            expect((await post(mine.id, mine.token, bad)).status).toBe(400);
        }
        // Only the device itself may ask, and only with its token.
        expect((await post(other.id, mine.token, "1234")).status).toBe(403);
        const visitor = await anonymousRequest();
        const unsigned = await visitor.post(verifyPinUrl(mine.id), {
            data: { pin: "1234" },
        });
        expect(unsigned.status()).toBe(401);
        await visitor.dispose();
        await owner.dispose();
    });

    test("[PIN-5] five wrong guesses lock the device out, even for the right PIN", async ({
        api,
    }) => {
        const owner = await ownerRequest();
        const device = await pairDevice(owner, `E-B pin-lock ${Date.now()}`);
        await api.setAdminPin("1234");
        const guess = (pin: string) =>
            owner.post(verifyPinUrl(device.id), {
                headers: bearer(device.token),
                data: { pin },
            });

        for (let attempt = 1; attempt <= 5; attempt++) {
            const wrong = await guess("0000");
            expect(wrong.status(), `wrong guess ${attempt}`).toBe(200);
        }
        const locked = await guess("1234");
        expect(locked.status()).toBe(429);
        expect(Number(locked.headers()["retry-after"])).toBeGreaterThan(0);
        await owner.dispose();
    });
});

test.describe("pairing a device", () => {
    test("[DEV-1, DEV-2, DEV-3, DEV-7, DEV-8, DEV-9, DEV-10] pair a tablet from /pair, approve it, set its location and flags, open its storefront", async ({
        api,
        browser,
        page,
    }) => {
        const deviceName = `E-B till ${Date.now()}`;
        const tablet = await browser.newContext({
            baseURL: E2E.baseURL,
            storageState: { cookies: [], origins: [] },
        });
        const pairPage = await tablet.newPage();
        const code = await openPairPage(pairPage);

        // DEV-1: the waiting device shows up with its code.
        await openDevices(page);
        const waiting = page
            .getByRole("listitem")
            .filter({ hasText: "Waiting for approval" })
            .filter({ hasText: code.slice(0, 3) });
        await expect(waiting).toBeVisible();

        // DEV-3: a code that is not waiting is refused with a reason.
        await page.getByRole("button", { name: "Approve a device" }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByLabel("Code on the device").fill("wrong-code");
        await dialog.getByLabel("Name").fill("E-B Invalid attempt");
        await dialog.getByRole("button", { name: "Approve" }).click();
        await expect(dialog.getByRole("alert")).toContainText(
            "That code isn't waiting for approval.",
        );

        // DEV-2: the right code, a name, customer-facing.
        await dialog.getByLabel("Code on the device").fill(code);
        await dialog.getByLabel("Name").fill(deviceName);
        await dialog.getByLabel("Customer-facing").check();
        await dialog.getByRole("button", { name: "Approve" }).click();

        const card = page.getByRole("listitem").filter({ hasText: deviceName });
        await expect(card).toBeVisible();
        await expect(card.getByLabel("Customer-facing")).toBeChecked();
        // The tablet noticed on its own and moved to the storefront.
        await expect(pairPage).toHaveURL(/\/storefront\/[^/]+$/);
        const deviceId = new URL(pairPage.url()).pathname.split("/").at(-1)!;
        expect(
            await pairPage.evaluate(() =>
                localStorage.getItem("tessellate.deviceToken"),
            ),
        ).toBeTruthy();

        // DEV-8: pick a location; it is stored.
        const locations = (await (
            await api.http.get("/api/v1/locations")
        ).json()) as Array<{ id: string; name: string }>;
        expect(locations.length).toBeGreaterThan(0);
        await card.getByLabel("Location").selectOption(locations[0].id);
        await expect(card.getByLabel("Location")).toHaveValue(locations[0].id);
        await expect
            .poll(async () => {
                const mine = (await api.devices()).find(
                    (d) => d.id === deviceId,
                );
                return mine?.squareLocation;
            })
            .toBe(locations[0].id);

        // Customer-facing can be switched off again (DEV-9).
        await card.getByLabel("Customer-facing").click();
        await expect(card.getByLabel("Customer-facing")).not.toBeChecked();
        await expect
            .poll(async () => {
                const mine = (await api.devices()).find(
                    (d) => d.id === deviceId,
                ) as unknown as { customerFacing: boolean };
                return mine.customerFacing;
            })
            .toBe(false);

        // DEV-10: the storefront link opens that device's storefront.
        const [storefront] = await Promise.all([
            page.context().waitForEvent("page"),
            card.getByRole("link", { name: "Open storefront" }).click(),
        ]);
        await expect(storefront).toHaveURL(
            new RegExp(`/storefront/${deviceId}$`),
        );
        await storefront.close();
        await tablet.close();
    });

    test("[DEV-3] 'Get a new code' shows a different code and leaves the old device waiting", async ({
        api,
        browser,
        page,
    }) => {
        const tablet = await browser.newContext({
            baseURL: E2E.baseURL,
            storageState: { cookies: [], origins: [] },
        });
        const pairPage = await tablet.newPage();
        const first = await openPairPage(pairPage);
        await pairPage.getByRole("button", { name: "Get a new code" }).click();
        await expect
            .poll(async () =>
                pairPage
                    .locator('[aria-label^="Pairing code "]')
                    .getAttribute("aria-label"),
            )
            .not.toBe(`Pairing code ${first.split("").join(" ")}`);
        // Known behaviour: the old device is not cleaned up, so the admin sees
        // two waiting devices (the unused one can be removed).
        await expect
            .poll(
                async () =>
                    (await api.devices()).filter((d) => !d.pairedAt).length,
            )
            .toBe(2);
        await openDevices(page);
        await expect(
            page
                .getByRole("listitem")
                .filter({ hasText: "Waiting for approval" }),
        ).toHaveCount(2);
        await tablet.close();
    });

    test("[DEV-4] who may exchange a pairing for a device token", async ({
        api,
    }) => {
        const owner = await ownerRequest();
        const anon = await anonymousRequest();
        const exchange = (
            who: typeof owner | typeof anon,
            data: Record<string, unknown>,
        ) => who.post("/api/v1/auth/device-token", { data });

        // The device with its live code: a token. (Inert until approved.)
        const pending = await createPendingDevice();
        expect(pending.token).toBeTruthy();

        // The admin may mint one for a device without any code.
        const byAdmin = await exchange(owner, { deviceId: pending.id });
        expect(byAdmin.status()).toBe(200);
        expect((await byAdmin.json()).deviceId).toBe(pending.id);

        // Without proof, and with a made-up device, the answer is the same.
        const noProof = await exchange(anon, { deviceId: pending.id });
        const noDevice = await exchange(anon, {
            deviceId: "00000000-0000-4000-8000-000000000000",
            pairingCode: "000000",
        });
        const wrongCode = await exchange(anon, {
            deviceId: pending.id,
            pairingCode: "not-the-code",
        });
        for (const res of [noProof, noDevice, wrongCode]) {
            expect(res.status()).toBe(401);
        }
        expect(await noDevice.json()).toEqual(await wrongCode.json());
        expect((await exchange(anon, {})).status()).toBe(400);

        // A local till runs on the staff login: no token, even for the admin.
        const local = await api.localDevice();
        const localRes = await exchange(owner, { deviceId: local.id });
        expect(localRes.status()).toBe(400);
        await owner.dispose();
        await anon.dispose();
    });

    test("[DEV-6, DEV-7] remove a waiting device and a paired one", async ({
        api,
        page,
    }) => {
        const owner = await ownerRequest();
        const paired = await pairDevice(owner, `E-B remove ${Date.now()}`);
        const waiting = await createPendingDevice();
        await openDevices(page);

        page.on("dialog", (confirm) => void confirm.accept());
        const waitingCard = page
            .getByRole("listitem")
            .filter({ hasText: "Waiting for approval" });
        await expect(waitingCard).toHaveCount(1);
        await waitingCard.getByRole("button", { name: "Remove" }).click();
        await expect(waitingCard).toHaveCount(0);
        expect((await api.devices()).map((d) => d.id)).not.toContain(
            waiting.id,
        );

        const pairedCard = page
            .getByRole("listitem")
            .filter({ hasText: "E-B remove" });
        await expect(pairedCard).toBeVisible();
        await pairedCard.getByRole("button", { name: "Remove" }).click();
        await expect(pairedCard).toHaveCount(0);
        expect((await api.devices()).map((d) => d.id)).not.toContain(paired.id);
        await owner.dispose();
    });

    test("[DEV-5, DEV-6, AUTH-12] revoking access cuts a device off at once; removing it deletes it", async ({
        api,
        page,
    }) => {
        const owner = await ownerRequest();
        const device = await pairDevice(owner, `E-B revoke ${Date.now()}`);
        await api.setAdminPin("1234");
        const verify = () =>
            owner.post(verifyPinUrl(device.id), {
                headers: bearer(device.token),
                data: { pin: "1234" },
            });
        expect((await verify()).status()).toBe(200);

        await openDevices(page);
        const card = page
            .getByRole("listitem")
            .filter({ hasText: "E-B revoke" });
        page.on("dialog", (confirm) => void confirm.accept());
        await card.getByRole("button", { name: "Revoke access" }).click();
        // The token stops working; the device itself is still listed.
        await expect.poll(async () => (await verify()).status()).toBe(401);
        await expect(card).toBeVisible();
        expect((await api.devices()).map((d) => d.id)).toContain(device.id);

        // An admin can give it a fresh token afterwards.
        const fresh = await owner.post("/api/v1/auth/device-token", {
            data: { deviceId: device.id },
        });
        expect(fresh.ok()).toBeTruthy();
        const { token } = (await fresh.json()) as { token: string };
        const again = await owner.post(verifyPinUrl(device.id), {
            headers: bearer(token),
            data: { pin: "1234" },
        });
        expect(again.status()).toBe(200);

        // DEV-6: removing deletes the device and with it the token.
        await card.getByRole("button", { name: "Remove" }).click();
        await expect(card).toHaveCount(0);
        const gone = await owner.post(verifyPinUrl(device.id), {
            headers: bearer(token),
            data: { pin: "1234" },
        });
        expect(gone.status()).toBe(401);
        await owner.dispose();
    });
});

test.describe("adding devices from settings", () => {
    test("[DEV-11] add the local till for a location", async ({ page }) => {
        await openDevices(page);
        await page.getByRole("button", { name: "Add local till" }).click();
        await expect(
            page.getByRole("heading", { name: "Add local till" }),
        ).toBeVisible();
        await page.getByLabel("Location").selectOption({ label: "Test Store" });
        await page.getByRole("button", { name: "Create till" }).click();
        await expect(
            page.getByRole("heading", { name: "Local till for Test Store" }),
        ).toBeVisible();
        await expect(
            page.getByRole("link", { name: "Open till" }),
        ).toBeVisible();
        await page.getByRole("button", { name: "Back to devices" }).click();
        await expect(
            page.getByRole("heading", { name: "Devices", exact: true }),
        ).toBeVisible();
    });

    test("[DEV-13] 'Pair a phone' shows a code, and closes by itself once the phone pairs", async ({
        api,
        page,
    }) => {
        await openDevices(page);
        await page.getByRole("button", { name: "Pair a phone" }).click();
        await expect(
            page.getByRole("button", { name: "Cancel Pairing" }),
        ).toBeVisible();
        // The view prints the new device's id and its code.
        await expect
            .poll(async () => (await api.devices()).filter((d) => !d.pairedAt))
            .toHaveLength(1);
        const waiting = (await api.devices()).find((d) => !d.pairedAt)!;
        const phoneCode = waiting.pairingCode!;
        await expect(page.getByText(waiting.id)).toBeVisible();
        await expect(page.getByText(phoneCode)).toBeVisible();

        // The phone completes the pairing itself: no login, the code is the proof.
        const phone = await anonymousRequest();
        const done = await phone.put(
            `/api/v1/config/devices/pair-device/${phoneCode}`,
            {
                data: {
                    deviceHardwareId: `E-B phone ${Date.now()}`,
                    deviceType: "MOBILE_READER",
                },
            },
        );
        expect(done.ok()).toBeTruthy();
        expect(await done.json()).toHaveProperty("token");
        await phone.dispose();

        // The view notices (it polls every 2 s) and returns to the list.
        await expect(
            page.getByRole("heading", { name: "Devices", exact: true }),
        ).toBeVisible({ timeout: 10_000 });
        const card = page
            .getByRole("listitem")
            .filter({ hasText: "E-B phone" });
        await expect(card).toBeVisible();
        await expect(card).toContainText("Mobile reader");
    });

    test("[DEV-13] cancelling 'Pair a phone' removes the waiting device", async ({
        api,
        page,
    }) => {
        await openDevices(page);
        await page.getByRole("button", { name: "Pair a phone" }).click();
        await expect
            .poll(async () => (await api.devices()).filter((d) => !d.pairedAt))
            .toHaveLength(1);
        await page.getByRole("button", { name: "Cancel Pairing" }).click();
        await expect(
            page.getByRole("heading", { name: "Devices", exact: true }),
        ).toBeVisible();
        await expect
            .poll(async () => (await api.devices()).filter((d) => !d.pairedAt))
            .toHaveLength(0);
    });
});

test.describe("live updates", () => {
    test("[DEV-15] approving a device pushes no device_paired frame: the pair page polls instead", async ({
        browser,
        page,
    }) => {
        // Watch the owner page's own socket while a device is approved.
        const frames: string[] = [];
        page.on("websocket", (socket) => {
            socket.on("framereceived", (frame) =>
                frames.push(String(frame.payload)),
            );
        });
        await openDevices(page);
        await expect.poll(() => frames.length).toBeGreaterThan(0);
        expect(frames.some((f) => f.includes('"connection"'))).toBe(true);

        const tablet = await browser.newContext({
            baseURL: E2E.baseURL,
            storageState: { cookies: [], origins: [] },
        });
        const pairPage = await tablet.newPage();
        const code = await openPairPage(pairPage);
        await page.getByRole("button", { name: "Approve a device" }).click();
        const dialog = page.getByRole("dialog");
        await dialog.getByLabel("Code on the device").fill(code);
        await dialog.getByLabel("Name").fill(`E-B ws ${Date.now()}`);
        await dialog.getByRole("button", { name: "Approve" }).click();
        await expect(pairPage).toHaveURL(/\/storefront\/[^/]+$/);

        // The backend declares the event type but nothing emits it, and no
        // screen reads it (see DOC-NOTES). Pairing is learned by polling.
        expect(frames.some((f) => f.includes("device_paired"))).toBe(false);
        await tablet.close();
    });
});
