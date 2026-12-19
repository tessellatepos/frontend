// Test-only plugin. The server side registers a house tab tender: PIN 1234
// is approved, anything else is declined. The client side is client.js, which
// has to be copied to dist/client.js next to this file.
export default function register(plugin) {
    plugin.register("tender", {
        id: "e2e-tab-house",
        label: "House tab",
        type: "ACCOUNT",
        authorize({ order, input }) {
            if (input?.pin !== "1234") {
                return { ok: false, reason: "Wrong PIN" };
            }
            return { ok: true, reference: `e2e-tab-${order.referenceId}` };
        },
        reverse() {},
    });
}
