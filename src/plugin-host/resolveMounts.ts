import type {
    PluginUIMountDefinition,
    PluginUIMountPoint,
} from "@tessellatepos/plugin-sdk";

export interface ResolvedMount {
    /** Stable per plugin + registration order; safe to use in a view id. */
    key: string;
    pluginName: string;
    def: PluginUIMountDefinition;
}

const normalizePath = (p?: string) => (p ?? "").replace(/^\/+|\/+$/g, "");

/**
 * Every registration for a mount point, lowest `order` first (default 0).
 * Each plugin's own mounts arrive sorted by the SDK; this sorts across
 * plugins, and ties keep plugin and registration order. `path` (PAGE
 * mounts) keeps only registrations whose `def.path` matches; "" is the
 * index page.
 */
export function resolveMounts(
    uiMounts: Record<string, PluginUIMountDefinition[]>,
    mount: PluginUIMountPoint,
    pluginName?: string,
    path?: string,
): ResolvedMount[] {
    return Object.entries(uiMounts)
        .filter(([name]) => !pluginName || name === pluginName)
        .flatMap(([name, defs]) =>
            defs
                .map((def, index) => ({
                    key: `${name}:${index}`,
                    pluginName: name,
                    def,
                }))
                .filter(({ def }) => def.mount === mount)
                .filter(
                    ({ def }) =>
                        path === undefined ||
                        normalizePath(def.path) === normalizePath(path),
                ),
        )
        .sort((a, b) => (a.def.order ?? 0) - (b.def.order ?? 0));
}
