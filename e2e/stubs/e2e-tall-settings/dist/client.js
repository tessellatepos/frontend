const pluginSdk =
    globalThis.__TESSELLATE_SHARED__?.["@tessellatepos/plugin-sdk"];
const React = globalThis.__TESSELLATE_SHARED__?.react;

if (!pluginSdk || !React) {
    throw new Error(
        "e2e-tall-settings requires Tessellate host shared modules.",
    );
}

const { PluginUIMountPoint } = pluginSdk;
const { createElement: h } = React;

const ROWS = Array.from({ length: 60 }, (_, index) => index + 1);

function TallSettingsTab() {
    return h(
        "div",
        {
            "data-plugin": "e2e-tall-settings",
            style: {
                padding: "1.25rem",
                display: "flex",
                flexDirection: "column",
                gap: "0.75rem",
            },
        },
        h(
            "h1",
            { style: { fontSize: "1.5rem", fontWeight: 600, margin: 0 } },
            "Tall plugin settings",
        ),
        h(
            "p",
            { style: { margin: 0, color: "#4b5563" } },
            "Fixture tab with 60 entries to exceed desktop viewport height.",
        ),
        h(
            "ul",
            {
                style: {
                    listStyle: "none",
                    margin: 0,
                    padding: 0,
                    display: "flex",
                    flexDirection: "column",
                    gap: "0.5rem",
                },
            },
            ...ROWS.map((n) =>
                h(
                    "li",
                    {
                        key: n,
                        style: {
                            padding: "0.75rem 1rem",
                            border: "1px solid #e5e7eb",
                            borderRadius: "0.375rem",
                        },
                    },
                    `Tab entry ${n}`,
                ),
            ),
        ),
        h(
            "button",
            {
                type: "button",
                style: {
                    alignSelf: "flex-start",
                    padding: "0.5rem 1rem",
                    border: "1px solid #d1d5db",
                    borderRadius: "0.375rem",
                },
            },
            "Bottom action",
        ),
    );
}

export default function register(plugin) {
    plugin.register("ui", {
        mount: PluginUIMountPoint.SETTINGS_TAB,
        label: "Tall Plugin",
        component: TallSettingsTab,
    });
}
