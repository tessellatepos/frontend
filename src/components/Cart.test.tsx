import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { MemoryRouter } from "react-router";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Customer } from "@tessellatepos/sdk";
import {
    PluginPermission,
    PluginUIMountPoint,
    type PluginContext,
} from "@tessellatepos/plugin-sdk";
import { useCartStore } from "@/stores/cart/useCartStore.ts";
import { usePluginStore } from "@/stores/plugins/pluginStore.ts";
import { pluginMeta } from "@/test/dom.ts";
import Cart from "./Cart.tsx";

afterEach(() => {
    cleanup();
    useCartStore.getState().clearCart();
    usePluginStore.setState({ uiMounts: {}, plugins: [], loaded: false });
});

describe("Cart CUSTOMER_PANEL mount", () => {
    it("hides CUSTOMER_PANEL without a customer, renders it when attached, and clears on Clear", async () => {
        const user = userEvent.setup();
        const Panel = ({ context }: { context: PluginContext }) => (
            <div data-testid="cp">
                Loyalty for {context.customer?.given_name}
            </div>
        );
        const mount = PluginUIMountPoint.CUSTOMER_PANEL;
        usePluginStore.setState({
            loaded: true,
            plugins: [pluginMeta("loyalty", [PluginPermission.CUSTOMER])],
            uiMounts: { loyalty: [{ mount, component: Panel }] },
        });
        render(
            <MemoryRouter>
                <Cart />
            </MemoryRouter>,
        );
        assert.equal(screen.queryByTestId("cp"), null);
        act(() =>
            useCartStore.getState().setCustomer({
                id: "c1",
                given_name: "Ada",
                family_name: "Lovelace",
            } as Customer),
        );
        assert.ok(screen.getByText("Ada Lovelace"));
        assert.equal(screen.getByTestId("cp").textContent, "Loyalty for Ada");
        await user.click(screen.getByRole("button", { name: "Clear" }));
        assert.equal(useCartStore.getState().customer, null);
        assert.equal(screen.queryByTestId("cp"), null);
    });
});
