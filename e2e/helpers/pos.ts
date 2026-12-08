import {
    expect,
    request,
    type APIRequestContext,
    type Locator,
    type Page,
} from "@playwright/test";
import { E2E } from "../env.ts";

/** A device row as `GET /api/v1/config/devices` returns it. */
export interface DeviceRow {
    id: string;
    deviceType: string | null;
    deviceHardwareId: string | null;
    squareLocation: string | null;
}

/** An order as the backend serialises it (money amounts are strings). */
export interface WireOrder {
    id?: string;
    referenceId?: string;
    state?: string;
    deviceId?: string | null;
    source?: { name?: string };
    totalMoney?: { amount: string; currency: string };
    netAmount?: {
        totalMoney?: { amount: string };
        taxMoney?: { amount: string };
    };
    tenders?: { type?: string; amountMoney?: { amount: string } }[];
    lineItems?: { name?: string; quantity?: string }[];
}

/** One wire catalog item, enough for the specs to find a variation id. */
export interface WireItem {
    id: string;
    name: string;
    variations: {
        itemId: string;
        name: string;
        priceMoney?: { amount: string; currency: string };
    }[];
}

/** Unique suffix so repeated runs against one database never collide. */
export function uniq(): string {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/** Formats cents the way the storefront does: 150 -> "1.50". */
export function dollars(cents: number): string {
    return (cents / 100).toFixed(2);
}

export async function localLocationId(
    http: APIRequestContext,
): Promise<string> {
    const res = await http.get("/api/v1/locations");
    expect(res.ok()).toBeTruthy();
    const [first] = (await res.json()) as { id: string }[];
    return first.id;
}

/** The till's catalog, as the storefront fetches it. */
export async function catalogFor(
    http: APIRequestContext,
    locationId: string,
): Promise<WireItem[]> {
    const res = await http.get(`/api/v1/items/by-location/${locationId}`);
    expect(res.ok()).toBeTruthy();
    return res.json();
}

/**
 * Creates a paired non-LOCAL device (a Terminal or a Mobile Reader till) the
 * way the pairing flow does, so the storefront offers card payments for it.
 * Setup only: the pairing UI itself belongs to the device-management specs.
 */
export async function createCardDevice(
    http: APIRequestContext,
    type: "TERMINAL" | "MOBILE_READER",
    hardwareId = `e2e-${type.toLowerCase()}-${uniq()}`,
): Promise<DeviceRow> {
    const created = await http.get("/api/v1/config/devices/pair-device/");
    expect(created.ok()).toBeTruthy();
    const { pairingCode } = (await created.json()) as { pairingCode: string };
    const paired = await http.put(
        `/api/v1/config/devices/pair-device/${pairingCode}`,
        { data: { deviceHardwareId: hardwareId, deviceType: type } },
    );
    expect(paired.ok(), await paired.text()).toBeTruthy();
    const body = (await paired.json()) as { id: string };
    const res = await http.get(`/api/v1/config/devices/${body.id}`);
    expect(res.ok()).toBeTruthy();
    return res.json();
}

/** Removes a device created for one spec. */
export async function removeDevice(
    http: APIRequestContext,
    deviceId: string,
): Promise<void> {
    await http.delete(`/api/v1/config/devices/${deviceId}`);
}

/**
 * Sets a card device's location (a device with none falls back to the only
 * location, which is fine here, but a spec may want it explicit).
 */
export async function setDeviceLocation(
    http: APIRequestContext,
    deviceId: string,
    locationId: string,
): Promise<void> {
    const res = await http.post(`/api/v1/config/devices/${deviceId}`, {
        data: { squareLocation: locationId },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
}

/**
 * Creates a catalog item sold at the till (setup for specs that need a
 * variable-price or archived item).
 */
export async function createItem(
    http: APIRequestContext,
    locationId: string,
    body: {
        name: string;
        variations: {
            name: string;
            pricingType?: "FIXED" | "VARIABLE";
            priceMoney?: { amount: number; currency: string };
        }[];
    },
): Promise<WireItem> {
    const res = await http.post("/api/v1/catalog/items", {
        data: { locationIds: [locationId], ...body },
    });
    expect(res.status(), await res.text()).toBe(201);
    return res.json();
}

/** Deletes an item created by a spec (ignores a missing one). */
export async function deleteItem(
    http: APIRequestContext,
    itemId: string,
): Promise<void> {
    await http.delete(`/api/v1/catalog/items/${itemId}`);
}

/**
 * Creates an order on a till and pays it in cash, the way the storefront
 * does, but over the API. Only for specs that need many orders as setup; the
 * UI path is covered by the checkout specs.
 */
export async function sellForCash(
    http: APIRequestContext,
    opts: {
        deviceId: string;
        locationId: string;
        /** Variation ids to sell, one each unless repeated. */
        variationIds: string[];
    },
): Promise<WireOrder> {
    const created = await createOrder(http, opts);
    const order = created;
    const total = BigInt(order.totalMoney!.amount);
    const paid = await http.post(
        `/api/v1/orders/${order.referenceId}/pay-cash`,
        {
            data: { amountTendered: total.toString() },
        },
    );
    expect(paid.ok(), await paid.text()).toBeTruthy();
    return ((await paid.json()) as { order: WireOrder }).order;
}

/** Creates (but does not pay) a till order over the API. */
export async function createOrder(
    http: APIRequestContext,
    opts: {
        deviceId: string;
        locationId: string;
        variationIds: string[];
    },
): Promise<WireOrder> {
    const counts = new Map<string, number>();
    for (const id of opts.variationIds)
        counts.set(id, (counts.get(id) ?? 0) + 1);
    const res = await http.post("/api/v1/orders/create", {
        data: {
            locationId: opts.locationId,
            lineItems: [...counts].map(([itemId, n]) => ({
                itemId,
                quantity: String(n),
            })),
            source: { name: `Tessellate POS - From Device:${opts.deviceId}` },
        },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
    return res.json();
}

/** Opens a till's storefront and waits until the item grid has loaded. */
export async function openTill(page: Page, deviceId: string): Promise<void> {
    await page.goto(`/storefront/${deviceId}`);
    await expect(
        page.getByRole("button", { name: /^Add .+ to cart$/ }).first(),
    ).toBeVisible();
}

/** Clicks the item card for `name` (single-variation items). */
export async function addToCart(page: Page, name: string): Promise<void> {
    await page.getByRole("button", { name: `Add ${name} to cart` }).click();
}

/** The cart sidebar's subtotal line. */
export function subtotal(page: Page): Locator {
    return page.getByText(/^Subtotal: \$/);
}

/** Presses the cart's Checkout button and waits for the order summary. */
export async function startCheckout(page: Page): Promise<void> {
    await page.getByRole("button", { name: "Checkout" }).click();
    await expect(page).toHaveURL(/\/storefront\/cart$/);
    await expect(page.getByRole("heading", { name: "Checkout" })).toBeVisible();
}

/** The "Total" figure on the checkout page, in cents. */
export async function checkoutTotalCents(page: Page): Promise<number> {
    const row = page.locator("div.text-xl.font-semibold", { hasText: "Total" });
    await expect(row).toContainText("$");
    const text = (await row.innerText()).replace(/[^0-9.]/g, "");
    return Math.round(parseFloat(text) * 100);
}

/** Chooses Cash, types the amount and confirms. */
export async function payCashInDialog(
    page: Page,
    amountTendered: string,
): Promise<void> {
    await page.getByRole("button", { name: "Cash", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Cash payment" });
    await expect(dialog).toBeVisible();
    await dialog.getByPlaceholder("Amount tendered").fill(amountTendered);
    await dialog.getByRole("button", { name: "Confirm" }).click();
}

/** A standalone API client signed in as the seeded owner (for beforeAll). */
export async function adminHttp(): Promise<APIRequestContext> {
    return request.newContext({
        baseURL: E2E.baseURL,
        storageState: E2E.adminState,
        extraHTTPHeaders: { Origin: E2E.baseURL },
    });
}

/** An API client with no session at all. */
export async function anonymousHttp(): Promise<APIRequestContext> {
    return request.newContext({
        baseURL: E2E.baseURL,
        // Inside a test the runner would otherwise hand this context the
        // owner's saved session.
        storageState: { cookies: [], origins: [] },
        extraHTTPHeaders: { Origin: E2E.baseURL },
    });
}

/** Signs in with a username and password and returns the client. */
export async function signInHttp(
    username: string,
    password: string,
): Promise<APIRequestContext> {
    const http = await anonymousHttp();
    const res = await http.post("/api/v1/auth/sign-in/username", {
        data: { username, password },
    });
    expect(res.ok(), await res.text()).toBeTruthy();
    return http;
}

/** The order id shown on the receipt ("Order #<id>"). */
export async function receiptOrderId(page: Page): Promise<string> {
    const text = await page.getByText(/^Order #/).innerText();
    return text.replace("Order #", "").trim();
}
