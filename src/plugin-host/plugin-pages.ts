import { PluginUIMountPoint } from "@tessellatepos/plugin-sdk";
import type { PluginUIMountDefinition } from "@tessellatepos/plugin-sdk";

export interface PluginPageNavigationGroup {
    pluginName: string;
    pages: { to: string; label: string }[];
}

const normalizePath = (path?: string) => (path ?? "").replace(/^\/+|\/+$/g, "");

export function getPluginPageNavigation(
    uiMounts: Record<string, PluginUIMountDefinition[]>,
): PluginPageNavigationGroup[] {
    return Object.entries(uiMounts).flatMap(([pluginName, mounts]) => {
        const pages = mounts
            .filter((mount) => mount.mount === PluginUIMountPoint.PAGE)
            .map((mount) => {
                const path = normalizePath(mount.path);
                return {
                    to: path
                        ? `/plugins/${pluginName}/${path}`
                        : `/plugins/${pluginName}`,
                    label: mount.label ?? pluginName,
                };
            });

        return pages.length > 0 ? [{ pluginName, pages }] : [];
    });
}
