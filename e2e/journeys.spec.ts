import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { E2E } from "./env.ts";

const SCREENSHOT_DIR = process.env.J1_SCREENSHOT_DIR ?? "";
// e2e/scripts/e2e-ci.sh sets both; run by hand, they default to the same script
// (it restarts the backend of the phase it last started).
const CI_SCRIPT = path.join(import.meta.dirname, "scripts", "e2e-ci.sh");
const RESTART_BACKEND_CMD =
    process.env.J1_RESTART_BACKEND_CMD ?? `bash ${CI_SCRIPT} restart-backend`;
const INSTALL_PLUGIN_CMD =
    process.env.J1_INSTALL_PLUGIN_CMD ?? `bash ${CI_SCRIPT} install-plugin`;

async function snap(page: Page, filename: string) {
    if (!SCREENSHOT_DIR) return;
    mkdirSync(SCREENSHOT_DIR, { recursive: true });
    await page.screenshot({
        path: path.join(SCREENSHOT_DIR, filename),
        fullPage: true,
    });
}

async function signIn(page: Page, username: string, password: string) {
    await page.goto("/login");
    await page.getByLabel("Email or username").fill(username);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
}

async function payCash(page: Page, tendered: string, expectedChange?: string) {
    await page.getByRole("button", { name: "Cash" }).click();
    const dialog = page.getByRole("dialog", { name: "Cash payment" });
    await expect(dialog).toBeVisible();
    await dialog
        .getByRole("spinbutton", { name: "Amount tendered" })
        .fill(tendered);
    if (expectedChange) {
        await expect(
            dialog.getByText(`Change due: ${expectedChange}`),
        ).toBeVisible();
    }
    await dialog.getByRole("button", { name: "Confirm" }).click();
    await expect(page).toHaveURL(/\/storefront\/receipt$/);
    await expect(
        page.getByRole("heading", { name: "Order Confirmed" }),
    ).toBeVisible();
}

test.describe.serial("Cross-flow merchant journeys (empty DB)", () => {
    let harborTillId = "";
    let mobileReaderId = "";
    let mobileReaderToken = "";
    let marketTillId = "";

    test("[J-1] new merchant: setup wizard, catalog, local till, cash sale with change, receipt, transactions, dashboard", async ({
        page,
    }) => {
        // 1. Fresh empty instance redirects to /setup
        await page.goto("/");
        await expect(page).toHaveURL(/\/setup$/);
        await expect(
            page.getByRole("heading", { name: "Create the owner account" }),
        ).toBeVisible();

        // 2. Create the owner account
        await page.getByLabel("Full name").fill("Maya Chen");
        await page.getByLabel("Username").fill("maya");
        await page.getByLabel("Email").fill("maya@roastery.test");
        await page
            .getByRole("textbox", { name: "Password", exact: true })
            .fill("RoasteryOwner123!");
        await page.getByLabel("Confirm password").fill("RoasteryOwner123!");
        await page.getByRole("button", { name: "Create owner" }).click();

        // 3. Configure store location & details (Canada / CAD)
        await expect(
            page.getByRole("heading", { name: "Your store" }),
        ).toBeVisible();
        await page.getByLabel("Store name").fill("Harbor Roastery");
        await page.getByLabel("Country").selectOption("CA");
        await expect(page.getByLabel("Currency")).toHaveValue("CAD");
        await page.getByLabel("Address", { exact: true }).fill("42 Wharf Rd");
        await page.getByLabel("City").fill("Halifax");
        await page.getByLabel("Province").selectOption("NS");
        await page.getByLabel("Postal code").fill("B3H 1A1");
        await snap(page, "J1-01-setup-store.png");
        await page.getByRole("button", { name: "Save store" }).click();

        // 4. Finish setup -> Dashboard
        await expect(
            page.getByRole("heading", { name: "All set" }),
        ).toBeVisible();
        await page.getByRole("button", { name: "Finish setup" }).click();
        await expect(page).toHaveURL(/\/dashboard$/);
        await expect(
            page.getByRole("heading", { name: "Get set up" }),
        ).toBeVisible();

        // 5. Add catalog items with variations and prices
        await page.getByRole("link", { name: "Catalog" }).click();
        await expect(page).toHaveURL(/\/catalog$/);

        // Item 1: multi-variation House Latte (Small $4.25, Large $5.50)
        await page.getByRole("button", { name: "New item" }).click();
        const latteDialog = page.getByRole("dialog", { name: "New item" });
        await latteDialog
            .getByLabel("Name", { exact: true })
            .fill("House Latte");
        await latteDialog.getByLabel("Harbor Roastery").check();
        const v1 = latteDialog.getByRole("group", { name: "Variation 1" });
        await v1.getByLabel("Variation name").fill("Small");
        await v1.getByLabel("SKU").fill("LAT-S");
        await v1.getByLabel("Price", { exact: true }).fill("4.25");
        await latteDialog
            .getByRole("button", { name: "Add variation" })
            .click();
        const v2 = latteDialog.getByRole("group", { name: "Variation 2" });
        await v2.getByLabel("Variation name").fill("Large");
        await v2.getByLabel("SKU").fill("LAT-L");
        await v2.getByLabel("Price", { exact: true }).fill("5.50");
        await latteDialog.getByRole("button", { name: "Save" }).click();
        await expect(latteDialog).toBeHidden();
        await expect(
            page.getByRole("cell", { name: "House Latte", exact: true }),
        ).toBeVisible();

        // Item 2: single-variation Almond Croissant ($3.75)
        await page.getByRole("button", { name: "New item" }).click();
        const croissantDialog = page.getByRole("dialog", { name: "New item" });
        await croissantDialog
            .getByLabel("Name", { exact: true })
            .fill("Almond Croissant");
        await croissantDialog.getByLabel("Harbor Roastery").check();
        const cv1 = croissantDialog.getByRole("group", { name: "Variation 1" });
        await cv1.getByLabel("SKU").fill("CROI-1");
        await cv1.getByLabel("Price", { exact: true }).fill("3.75");
        await croissantDialog.getByRole("button", { name: "Save" }).click();
        await expect(croissantDialog).toBeHidden();
        await expect(
            page.getByRole("cell", { name: "Almond Croissant", exact: true }),
        ).toBeVisible();

        // 6. Create a LOCAL till for Harbor Roastery
        await page.goto("/settings?tab=devices");
        await page.getByRole("button", { name: "Add local till" }).click();
        await page
            .getByLabel("Location")
            .selectOption({ label: "Harbor Roastery" });
        await page.getByRole("button", { name: "Create till" }).click();
        const openTillLink = page.getByRole("link", { name: "Open till" });
        await expect(openTillLink).toBeVisible();
        const tillHref = await openTillLink.getAttribute("href");
        expect(tillHref).toMatch(/^\/storefront\/[A-Z0-9]+$/);
        harborTillId = tillHref!.split("/").pop()!;

        // 7. Open the till, add items, make a cash sale with change
        await page.goto(tillHref!);
        await expect(
            page.getByRole("button", { name: "Add Almond Croissant to cart" }),
        ).toBeVisible();
        // Regression check: placeholder image alt text uses item name, not "undefined"
        await expect(
            page.getByAltText("Almond Croissant Item Card"),
        ).toBeVisible();

        await page.getByRole("button", { name: /House Latte/ }).click();
        await page.getByRole("button", { name: "Add Large to cart" }).click();
        await page
            .getByRole("button", { name: "Add Almond Croissant to cart" })
            .click();
        await expect(page.getByText("Subtotal: $9.25")).toBeVisible();
        await snap(page, "J1-02-storefront-cart.png");

        await page.getByRole("button", { name: "Checkout" }).click();
        await expect(page).toHaveURL(/\/storefront\/cart$/);
        await expect(page.getByText("$9.25").first()).toBeVisible();
        await payCash(page, "20.00", "$10.75");

        // 8. Verify receipt details
        await expect(page.getByText("Payment method")).toBeVisible();
        await expect(page.getByText("Cash")).toBeVisible();
        await expect(page.getByText("$10.75")).toBeVisible();
        await expect(
            page.getByText("Awarded 9 points for this order."),
        ).toBeVisible();
        await snap(page, "J1-03-receipt.png");

        // 9. Verify sale on /transactions
        await page.goto("/transactions");
        const txRow = page.locator("tbody tr").first();
        await expect(txRow).toContainText(harborTillId);
        await expect(txRow).toContainText("Cash");
        await expect(txRow).toContainText("CA$9.25");
        await expect(txRow).toContainText("Completed");

        // 10. Verify totals on /dashboard
        await page.goto("/dashboard");
        await expect(page.getByText("CA$9.25").first()).toBeVisible();
        await expect(page.getByText("Devices paired: 1")).toBeVisible();
        await expect(
            page.getByText("9 points awarded across 1 orders."),
        ).toBeVisible();
        await snap(page, "J1-04-dashboard-totals.png");
    });

    test("[J-2] staff day: invite cashier, set admin PIN, cashier edits cart & takes cash + Mobile Reader, blocked from admin settings, sign out/in", async ({
        page,
    }) => {
        // 1. Owner invites cashier Sam Patel
        await signIn(page, "maya", "RoasteryOwner123!");
        await expect(page).toHaveURL(/\/dashboard$/);

        await page.goto("/settings?tab=users");
        await page.getByRole("button", { name: "Add user" }).click();
        const userDialog = page.getByRole("dialog", { name: "Add user" });
        await userDialog.getByLabel("Full name").fill("Sam Patel");
        await userDialog.getByLabel("Username").fill("sam");
        await userDialog.getByLabel("Email").fill("sam@roastery.test");
        await userDialog.getByLabel("Role").selectOption("cashier");
        await userDialog
            .getByRole("textbox", { name: "Password", exact: true })
            .fill("CashierPass123!");
        await userDialog.getByLabel("Confirm password").fill("CashierPass123!");
        await userDialog.getByRole("button", { name: "Create user" }).click();
        await expect(userDialog).toBeHidden();
        await expect(
            page.getByRole("cell", { name: "Sam Patel", exact: true }),
        ).toBeVisible();

        // 2. Owner sets the admin PIN to 4242
        await page.goto("/settings?tab=devices");
        const pinRegion = page.getByRole("region", {
            name: "Device settings PIN",
        });
        await pinRegion.getByLabel("PIN", { exact: true }).fill("4242");
        await pinRegion.getByRole("button", { name: "Set PIN" }).click();
        await expect(pinRegion.getByText("PIN saved.")).toBeVisible();

        // 3. Pair a MOBILE_READER device for card bridge mock tender
        const pairCodeRes = await page.request.get(
            "/api/v1/config/devices/pair-device/",
        );
        expect(pairCodeRes.ok()).toBeTruthy();
        const { pairingCode } = await pairCodeRes.json();
        const pairedRes = await page.request.put(
            `/api/v1/config/devices/pair-device/${pairingCode}`,
            {
                headers: { Origin: E2E.baseURL },
                data: {
                    deviceType: "MOBILE_READER",
                    deviceHardwareId: "phone-j2-1",
                },
            },
        );
        expect(pairedRes.ok()).toBeTruthy();
        const paired = await pairedRes.json();
        mobileReaderId = paired.id;
        mobileReaderToken = paired.token;

        // 4. Owner signs out; cashier Sam signs in
        await page.getByRole("button", { name: "Sign out" }).click();
        await expect(page).toHaveURL(/\/login$/);

        await signIn(page, "sam", "CashierPass123!");
        await expect(page).toHaveURL(/\/settings$/);
        await expect(
            page.getByRole("heading", { name: "General" }),
        ).toBeVisible();

        // 5. Cashier is blocked from admin settings and admin nav links
        await expect(page.getByRole("link", { name: "Dashboard" })).toHaveCount(
            0,
        );
        await expect(page.getByRole("link", { name: "Catalog" })).toHaveCount(
            0,
        );
        await page.goto("/settings?tab=users");
        await expect(
            page.getByRole("heading", { name: "General" }),
        ).toBeVisible();
        await expect(
            page.getByRole("button", { name: "Add user" }),
        ).toHaveCount(0);

        // Admin PIN gate verification on the paired device
        const badPin = await page.request.post(
            `/api/v1/config/devices/${mobileReaderId}/verify-pin`,
            {
                headers: {
                    Origin: E2E.baseURL,
                    Authorization: `Bearer ${mobileReaderToken}`,
                },
                data: { pin: "9999" },
            },
        );
        expect(await badPin.json()).toMatchObject({
            valid: false,
            configured: true,
        });
        const goodPin = await page.request.post(
            `/api/v1/config/devices/${mobileReaderId}/verify-pin`,
            {
                headers: {
                    Origin: E2E.baseURL,
                    Authorization: `Bearer ${mobileReaderToken}`,
                },
                data: { pin: "4242" },
            },
        );
        expect(await goodPin.json()).toMatchObject({
            valid: true,
            configured: true,
        });

        // 6. Cashier sells items on LOCAL till: edited price, removed item, quantities -> Cash
        await page.goto(`/storefront/${harborTillId}`);
        await page.getByRole("button", { name: /House Latte/ }).click();
        await page.getByRole("button", { name: "Add Small to cart" }).click();
        await page
            .getByRole("button", { name: "Add Almond Croissant to cart" })
            .click();

        // Edit price of Almond Croissant to $3.00
        await page
            .getByRole("button", { name: "Edit price for Almond Croissant" })
            .click();
        const priceDialog = page.getByRole("dialog", {
            name: "Edit price for Almond Croissant",
        });
        await priceDialog.getByRole("textbox").fill("3.00");
        await priceDialog.getByRole("button", { name: "Save price" }).click();
        await expect(priceDialog).toBeHidden();

        // Increase Almond Croissant quantity to 2 and remove House Latte
        await page
            .getByRole("button", {
                name: "Increase quantity of Almond Croissant",
            })
            .click();
        await page
            .getByRole("button", { name: "Remove House Latte from cart" })
            .click();
        await expect(page.getByText("Subtotal: $6.00")).toBeVisible();

        await page.getByRole("button", { name: "Checkout" }).click();
        await expect(page).toHaveURL(/\/storefront\/cart$/);
        await payCash(page, "6.00", "$0.00");
        await expect(page.getByText("$6.00").first()).toBeVisible();

        // 7. Cashier takes Mobile Reader (bridge mock) tender on the paired device
        await page.evaluate(
            ({ token, id }) => {
                localStorage.setItem("tessellate.deviceToken", token);
                localStorage.setItem("tessellate.deviceId", id);
            },
            { token: mobileReaderToken, id: mobileReaderId },
        );
        await page.goto(`/storefront/${mobileReaderId}`);
        await expect(
            page.getByRole("button", { name: "Add Almond Croissant to cart" }),
        ).toBeVisible();

        // Inject mock ReactNativeWebView bridge
        await page.evaluate(() => {
            (
                window as unknown as {
                    ReactNativeWebView?: { postMessage: (raw: string) => void };
                }
            ).ReactNativeWebView = {
                postMessage(raw: string) {
                    const msg = JSON.parse(raw);
                    if (msg.type === "START_PAYMENT") {
                        setTimeout(() => {
                            window.postMessage(
                                JSON.stringify({
                                    type: "PAYMENT_RESULT",
                                    orderId: msg.orderId,
                                    paymentId: "mock-mr-j2",
                                }),
                                window.location.origin,
                            );
                        }, 100);
                    }
                },
            };
        });

        await page
            .getByRole("button", { name: "Add Almond Croissant to cart" })
            .click();
        await page.getByRole("button", { name: "Checkout" }).click();
        await expect(page).toHaveURL(/\/storefront\/cart$/);
        await page.getByRole("button", { name: /Card.*Mobile Reader/ }).click();
        await expect(page).toHaveURL(/\/storefront\/receipt$/);
        await expect(
            page.getByRole("heading", { name: "Order Confirmed" }),
        ).toBeVisible();
        await expect(page.getByText(/Card.*Mobile Reader/)).toBeVisible();
        await snap(page, "J1-05-cashier-mobile-reader.png");

        // Clear device token, sign out and sign back in as cashier Sam
        await page.evaluate(() => {
            localStorage.removeItem("tessellate.deviceToken");
            localStorage.removeItem("tessellate.deviceId");
        });
        await page.goto("/settings");
        await page.getByRole("button", { name: "Sign out" }).click();
        await expect(page).toHaveURL(/\/login$/);

        await signIn(page, "sam", "CashierPass123!");
        await expect(page).toHaveURL(/\/settings$/);
        await expect(page.getByText("Sam Patel")).toBeVisible();
    });

    test("[J-3] plugin merchant: use loyalty-sidebar pages (deep link + reload), dashboard widget, API, then uninstall and verify nav & pages go away", async ({
        page,
    }) => {
        await signIn(page, "maya", "RoasteryOwner123!");
        await expect(page).toHaveURL(/\/dashboard$/);

        // 1. Dashboard widget renders points from J-1 + J-2 (9 + 6 + 3 = 18)
        await expect(
            page.getByText("18 points awarded across 3 orders."),
        ).toBeVisible();

        // 2. Plugin listed in Settings -> Plugins
        await page.goto("/settings?tab=plugins");
        await expect(page.getByText("loyalty-sidebar").first()).toBeVisible();
        await expect(page.getByText("Loaded")).toBeVisible();

        // 3. Both plugin pages: deep link + hard reload
        await page.goto("/plugins/loyalty-sidebar");
        await expect(page.getByText("Loyalty ledger")).toBeVisible();
        await expect(page.locator("tbody tr")).toHaveCount(3);
        await snap(page, "J1-06-plugin-ledger.png");
        await page.reload();
        await expect(page.getByText("Loyalty ledger")).toBeVisible();
        await expect(page.locator("tbody tr")).toHaveCount(3);

        await page.goto("/plugins/loyalty-sidebar/customers");
        await expect(page.getByText("Loyalty customer tools")).toBeVisible();
        await page.reload();
        await expect(page.getByText("Loyalty customer tools")).toBeVisible();

        // 4. Plugin API routes
        const summaryRes = await page.request.get(
            "/plugins/loyalty-sidebar/api/summary",
        );
        expect(summaryRes.ok()).toBeTruthy();
        expect(await summaryRes.json()).toEqual({ orders: 3, points: 18 });

        const ledgerRes = await page.request.get(
            "/plugins/loyalty-sidebar/api/ledger",
        );
        expect(ledgerRes.ok()).toBeTruthy();
        const ledger = await ledgerRes.json();
        expect(ledger.entries).toHaveLength(3);

        // 5. Uninstall plugin, restart backend, verify nav & pages go away cleanly, then restore
        const uninstallRes = await page.request.delete(
            "/api/v1/plugins-install/plugins/loyalty-sidebar",
            { headers: { Origin: E2E.baseURL } },
        );
        expect(uninstallRes.ok()).toBeTruthy();
        expect(await uninstallRes.json()).toEqual({ restartRequired: true });

        try {
            execSync(RESTART_BACKEND_CMD, { stdio: "pipe" });

            await page.goto("/dashboard");
            await expect(page.getByText("Plugins loaded: 0")).toBeVisible();
            await expect(
                page.getByRole("link", { name: "Ledger" }),
            ).toHaveCount(0);
            await expect(
                page.getByRole("link", { name: "Customers" }),
            ).toHaveCount(0);
            await expect(
                page.getByRole("button", { name: "View ledger" }),
            ).toHaveCount(0);

            await page.goto("/plugins/loyalty-sidebar");
            await expect(
                page.getByRole("heading", { name: "Plugin page not found" }),
            ).toBeVisible();

            await page.goto("/plugins/loyalty-sidebar/customers");
            await expect(
                page.getByRole("heading", { name: "Plugin page not found" }),
            ).toBeVisible();
        } finally {
            execSync(INSTALL_PLUGIN_CMD, { stdio: "pipe" });
            execSync(RESTART_BACKEND_CMD, { stdio: "pipe" });
        }
    });

    test("[J-4] catalog change during service: live websocket update & archive on open till while checkout is in progress", async ({
        context,
        page,
    }) => {
        await signIn(page, "maya", "RoasteryOwner123!");
        await expect(page).toHaveURL(/\/dashboard$/);

        // Tab 1: open till and start a cart with Almond Croissant ($3.75)
        await page.goto(`/storefront/${harborTillId}`);
        await expect(
            page.getByRole("button", { name: /House Latte/ }),
        ).toBeVisible();
        await page
            .getByRole("button", { name: "Add Almond Croissant to cart" })
            .click();
        await expect(page.getByText("Subtotal: $3.75")).toBeVisible();

        // Tab 2: manager updates Almond Croissant price to $4.50 and archives House Latte
        const adminPage = await context.newPage();
        await adminPage.goto("/catalog");
        await adminPage
            .getByRole("button", { name: "Edit Almond Croissant" })
            .click();
        const editCroissant = adminPage.getByRole("dialog", {
            name: "Edit item",
        });
        await editCroissant.getByLabel("Price", { exact: true }).fill("4.50");
        await editCroissant.getByRole("button", { name: "Save" }).click();
        await expect(editCroissant).toBeHidden();

        await adminPage
            .getByRole("button", { name: "Edit House Latte" })
            .click();
        const editLatte = adminPage.getByRole("dialog", { name: "Edit item" });
        await editLatte.getByRole("button", { name: "Archive" }).click();
        const confirmArchive = adminPage.getByRole("dialog", {
            name: "Archive item",
        });
        await confirmArchive.getByRole("button", { name: "Archive" }).click();
        await expect(confirmArchive).toBeHidden();
        await adminPage.close();

        // Tab 1 updates LIVE via WebSocket (no reload!)
        await expect(
            page.getByRole("button", { name: /House Latte/ }),
        ).toHaveCount(0, { timeout: 10_000 });
        await expect(
            page
                .getByRole("button", { name: "Add Almond Croissant to cart" })
                .getByText("$4.50"),
        ).toBeVisible({ timeout: 10_000 });
        await snap(page, "J1-07-live-catalog-update.png");

        // In-progress checkout completes cleanly at the cart's $3.75 price
        await expect(page.getByText("Subtotal: $3.75")).toBeVisible();
        await page.getByRole("button", { name: "Checkout" }).click();
        await expect(page).toHaveURL(/\/storefront\/cart$/);
        await payCash(page, "3.75", "$0.00");

        // Subsequent sale picks up the new $4.50 price
        await page.getByRole("button", { name: "New Order" }).click();
        await expect(page).toHaveURL(
            new RegExp(`/storefront/${harborTillId}$`),
        );
        await page
            .getByRole("button", { name: "Add Almond Croissant to cart" })
            .click();
        await expect(page.getByText("Subtotal: $4.50")).toBeVisible();
    });

    test("[J-5] multi-location: second location + till, per-location catalog isolation, sales at both, /transactions location filter & All locations", async ({
        page,
    }) => {
        await signIn(page, "maya", "RoasteryOwner123!");
        await expect(page).toHaveURL(/\/dashboard$/);

        // 1. Add a second location (Market Kiosk) via Settings -> Storefronts
        await page.goto("/settings?tab=storefronts");
        await page.getByLabel("Name").fill("Market Kiosk");
        await page.getByRole("button", { name: "Create storefront" }).click();
        const marketItem = page
            .locator("li")
            .filter({ hasText: "Market Kiosk" });
        await expect(marketItem).toBeVisible();
        const marketHref = await marketItem
            .getByRole("link", { name: "Open till" })
            .getAttribute("href");
        expect(marketHref).toMatch(/^\/storefront\/[A-Z0-9]+$/);
        marketTillId = marketHref!.split("/").pop()!;

        // 2. Add a Market Kiosk-only catalog item (Cold Brew Bottle, $5.00)
        await page.goto("/catalog");
        await page.getByRole("button", { name: "New item" }).click();
        const dialog = page.getByRole("dialog", { name: "New item" });
        await dialog
            .getByLabel("Name", { exact: true })
            .fill("Cold Brew Bottle");
        await dialog.getByLabel("Market Kiosk").check();
        const v1 = dialog.getByRole("group", { name: "Variation 1" });
        await v1.getByLabel("SKU").fill("CB-1");
        await v1.getByLabel("Price", { exact: true }).fill("5.00");
        await dialog.getByRole("button", { name: "Save" }).click();
        await expect(dialog).toBeHidden();

        // 3. Market Kiosk till shows ONLY Cold Brew Bottle, make a $5.00 cash sale
        await page.goto(`/storefront/${marketTillId}`);
        await expect(
            page.getByRole("button", { name: "Add Cold Brew Bottle to cart" }),
        ).toBeVisible();
        await expect(
            page.getByRole("button", { name: "Add Almond Croissant to cart" }),
        ).toHaveCount(0);

        await page
            .getByRole("button", { name: "Add Cold Brew Bottle to cart" })
            .click();
        await page.getByRole("button", { name: "Checkout" }).click();
        await expect(page).toHaveURL(/\/storefront\/cart$/);
        await payCash(page, "5.00", "$0.00");

        // 4. Harbor Roastery till shows ONLY Almond Croissant (not Cold Brew Bottle)
        await page.goto(`/storefront/${harborTillId}`);
        await expect(
            page.getByRole("button", { name: "Add Almond Croissant to cart" }),
        ).toBeVisible();
        await expect(
            page.getByRole("button", { name: "Add Cold Brew Bottle to cart" }),
        ).toHaveCount(0);

        // 5. Verify /transactions Location filter & All locations
        await page.goto("/transactions");
        const locationSelect = page.getByLabel("Location");
        await expect(locationSelect).toBeVisible();

        // Market Kiosk filter -> only the 1 Market Kiosk sale
        await locationSelect.selectOption({ label: "Market Kiosk" });
        await expect(page.locator("tbody tr")).toHaveCount(1);
        await expect(page.locator("tbody tr").first()).toContainText(
            marketTillId,
        );
        await expect(page.locator("tbody tr").first()).toContainText("CA$5.00");

        // Harbor Roastery filter -> 4 Harbor Roastery sales, no Market Kiosk till
        await locationSelect.selectOption({ label: "Harbor Roastery" });
        await expect(page.locator("tbody tr")).toHaveCount(4);
        await expect(page.locator("tbody")).not.toContainText(marketTillId);

        // All locations -> all 5 sales across both locations
        await locationSelect.selectOption({ label: "All locations" });
        await expect(page.locator("tbody tr")).toHaveCount(5);
        await expect(page.locator("tbody")).toContainText(marketTillId);
        await expect(page.locator("tbody")).toContainText(harborTillId);
        await snap(page, "J1-08-multi-location-transactions.png");

        // 6. Dashboard shows both locations
        await page.goto("/dashboard");
        await expect(
            page.getByRole("cell", { name: "Harbor Roastery" }).first(),
        ).toBeVisible();
        await expect(
            page.getByRole("cell", { name: "Market Kiosk" }).first(),
        ).toBeVisible();
    });
});
