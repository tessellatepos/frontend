import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { useEffect, useState } from "react";
import { MemoryRouter } from "react-router";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { Customer, Order } from "@tessellatepos/sdk";
import {
    PluginApiError,
    PluginApiMethod,
    PluginUIMountPoint,
    type PluginContext,
} from "@tessellatepos/plugin-sdk";
import { useCartStore } from "@/stores/cart/useCartStore.ts";
import { useOrdersStore } from "@/stores/order/useOrdersStore.ts";
import { usePluginStore } from "@/stores/plugins/pluginStore.ts";
import { useSettingsStore } from "@/stores/settings/useSettingsStore.ts";
import { PluginHost } from "./PluginHost.tsx";

const realFetch = globalThis.fetch;
const sidebar = PluginUIMountPoint.CART_SIDEBAR;

afterEach(() => {
    cleanup();
    globalThis.fetch = realFetch;
    usePluginStore.setState({ uiMounts: {}, plugins: [], loaded: false });
    useCartStore.getState().clearCart();
    useOrdersStore.getState().clearCompletedOrder();
    useOrdersStore.getState().setDiscounts([]);
});

describe("PluginHost", () => {
    it("builds context (customer, orderId, completedOrder) and sorts CART_SIDEBAR mounts", () => {
        useCartStore
            .getState()
            .setCustomer({ id: "c1", given_name: "Ada" } as Customer);
        useOrdersStore
            .getState()
            .setCompletedOrder({ id: "ord-done" } as Order, "CASH");
        useSettingsStore.setState({ backendUrl: "http://localhost:5173" });

        let seen: PluginContext | null = null;
        const MountB = ({ context }: { context: PluginContext }) => {
            seen = context;
            return <div data-testid="sidebar-item">Mount B</div>;
        };
        const MountA = () => <div data-testid="sidebar-item">Mount A</div>;

        usePluginStore.setState({
            loaded: false,
            uiMounts: {
                b: [{ mount: sidebar, order: 10, component: MountB }],
                a: [{ mount: sidebar, order: -1, component: MountA }],
            },
        });
        render(
            <MemoryRouter>
                <PluginHost
                    mount={sidebar}
                    orderId="ord-42"
                />
            </MemoryRouter>,
        );
        assert.equal(screen.queryByTestId("sidebar-item"), null);

        act(() => usePluginStore.setState({ loaded: true }));
        assert.deepEqual(
            screen.getAllByTestId("sidebar-item").map((e) => e.textContent),
            ["Mount A", "Mount B"],
        );
        const ctx = seen as PluginContext | null;
        assert.equal(ctx?.customer?.id, "c1");
        assert.equal(ctx?.orderId, "ord-42");
        assert.equal(ctx?.order.completedOrder?.id, "ord-done");
    });

    it("surfaces PluginApiError from context.api and isolates throwing mounts", async () => {
        useSettingsStore.setState({ backendUrl: "http://localhost:5173" });
        globalThis.fetch = (async () =>
            new Response(JSON.stringify({ code: "declined" }), {
                status: 402,
                headers: { "Content-Type": "application/json" },
            })) as typeof fetch;

        const ApiCaller = ({ context }: { context: PluginContext }) => {
            const [msg, setMsg] = useState("");
            useEffect(() => {
                void context.api
                    .call("/api/charge", PluginApiMethod.POST)
                    .catch((err: unknown) => {
                        if (err instanceof PluginApiError) {
                            setMsg(
                                `${err.status}:${(err.body as { code?: string }).code}`,
                            );
                        }
                    });
            }, [context]);
            return <div data-testid="api-err">{msg}</div>;
        };
        const Broken = () => {
            throw new Error("boom");
        };

        const origErr = console.error;
        console.error = () => {};
        try {
            usePluginStore.setState({
                loaded: true,
                uiMounts: {
                    bad: [{ mount: sidebar, order: -1, component: Broken }],
                    good: [{ mount: sidebar, order: 1, component: ApiCaller }],
                },
            });
            render(
                <MemoryRouter>
                    <PluginHost mount={sidebar} />
                </MemoryRouter>,
            );
            await waitFor(() => {
                assert.equal(
                    screen.getByTestId("api-err").textContent,
                    "402:declined",
                );
            });
        } finally {
            console.error = origErr;
        }
    });
});
