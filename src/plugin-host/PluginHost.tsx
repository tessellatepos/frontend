import type {
    PluginContext,
    PluginUIMountPoint,
} from "@tessellatepos/plugin-sdk";
import type { ComponentType } from "react";
import { PluginErrorBoundary } from "./PluginErrorBoundary.tsx";
import { PluginContextProvider } from "./PluginContextProvider.tsx";
import { usePluginMounts } from "./usePluginMounts.ts";

interface Props {
    mount: PluginUIMountPoint;
    /** Restrict to a single plugin (used by the PAGE mount point). */
    pluginName?: string;
    /** Restrict PAGE mounts to the one registered at this sub-path. */
    path?: string;
    /** Restrict to one registration, by `ResolvedMount.key`. */
    entryKey?: string;
    /** The order being paid; sets `context.orderId` (CHECKOUT_FOOTER). */
    orderId?: string | null;
    /** Extra props for the mount's component (a TENDER mount's order and submit). */
    componentProps?: Record<string, unknown>;
}

/**
 * Renders all registered plugin components for a given mount point.
 * Each plugin is isolated in an error boundary and receives a
 * PluginContext scoped to its own name. Renders nothing when no
 * plugins are registered for the mount point.
 */
export function PluginHost({
    mount,
    pluginName,
    path,
    entryKey,
    orderId,
    componentProps,
}: Props) {
    const entries = usePluginMounts(mount, pluginName, path).filter(
        (entry) => !entryKey || entry.key === entryKey,
    );

    if (entries.length === 0) return null;

    return (
        <>
            {entries.map(({ key, pluginName: name, def }) => {
                const Component = def.component as ComponentType<
                    { context: PluginContext } & Record<string, unknown>
                >;
                return (
                    <PluginErrorBoundary
                        key={key}
                        pluginName={name}>
                        <PluginContextProvider
                            pluginName={name}
                            orderId={orderId}>
                            {(context) => (
                                <Component
                                    {...componentProps}
                                    context={context}
                                />
                            )}
                        </PluginContextProvider>
                    </PluginErrorBoundary>
                );
            })}
        </>
    );
}
