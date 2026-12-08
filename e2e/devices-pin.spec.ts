import { expect, test } from "./fixtures.ts";
import { E2E } from "./env.ts";

test.afterEach(async ({ api }) => {
    await api.setAdminPin(null);
    for (const device of await api.devices()) {
        if (device.deviceType !== "LOCAL") {
            const response = await api.http.delete(
                `/api/v1/config/devices/${device.id}`,
            );
            expect(response.ok()).toBeTruthy();
        }
    }
});

test("[PIN-1, PIN-2, PIN-3, PIN-4] set, change, and clear the device settings PIN", async ({
    api,
    page,
}) => {
    await api.setAdminPin(null);
    await page.goto("/settings?tab=devices");
    await expect(
        page.getByText(
            "None is set, so settings can't be opened on devices yet.",
        ),
    ).toBeVisible();

    await page.getByRole("textbox", { name: "PIN" }).fill("123");
    await page.getByRole("button", { name: "Set PIN" }).click();
    await expect(page.getByRole("alert")).toContainText(
        "The PIN must be exactly 4 digits.",
    );

    await page.getByRole("textbox", { name: "PIN" }).fill("1234");
    await page.getByRole("button", { name: "Set PIN" }).click();
    await expect(page.getByRole("status")).toHaveText("PIN saved.");
    let status = await api.http.get("/api/v1/config/settings/admin-pin");
    expect(await status.json()).toMatchObject({ configured: true, length: 4 });

    await page.getByRole("textbox", { name: "New PIN" }).fill("5678");
    await page.getByRole("button", { name: "Change PIN" }).click();
    await expect(page.getByRole("status")).toHaveText("PIN saved.");
    await page.getByRole("button", { name: "Remove PIN" }).click();
    await expect(page.getByRole("status")).toHaveText("PIN removed.");
    status = await api.http.get("/api/v1/config/settings/admin-pin");
    expect(await status.json()).toMatchObject({ configured: false, length: 4 });
});

test("[PIN-5, AUTH-12, DEV-1, DEV-2, DEV-3, DEV-4, DEV-5, DEV-6, DEV-7, DEV-8, DEV-9, DEV-10] pair, manage, and revoke a till", async ({
    api,
    browser,
    page,
}) => {
    const suffix = Date.now();
    const deviceName = `E-B till ${suffix}`;
    const pairContext = await browser.newContext({
        baseURL: E2E.baseURL,
    });
    const pairPage = await pairContext.newPage();
    await pairPage.goto("/pair");
    await expect(
        pairPage.getByRole("heading", { name: "Set up this device" }),
    ).toBeVisible();
    await expect(pairPage.getByText("Waiting for approval")).toBeVisible();
    const codeLabel = await pairPage
        .locator('[aria-label^="Pairing code "]')
        .getAttribute("aria-label");
    if (!codeLabel) throw new Error("Pairing code was not rendered");
    const pairingCode = codeLabel
        .slice("Pairing code ".length)
        .replaceAll(" ", "");

    await page.goto("/settings?tab=devices");
    await expect(
        page.getByRole("heading", { name: "Devices", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Approve a device" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Code on the device").fill("wrong-code");
    await dialog.getByLabel("Name").fill("E-B Invalid attempt");
    await dialog.getByRole("button", { name: "Approve" }).click();
    await expect(dialog.getByRole("alert")).toContainText(
        "That code isn't waiting for approval.",
    );

    await dialog.getByLabel("Code on the device").fill(pairingCode);
    await dialog.getByLabel("Name").fill(deviceName);
    await dialog.getByLabel("Customer-facing").check();
    await dialog.getByRole("button", { name: "Approve" }).click();

    const device = page.getByRole("listitem").filter({
        hasText: deviceName,
    });
    await expect(device).toBeVisible();
    await expect(device.getByLabel("Customer-facing")).toBeChecked();
    await expect(pairPage).toHaveURL(/\/storefront\/[^/]+$/);
    const deviceId = new URL(pairPage.url()).pathname.split("/").at(-1);
    if (!deviceId) throw new Error("Paired device ID was not in the URL");
    const token = await pairPage.evaluate(() =>
        localStorage.getItem("tessellate.deviceToken"),
    );
    if (!token) throw new Error("Paired device token was not stored");

    const locations = (await (
        await api.http.get("/api/v1/locations")
    ).json()) as Array<{ id: string; name: string }>;
    if (locations[0]) {
        await device.getByLabel("Location").selectOption(locations[0].id);
        await expect(device.getByLabel("Location")).toHaveValue(
            locations[0].id,
        );
    }
    await api.setAdminPin("1234");
    const pinUrl = `/api/v1/config/devices/${deviceId}/verify-pin`;
    const authorized = {
        headers: { Authorization: `Bearer ${token}` },
    };
    const valid = await pairContext.request.post(pinUrl, {
        ...authorized,
        data: { pin: "1234" },
    });
    expect(valid.ok()).toBeTruthy();
    expect(await valid.json()).toMatchObject({
        valid: true,
        configured: true,
    });
    const invalid = await pairContext.request.post(pinUrl, {
        ...authorized,
        data: { pin: "9999" },
    });
    expect(invalid.ok()).toBeTruthy();
    expect(await invalid.json()).toMatchObject({
        valid: false,
        configured: true,
    });
    await api.setAdminPin(null);
    const unset = await pairContext.request.post(pinUrl, {
        ...authorized,
        data: { pin: "1234" },
    });
    expect(unset.ok()).toBeTruthy();
    expect(await unset.json()).toMatchObject({ configured: false });

    const [storefront] = await Promise.all([
        page.context().waitForEvent("page"),
        device.getByRole("link", { name: "Open storefront" }).click(),
    ]);
    await expect(storefront).toHaveURL(new RegExp(`/storefront/${deviceId}$`));
    await storefront.close();

    await api.setAdminPin("1234");
    page.on("dialog", (dialogEvent) => void dialogEvent.accept());
    await device.getByRole("button", { name: "Revoke access" }).click();
    await expect
        .poll(async () => {
            const revoked = await pairContext.request.post(pinUrl, {
                ...authorized,
                data: { pin: "1234" },
            });
            return revoked.status();
        })
        .toBe(401);
    await device.getByRole("button", { name: "Remove" }).click();
    await expect(device).toHaveCount(0);
    await pairContext.close();
});

test("[DEV-11] add the existing local till for its location", async ({
    page,
}) => {
    await page.goto("/settings?tab=devices");
    await page.getByRole("button", { name: "Add local till" }).click();
    await expect(
        page.getByRole("heading", { name: "Add local till" }),
    ).toBeVisible();
    await page.getByLabel("Location").selectOption({ label: "E-B Test Store" });
    await page.getByRole("button", { name: "Create till" }).click();
    await expect(
        page.getByRole("heading", { name: "Local till for E-B Test Store" }),
    ).toBeVisible();
    await expect(page.getByRole("link", { name: "Open till" })).toBeVisible();
    await page.getByRole("button", { name: "Back to devices" }).click();
    await expect(
        page.getByRole("heading", { name: "Devices", exact: true }),
    ).toBeVisible();
});
