import {
    PluginApiError,
    type PluginApiClient,
    type PluginApiMethod,
} from "@tessellatepos/plugin-sdk";
import { bigintReplacer } from "@tessellatepos/sdk";

/** The parsed JSON body, the raw text when it is not JSON, else undefined. */
async function readErrorBody(res: Response): Promise<unknown> {
    try {
        const text = await res.text();
        if (text === "") return undefined;
        try {
            return JSON.parse(text);
        } catch {
            return text;
        }
    } catch {
        return undefined;
    }
}

export interface HostPluginApiClientOptions {
    /** Returns the paired device's Bearer token, or null for cookie-based staff sessions. */
    getAuthToken?: () => string | null;
    /** Injectable fetch implementation for unit tests; defaults to globalThis.fetch. */
    fetchImpl?: typeof fetch;
}

/**
 * Creates a PluginApiClient scoped to a single plugin that forwards the paired
 * till's device token as Bearer auth to our backend's
 * `/plugins/<pluginName>/...` routes (never the static assets) and sends cookies
 * (`credentials: "include"`) so staff browser sessions keep working.
 */
export function createHostPluginApiClient(
    backendUrl: string,
    pluginName: string,
    options: HostPluginApiClientOptions = {},
): PluginApiClient {
    const { getAuthToken, fetchImpl = fetch } = options;
    const baseOrigin = new URL(backendUrl).origin;

    if (
        !pluginName ||
        pluginName.includes("/") ||
        pluginName.includes("\\") ||
        pluginName.includes("..")
    ) {
        throw new Error(`Invalid plugin name: ${pluginName}`);
    }

    return {
        async call<T>(
            route: string,
            method: PluginApiMethod,
            params?: Record<string, string>,
            body?: unknown,
        ): Promise<T> {
            const normalizedRoute = route.startsWith("/") ? route : `/${route}`;
            if (
                normalizedRoute.includes("..") ||
                normalizedRoute.includes("\\") ||
                /%2f|%5c/i.test(normalizedRoute)
            ) {
                throw new Error(
                    `Plugin API route contains illegal path segment: ${route}`,
                );
            }

            let decodedRoute: string;
            try {
                decodedRoute = decodeURIComponent(normalizedRoute);
            } catch {
                throw new Error(
                    `Plugin API route contains malformed encoding: ${route}`,
                );
            }
            if (decodedRoute.includes("..") || decodedRoute.includes("\\")) {
                throw new Error(
                    `Plugin API route contains illegal path segment: ${route}`,
                );
            }

            const url = new URL(
                `/plugins/${pluginName}${normalizedRoute}`,
                backendUrl,
            );

            const expectedPrefix = `/plugins/${pluginName}/`;
            if (
                url.origin !== baseOrigin ||
                !url.pathname.startsWith(expectedPrefix)
            ) {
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
            // Every same-origin /plugins/<name>/ route is the plugin's own
            // backend (legacy routes outside /api/ included); only the static
            // assets are public and get no token.
            const assetsPrefix = `/plugins/${pluginName}/assets`;
            const isAsset =
                url.pathname === assetsPrefix ||
                url.pathname.startsWith(`${assetsPrefix}/`);
            const sendToken = url.origin === baseOrigin && !isAsset;
            const token = sendToken ? getAuthToken?.() : null;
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
                // Carries status and body so a plugin can tell a 409 from a
                // 500 and read the route's own message.
                throw new PluginApiError(
                    method,
                    route,
                    res.status,
                    await readErrorBody(res),
                );
            }

            return res.json() as Promise<T>;
        },
    };
}
