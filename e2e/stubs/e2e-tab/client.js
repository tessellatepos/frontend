// Test-only client bundle, written by hand so it needs no build. Plugin
// bundles get React and the plugin SDK from the host.
const shared = globalThis.__TESSELLATE_SHARED__;
const React = shared.react;
const { PluginUIMountPoint } = shared["@tessellatepos/plugin-sdk"];

const box = {
    margin: "0.75rem",
    padding: "0.75rem",
    borderRadius: "0.5rem",
    border: "1px solid rgb(59 130 246 / 0.35)",
    background: "rgb(59 130 246 / 0.08)",
    fontSize: "0.875rem",
};

// Shows what the host passes in `context`.
function ContextBox({ context, title }) {
    return React.createElement(
        "div",
        { style: box, "data-testid": "e2e-tab-box" },
        React.createElement("strong", null, title),
        React.createElement(
            "div",
            null,
            `customer: ${context.customer ? "attached" : "none"}`,
        ),
        React.createElement(
            "div",
            null,
            `orderId: ${context.orderId ?? "none"}`,
        ),
    );
}

export default function register(plugin) {
    // Registered first but with the higher `order`, so it must show second.
    plugin.register("ui", {
        mount: PluginUIMountPoint.CART_SIDEBAR,
        label: "Second",
        order: 10,
        component: (props) =>
            React.createElement(ContextBox, {
                ...props,
                title: "Mount B (order 10)",
            }),
    });
    plugin.register("ui", {
        mount: PluginUIMountPoint.CART_SIDEBAR,
        label: "First",
        order: -1,
        component: (props) =>
            React.createElement(ContextBox, {
                ...props,
                title: "Mount A (order -1)",
            }),
    });

    // The tender's input screen: a PIN pad reduced to one field.
    plugin.register("ui", {
        mount: PluginUIMountPoint.TENDER,
        tenderId: "e2e-tab-house",
        label: "House tab",
        component: ({ submit }) => {
            const [pin, setPin] = React.useState("");
            const [error, setError] = React.useState("");
            return React.createElement(
                "div",
                { style: box, "data-testid": "e2e-tab-pin" },
                React.createElement("strong", null, "House tab: enter PIN"),
                React.createElement("input", {
                    "aria-label": "PIN",
                    type: "password",
                    value: pin,
                    onChange: (e) => setPin(e.target.value),
                }),
                React.createElement(
                    "button",
                    {
                        onClick: () =>
                            submit({ pin }).catch((e) => setError(e.message)),
                    },
                    "Charge to tab",
                ),
                error && React.createElement("div", { role: "alert" }, error),
            );
        },
    });
}
