import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { useState } from "react";
import { MemoryRouter } from "react-router";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Order } from "@tessellatepos/sdk";
import { PluginUIMountPoint } from "@tessellatepos/plugin-sdk";
import type { PaymentMethod } from "@/stores/order/useOrdersStore.ts";
import { usePluginStore } from "@/stores/plugins/pluginStore.ts";
import { useSettingsStore } from "@/stores/settings/useSettingsStore.ts";
import PaymentMethodPanel from "./PaymentMethodPanel.tsx";

const realFetch = globalThis.fetch;
const order = {
    id: "ord-1",
    totalMoney: { amount: 500n, currency: "USD" },
} as Order;
const houseTab = {
    id: "acme-tab",
    label: "House tab",
    type: "ACCOUNT",
    plugin: "acme",
};

function PinMount({ submit }: { submit: (input: unknown) => Promise<void> }) {
    const [pin, setPin] = useState("");
    return (
        <div>
            <input
                aria-label="PIN"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
            />
            <button onClick={() => void submit({ pin }).catch(() => {})}>
                Charge
            </button>
        </div>
    );
}

afterEach(() => {
    cleanup();
    globalThis.fetch = realFetch;
    usePluginStore.setState({ uiMounts: {}, loaded: false });
    useSettingsStore.setState({ deviceId: "", deviceType: "" });
});

describe("PaymentMethodPanel plugin tenders", () => {
    it("trusts an empty backend tender list even when plugin mounts exist", async () => {
        useSettingsStore.setState({ deviceId: "d1", deviceType: "LOCAL" });
        usePluginStore.setState({
            loaded: true,
            uiMounts: {
                acme: [
                    {
                        mount: PluginUIMountPoint.TENDER,
                        tenderId: "acme-tab",
                        component: PinMount as never,
                    },
                ],
            },
        });
        let tendersFetched = false;
        globalThis.fetch = (async (input) => {
            if (String(input).includes("/orders/tenders")) {
                tendersFetched = true;
                return new Response(JSON.stringify({ tenders: [] }), {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                });
            }
            return new Response("{}", { status: 404 });
        }) as typeof fetch;

        render(
            <MemoryRouter>
                <PaymentMethodPanel
                    order={order}
                    onPaid={() => {}}
                />
            </MemoryRouter>,
        );

        await waitFor(() => assert.equal(tendersFetched, true));
        assert.ok(screen.getByRole("button", { name: "Cash" }));
        assert.equal(screen.queryByRole("button", { name: "House tab" }), null);
    });

    it("lists backend tenders, shows decline messages, and records the tender label on success", async () => {
        const user = userEvent.setup();
        useSettingsStore.setState({ deviceId: "d1", deviceType: "LOCAL" });
        usePluginStore.setState({
            loaded: true,
            uiMounts: {
                acme: [
                    {
                        mount: PluginUIMountPoint.TENDER,
                        tenderId: "acme-tab",
                        component: PinMount as never,
                    },
                ],
            },
        });

        globalThis.fetch = (async (input, init) => {
            const url = String(input);
            if (url.includes("/orders/tenders")) {
                return new Response(JSON.stringify({ tenders: [houseTab] }), {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                });
            }
            if (url.includes("/pay-plugin/acme-tab")) {
                const body = JSON.parse(String(init?.body ?? "{}")) as {
                    input?: { pin?: string };
                };
                if (body.input?.pin !== "1234") {
                    return new Response(
                        JSON.stringify({ message: "Wrong PIN" }),
                        {
                            status: 402,
                            headers: { "Content-Type": "application/json" },
                        },
                    );
                }
                return new Response(
                    JSON.stringify({
                        id: "ord-1",
                        state: "COMPLETED",
                        pluginTender: { label: "House tab" },
                    }),
                    {
                        status: 200,
                        headers: { "Content-Type": "application/json" },
                    },
                );
            }
            return new Response("{}", { status: 404 });
        }) as typeof fetch;

        const paidCalls: Array<{
            method: PaymentMethod;
            label: string | null | undefined;
        }> = [];
        render(
            <MemoryRouter>
                <PaymentMethodPanel
                    order={order}
                    onPaid={(_o, method, _chg, label) =>
                        paidCalls.push({ method, label })
                    }
                />
            </MemoryRouter>,
        );

        await user.click(
            await screen.findByRole("button", { name: "House tab" }),
        );
        await user.type(screen.getByLabelText("PIN"), "0000");
        await user.click(screen.getByRole("button", { name: "Charge" }));

        const alert = await screen.findByRole("alert");
        assert.equal(alert.textContent, "Wrong PIN");
        assert.equal(paidCalls.length, 0);

        await user.clear(screen.getByLabelText("PIN"));
        await user.type(screen.getByLabelText("PIN"), "1234");
        await user.click(screen.getByRole("button", { name: "Charge" }));

        await waitFor(() => assert.equal(paidCalls.length, 1));
        assert.deepEqual(paidCalls[0], {
            method: "TENDER",
            label: "House tab",
        });
    });

    it("falls back to a direct pay button without a TENDER mount and supports going back", async () => {
        const user = userEvent.setup();
        useSettingsStore.setState({ deviceId: "d1", deviceType: "LOCAL" });
        usePluginStore.setState({ loaded: true, uiMounts: {} });
        globalThis.fetch = (async (input) => {
            const url = String(input);
            if (url.includes("/orders/tenders")) {
                return new Response(JSON.stringify({ tenders: [houseTab] }), {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                });
            }
            return new Response(
                JSON.stringify({ id: "ord-1", state: "COMPLETED" }),
                {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                },
            );
        }) as typeof fetch;

        let recordedLabel: string | null | undefined;
        render(
            <MemoryRouter>
                <PaymentMethodPanel
                    order={order}
                    onPaid={(_o, _m, _c, label) => {
                        recordedLabel = label;
                    }}
                />
            </MemoryRouter>,
        );

        await user.click(
            await screen.findByRole("button", { name: "House tab" }),
        );
        await user.click(
            screen.getByRole("button", { name: "Choose another method" }),
        );
        await user.click(screen.getByRole("button", { name: "House tab" }));
        await user.click(
            screen.getByRole("button", { name: "Pay with House tab" }),
        );

        await waitFor(() => assert.equal(recordedLabel, "House tab"));
    });
});
