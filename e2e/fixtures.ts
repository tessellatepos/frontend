import {
    test as base,
    expect,
    request,
    type APIRequestContext,
} from "@playwright/test";
import { E2E } from "./env.ts";

export interface ConfigDevice {
    id: string;
    deviceType: string;
    squareLocation: string | null;
    pairedAt: string | null;
    pairingCode: string | null;
}

export interface E2EUser {
    id: string;
    name: string;
    username: string;
    email: string;
    role: string;
}

/** Calls the backend as the seeded owner. */
export class AdminApi {
    readonly http: APIRequestContext;

    constructor(http: APIRequestContext) {
        this.http = http;
    }

    async devices(): Promise<ConfigDevice[]> {
        const res = await this.http.get("/api/v1/config/devices");
        expect(res.ok()).toBeTruthy();
        return res.json();
    }

    /** The seeded LOCAL till ("Test Store"). */
    async localDevice(): Promise<ConfigDevice> {
        const device = (await this.devices()).find(
            (d) => d.deviceType === "LOCAL",
        );
        if (!device) throw new Error("No LOCAL device: is DEV_SEED on?");
        return device;
    }

    async createUser(
        user: Omit<E2EUser, "id"> & { password: string },
    ): Promise<E2EUser> {
        const res = await this.http.post("/api/v1/users", { data: user });
        expect(res.ok()).toBeTruthy();
        return res.json();
    }

    /** Sets (4 digits) or, with null, clears the admin PIN. */
    async setAdminPin(pin: string | null) {
        const res = pin
            ? await this.http.put("/api/v1/config/settings/admin-pin", {
                  data: { pin },
              })
            : await this.http.delete("/api/v1/config/settings/admin-pin");
        expect(res.ok()).toBeTruthy();
    }
}

interface Fixtures {
    /** Direct backend access as the owner (through the frontend proxy). */
    api: AdminApi;
    /** The seeded LOCAL till. */
    till: ConfigDevice;
}

/**
 * `test` with the owner already signed in (storage state from global-setup).
 * Use `anonymous` from this file for a logged-out browser.
 */
export const test = base.extend<Fixtures>({
    storageState: E2E.adminState,
    // Playwright needs the destructured first argument, even when empty.
    // eslint-disable-next-line no-empty-pattern
    api: async ({}, provide) => {
        const http = await request.newContext({
            baseURL: E2E.baseURL,
            storageState: E2E.adminState,
            extraHTTPHeaders: { Origin: E2E.baseURL },
        });
        await provide(new AdminApi(http));
        await http.dispose();
    },
    till: async ({ api }, provide) => {
        await provide(await api.localDevice());
    },
});

/** A logged-out visitor. */
export const anonymous = test.extend({
    storageState: { cookies: [], origins: [] },
});

export { expect };
