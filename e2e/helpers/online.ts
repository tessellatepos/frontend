import { expect, request, type APIRequestContext } from "@playwright/test";
import { E2E } from "../env.ts";
import { signInHttp, uniq, type WireItem } from "./pos.ts";

/** A gateway credential as `POST /api/v1/credentials` returns it. */
export interface GatewayCredential {
    id: string;
    /** The name shown as the order "Source". */
    name: string;
    clientId: string;
    clientSecret: string;
}

/** A staff user created for one spec. */
export interface StaffUser {
    id: string;
    username: string;
    password: string;
    role: "manager" | "cashier" | "viewer";
}

/** An online order as the gateway answers. */
export interface GatewayOrder {
    id: string;
    state: string;
    totalMoney: { amount: string; currency: string };
    payment_status: string;
    lineItems: { name: string; quantity: string }[];
}

/**
 * Creates a gateway credential (what an online store holds) and a client that
 * authenticates with it. Setup only.
 */
export async function createGatewayClient(
    admin: APIRequestContext,
    locationId: string,
    scopes = ["orders:read", "orders:write", "catalog:read"],
): Promise<{ credential: GatewayCredential; http: APIRequestContext }> {
    const name = `e2e ${uniq()}`;
    const res = await admin.post("/api/v1/credentials", {
        data: {
            name,
            scopes,
            location_ids: [locationId],
        },
    });
    expect(res.status(), await res.text()).toBe(201);
    const body = (await res.json()) as {
        client_id: string;
        client_secret: string;
    };
    const basic = Buffer.from(
        `${body.client_id}:${body.client_secret}`,
    ).toString("base64");
    const http = await request.newContext({
        baseURL: E2E.baseURL,
        extraHTTPHeaders: { Authorization: `Basic ${basic}` },
    });
    return {
        credential: {
            id: body.client_id,
            name,
            clientId: body.client_id,
            clientSecret: body.client_secret,
        },
        http,
    };
}

/** Revokes a credential created for one spec. */
export async function revokeCredential(
    admin: APIRequestContext,
    id: string,
): Promise<void> {
    await admin.post(`/api/v1/credentials/${id}/revoke`);
}

/** Creates an item sold on the online channel as well as at the till. */
export async function createOnlineItem(
    admin: APIRequestContext,
    locationId: string,
    name: string,
    cents: number,
): Promise<WireItem> {
    const res = await admin.post("/api/v1/catalog/items", {
        data: {
            name,
            locationIds: [locationId],
            channels: ["pos", "online"],
            variations: [
                {
                    name: "Regular",
                    priceMoney: { amount: cents, currency: "CAD" },
                },
            ],
        },
    });
    expect(res.status(), await res.text()).toBe(201);
    return res.json();
}

/** Places an online order through the gateway and returns it. */
export async function placeOnlineOrder(
    gateway: APIRequestContext,
    variationId: string,
    quantity = 1,
    customerId?: string,
): Promise<GatewayOrder> {
    const res = await gateway.post("/gateway/v1/orders", {
        data: {
            line_items: [
                { variation_id: variationId, quantity: String(quantity) },
            ],
            ...(customerId ? { customer_id: customerId } : {}),
        },
    });
    expect(res.status(), await res.text()).toBe(200);
    return res.json();
}

/**
 * Creates a staff user with a role and returns it. Users cannot be deleted,
 * so the caller bans it afterwards with `banUser`.
 */
export async function createStaffUser(
    admin: APIRequestContext,
    role: StaffUser["role"],
): Promise<StaffUser> {
    const id = uniq();
    const username = `e2e${role}${id}`.slice(0, 30);
    const password = `pw-${id}-e2e-12345`;
    const res = await admin.post("/api/v1/users", {
        data: {
            name: `E2E ${role}`,
            username,
            email: `${username}${String.fromCharCode(64)}example.test`,
            password,
            role,
        },
    });
    expect(res.status(), await res.text()).toBe(201);
    const body = (await res.json()) as { id: string };
    return { id: body.id, username, password, role };
}

/** Bans a user created for one spec so it cannot sign in any more. */
export async function banUser(
    admin: APIRequestContext,
    id: string,
): Promise<void> {
    await admin.patch(`/api/v1/users/${id}`, { data: { banned: true } });
}

/** An API client signed in as the given staff user. */
export async function staffHttp(user: StaffUser): Promise<APIRequestContext> {
    return signInHttp(user.username, user.password);
}

/** Turns a payment processor on or off at a location (owner only). */
export async function setProcessorEnabled(
    admin: APIRequestContext,
    processor: string,
    locationId: string,
    enabled: boolean,
): Promise<void> {
    const res = await admin.put(
        `/api/v1/payments/processors/${processor}/locations/${locationId}`,
        { data: { enabled } },
    );
    expect(res.ok(), await res.text()).toBeTruthy();
}

/** Creates a customer with an email address (for the invoice dialog). */
export async function createCustomer(
    admin: APIRequestContext,
    givenName: string,
): Promise<{ id: string; given_name: string }> {
    const res = await admin.post("/api/v1/customers", {
        data: {
            given_name: givenName,
            family_name: "Invoice",
            email: `${givenName.toLowerCase()}${String.fromCharCode(64)}example.test`,
        },
    });
    expect(res.status(), await res.text()).toBe(201);
    return res.json();
}
