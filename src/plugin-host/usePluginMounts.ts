import { useMemo } from "react";
import type { PluginUIMountPoint } from "@tessellatepos/plugin-sdk";
import { resolveMounts, type ResolvedMount } from "./resolveMounts.ts";
import { usePluginStore } from "@/stores/plugins/pluginStore.ts";

/** Every loaded plugin registration for a mount point (see resolveMounts). */
export function usePluginMounts(
    mount: PluginUIMountPoint,
    pluginName?: string,
    path?: string,
): ResolvedMount[] {
    const { uiMounts, loaded } = usePluginStore();

    return useMemo(() => {
        if (!loaded) return [];
        return resolveMounts(uiMounts, mount, pluginName, path);
    }, [uiMounts, loaded, mount, pluginName, path]);
}
