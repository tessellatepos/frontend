import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PluginUIMountPoint } from "@tessellatepos/plugin-sdk";
import { resolveMounts } from "./resolveMounts.ts";

const component = () => null;
const sidebar = (order?: number) => ({
    mount: PluginUIMountPoint.CART_SIDEBAR as const,
    component,
    ...(order === undefined ? {} : { order }),
});

describe("resolveMounts", () => {
    it("orders CART_SIDEBAR mounts by `order` across plugins, ties by registration", () => {
        const mounts = resolveMounts(
            {
                a: [sidebar(), sidebar(5)],
                b: [sidebar(-1), sidebar()],
            },
            PluginUIMountPoint.CART_SIDEBAR,
        );
        assert.deepEqual(
            mounts.map((m) => m.key),
            ["b:0", "a:0", "b:1", "a:1"],
        );
    });

    it("keeps only the requested mount point and plugin", () => {
        const mounts = resolveMounts(
            {
                a: [
                    sidebar(),
                    {
                        mount: PluginUIMountPoint.CUSTOMER_PANEL,
                        component,
                    },
                ],
                b: [sidebar()],
            },
            PluginUIMountPoint.CART_SIDEBAR,
            "b",
        );
        assert.deepEqual(
            mounts.map((m) => m.key),
            ["b:0"],
        );
    });
});
