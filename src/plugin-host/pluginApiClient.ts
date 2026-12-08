import type {
    PluginApiClient,
    PluginApiMethod,
} from "@tessellatepos/plugin-sdk";
import { bigintReplacer } from "@tessellatepos/sdk";

export interface HostPluginApiClientOptions {
    /** Returns the paired device's Bearer token, or null for cookie-based staff sessions. */
    getAuthToken?: () => string | null;
    /** Injectable fetch implementation for unit tests; defaults to globalThis.fetch. */
    fetchImpl?: typeof fetch;
}

/**
 * Creates a PluginApiClient scoped to a single plugin that forwards the paired
 * till's device token as Bearer auth when present and always sends cookies
 * (`credentials: "include"`) so staff browser sessions keep working.
 */
export function createHostPluginApiClient(
    backendUrl: string,
    pluginName: string,
    options: HostPluginApiClientOptions = {},
): PluginApiClient {
    const { getAuthToken, fetchImpl = fetch } = options;

    return {
        async call<T>(
            route: string,
            method: PluginApiMethod,
            params?: Record<string, string>,
            body?: unknown,
        ): Promise<T> {
            const normalizedRoute = route.startsWith("/") ? route : `/${route}`;
            if (normalizedRoute.includes("..")) {
                throw new Error(
                    `Plugin API route contains illegal path segment: ${route}`,
                );
            }

            const url = new URL(
                `/plugins/${pluginName}${normalizedRoute}`,
                backendUrl,
            );

            const expectedPrefix = `/plugins/${pluginName}/`;
            if (!url.pathname.startsWith(expectedPrefix)) {
                throw new Error(
                    `Plugin API route escaped plugin namespace: ${route}`,
                );
            }
            if (params) {
                for (const [key, value] of Object.entries(params)) {
                    url.searchParams.set(key, value);
                }
            }

            const headers: Record<string, string> = {};
            if (body !== undefined) {
                headers["Content-Type"] = "application/json";
            }
            const token = getAuthToken?.();
            if (token) {
                headers["Authorization"] = `Bearer ${token}`;
            }

            const res = await fetchImpl(url, {
                method,
                headers,
                credentials: "include",
                body:
                    body !== undefined
                        ? JSON.stringify(body, bigintReplacer)
                        : undefined,
            });

            if (!res.ok) {
                throw new Error(
                    `Plugin API call failed: ${method} ${route} → ${res.status}`,
                );
            }

            return res.json() as Promise<T>;
        },
    };
}
