import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { useEffect, useState, type ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import type { Customer, Order } from "@tessellatepos/sdk";
import {
    PluginApiError,
    PluginApiMethod,
    PluginPermission,
    PluginUIMountPoint,
    type PluginContext,
} from "@tessellatepos/plugin-sdk";
import { useCartStore } from "@/stores/cart/useCartStore.ts";
import { useOrdersStore } from "@/stores/order/useOrdersStore.ts";
import { usePluginStore } from "@/stores/plugins/pluginStore.ts";
import { useSettingsStore } from "@/stores/settings/useSettingsStore.ts";
import { pluginMeta } from "@/test/dom.ts";
import { PluginHost } from "./PluginHost.tsx";

const realFetch = globalThis.fetch;
const sidebar = PluginUIMountPoint.CART_SIDEBAR;
const show = (el: ReactNode) => render(<MemoryRouter>{el}</MemoryRouter>);

afterEach(() => {
    cleanup();
    globalThis.fetch = realFetch;
    usePluginStore.setState({ uiMounts: {}, plugins: [], loaded: false });
    useCartStore.getState().clearCart();
    useOrdersStore.getState().clearCompletedOrder();
});

describe("PluginHost", () => {
    it("scopes customer by CUSTOMER grant, sorts CART_SIDEBAR mounts, and clears on reset", () => {
        useCartStore.getState().setCustomer({ id: "c1" } as Customer);
        useOrdersStore
            .getState()
            .setCompletedOrder({ id: "ord-done" } as Order, "CASH");
        useSettingsStore.setState({ backendUrl: "http://localhost:5173" });

        const seen: Record<string, PluginContext> = {};
        const make = (id: string) =>
            function Mount({ context }: { context: PluginContext }) {
                seen[id] = context;
                return (
                    <div data-testid="s">
                        {id}:{context.customer?.id ?? "none"}
                    </div>
                );
            };
        usePluginStore.setState({
            loaded: false,
            plugins: [
                pluginMeta("a", [PluginPermission.CUSTOMER]),
                pluginMeta("b"),
            ],
            uiMounts: {
                b: [{ mount: sidebar, order: 10, component: make("b") }],
                a: [{ mount: sidebar, order: -1, component: make("a") }],
                c: [{ mount: sidebar, order: 20, component: make("c") }],
            },
        });
        show(
            <PluginHost
                mount={sidebar}
                orderId="ord-42"
            />,
        );
        assert.equal(screen.queryByTestId("s"), null);
        act(() => usePluginStore.setState({ loaded: true }));
        const texts = () =>
            screen.getAllByTestId("s").map((e) => e.textContent);
        assert.deepEqual(texts(), ["a:c1", "b:none", "c:none"]);
        assert.equal(seen.a.orderId, "ord-42");
        assert.equal(seen.a.order.completedOrder?.id, "ord-done");
        act(() => useCartStore.getState().clearCart());
        assert.equal(seen.a.customer, null);
        assert.deepEqual(texts(), ["a:none", "b:none", "c:none"]);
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
                    .catch((e: unknown) => {
                        if (e instanceof PluginApiError)
                            setMsg(
                                `${e.status}:${(e.body as { code?: string }).code}`,
                            );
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
            show(<PluginHost mount={sidebar} />);
            await waitFor(() =>
                assert.equal(
                    screen.getByTestId("api-err").textContent,
                    "402:declined",
                ),
            );
        } finally {
            console.error = origErr;
        }
    });
});
