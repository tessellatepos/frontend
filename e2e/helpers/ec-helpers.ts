import {
    expect,
    request,
    type APIRequestContext,
    type Browser,
    type Page,
} from "@playwright/test";
import { E2E } from "../env.ts";
import type { AdminApi } from "../fixtures.ts";

export interface LocationSummary {
    id: string;
    name: string;
    currency?: string;
    country?: string;
}

export async function getLocations(api: AdminApi): Promise<LocationSummary[]> {
    const res = await api.http.get("/api/v1/locations");
    expect(res.ok()).toBeTruthy();
    return res.json();
}

export async function signInAs(
    browser: Browser,
    username: string,
    password: string,
): Promise<{
    page: Page;
    http: APIRequestContext;
    close: () => Promise<void>;
}> {
    const context = await browser.newContext({
        baseURL: E2E.baseURL,
        storageState: { cookies: [], origins: [] },
    });
    const page = await context.newPage();
    await page.goto("/login");
    await page.getByLabel("Email or username").fill(username);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).not.toHaveURL(/\/login$/);

    const storageState = await context.storageState();
    const http = await request.newContext({
        baseURL: E2E.baseURL,
        storageState,
        extraHTTPHeaders: { Origin: E2E.baseURL },
    });

    return {
        page,
        http,
        close: async () => {
            await http.dispose();
            await context.close();
        },
    };
}

export function uniqueSuffix(): string {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}
