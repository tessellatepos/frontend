"use client";
import { Link, useParams } from "react-router";
import { PluginUIMountPoint } from "@tessellatepos/plugin-sdk";
import { PluginHost } from "@/plugin-host/PluginHost.tsx";
import { usePluginMounts } from "@/plugin-host/usePluginMounts.ts";
import { usePluginStore } from "@/stores/plugins/pluginStore.ts";

/**
 * Full-page route for plugins that use the PAGE mount point.
 * Renders only the plugin specified by the :pluginName route param.
 */
export default function PluginPage() {
    const { pluginName, "*": path = "" } = useParams();
    const loaded = usePluginStore((s) => s.loaded);
    const entries = usePluginMounts(PluginUIMountPoint.PAGE, pluginName, path);

    if (!pluginName) return null;

    if (loaded && entries.length === 0) {
        return (
            <div className="p-8 max-w-xl">
                <h1 className="text-xl font-semibold mb-2">
                    Plugin page not found
                </h1>
                <p className="text-sm text-gray-600 dark:text-gray-400 mb-4">
                    The plugin <code>{pluginName}</code> is not installed or
                    does not provide this page.
                </p>
                <Link
                    to="/dashboard"
                    className="text-sm text-blue-600 dark:text-blue-400 underline">
                    Back to dashboard
                </Link>
            </div>
        );
    }

    return (
        <div className="w-full min-h-screen dark:bg-gray-900">
            <PluginHost
                mount={PluginUIMountPoint.PAGE}
                pluginName={pluginName}
                path={path}
            />
        </div>
    );
}
