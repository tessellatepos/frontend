import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PluginUIMountPoint } from "@tessellatepos/plugin-sdk";
import { getPluginPageNavigation } from "./plugin-pages.ts";

describe("getPluginPageNavigation", () => {
    it("lists each page with its path and label, grouped by plugin", () => {
        const component = () => null;
        const navigation = getPluginPageNavigation({
            loyalty: [
                {
                    mount: PluginUIMountPoint.PAGE,
                    path: "",
                    label: "Ledger",
                    component,
                },
                {
                    mount: PluginUIMountPoint.PAGE,
                    path: "/customers/",
                    label: "Customers",
                    component,
                },
                {
                    mount: PluginUIMountPoint.SETTINGS_TAB,
                    label: "Settings",
                    component,
                },
            ],
            empty: [
                {
                    mount: PluginUIMountPoint.CART_SIDEBAR,
                    component,
                },
            ],
        });

        assert.deepEqual(navigation, [
            {
                pluginName: "loyalty",
                pages: [
                    { to: "/plugins/loyalty", label: "Ledger" },
                    {
                        to: "/plugins/loyalty/customers",
                        label: "Customers",
                    },
                ],
            },
        ]);
    });
});
