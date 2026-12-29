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
import { UNCONFIRMED_PAYMENT_MESSAGE } from "./pluginTender.ts";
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

function paidOrderBody(label = "Recorded House Account") {
    return {
        id: "ord-1",
        state: "COMPLETED",
        tenders: [
            {
                type: "ACCOUNT",
                pluginTender: {
                    tenderId: "acme-tab",
                    pluginName: "acme",
                    label,
                    reference: "ref-1",
                },
            },
        ],
    };
}

let lastSubmitError: unknown = null;
function PinMount({ submit }: { submit: (input: unknown) => Promise<void> }) {
    const [pin, setPin] = useState("");
    return (
        <div>
            <input
                aria-label="PIN"
                value={pin}
                onChange={(e) => setPin(e.target.value)}
            />
            <button
                onClick={() =>
                    void submit({ pin }).catch((err: unknown) => {
                        lastSubmitError = err;
                    })
                }>
                Charge
            </button>
        </div>
    );
}

function setupLocalWithMount() {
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
}

afterEach(() => {
    cleanup();
    lastSubmitError = null;
    globalThis.fetch = realFetch;
    usePluginStore.setState({ uiMounts: {}, loaded: false });
    useSettingsStore.setState({ deviceId: "", deviceType: "" });
});

describe("PaymentMethodPanel plugin tenders", () => {
    it("trusts an empty backend tender list even when plugin mounts exist", async () => {
        setupLocalWithMount();
        let fetched = false;
        globalThis.fetch = (async (input) => {
            if (String(input).includes("/orders/tenders")) {
                fetched = true;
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
        await waitFor(() => assert.equal(fetched, true));
        assert.deepEqual(
            screen.getAllByRole("button").map((b) => b.textContent),
            ["Cash"],
        );
    });

    it("manages focus, shows one alert on decline, and records persisted tenders[].pluginTender label", async () => {
        const user = userEvent.setup();
        setupLocalWithMount();
        globalThis.fetch = (async (input, init) => {
            const url = String(input);
            if (url.includes("/orders/tenders")) {
                return new Response(JSON.stringify({ tenders: [houseTab] }), {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                });
            }
            const body = JSON.parse(String(init?.body ?? "{}")) as {
                input?: { pin?: string };
            };
            if (body.input?.pin !== "1234") {
                return new Response(JSON.stringify({ message: "Wrong PIN" }), {
                    status: 402,
                    headers: { "Content-Type": "application/json" },
                });
            }
            return new Response(
                JSON.stringify(paidOrderBody("Persisted Tab Label")),
                {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                },
            );
        }) as typeof fetch;

        const paidCalls: Array<{
            method: PaymentMethod;
            label: string | null | undefined;
        }> = [];
        render(
            <MemoryRouter>
                <PaymentMethodPanel
                    order={order}
                    onPaid={(_o, method, _c, label) =>
                        paidCalls.push({ method, label })
                    }
                />
            </MemoryRouter>,
        );

        await user.click(
            await screen.findByRole("button", { name: "House tab" }),
        );
        assert.equal(document.activeElement?.textContent, "House tab");

        await user.type(screen.getByLabelText("PIN"), "0000");
        await user.click(screen.getByRole("button", { name: "Charge" }));

        const alerts = await screen.findAllByRole("alert");
        assert.equal(alerts.length, 1);
        assert.equal(alerts[0].textContent, "Wrong PIN");
        assert.equal(document.activeElement, alerts[0]);
        assert.equal(paidCalls.length, 0);

        await user.click(
            screen.getByRole("button", { name: "Choose another method" }),
        );
        const tabBtn = screen.getByRole("button", { name: "House tab" });
        assert.equal(document.activeElement, tabBtn);

        await user.click(tabBtn);
        await user.type(screen.getByLabelText("PIN"), "1234");
        await user.click(screen.getByRole("button", { name: "Charge" }));

        await waitFor(() => assert.equal(paidCalls.length, 1));
        assert.deepEqual(paidCalls[0], {
            method: "TENDER",
            label: "Persisted Tab Label",
        });
    });

    it("does not call onPaid on unconfirmed or malformed 200 responses and shows a cashier-safe alert", async () => {
        const user = userEvent.setup();
        setupLocalWithMount();
        let attempt = 0;
        globalThis.fetch = (async (input) => {
            if (String(input).includes("/orders/tenders")) {
                return new Response(JSON.stringify({ tenders: [houseTab] }), {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                });
            }
            attempt += 1;
            if (attempt === 1) {
                return new Response(JSON.stringify({ message: "ok" }), {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                });
            }
            return new Response("not-json-html", {
                status: 200,
                headers: { "Content-Type": "text/plain" },
            });
        }) as typeof fetch;

        let paidCount = 0;
        render(
            <MemoryRouter>
                <PaymentMethodPanel
                    order={order}
                    onPaid={() => {
                        paidCount += 1;
                    }}
                />
            </MemoryRouter>,
        );

        await user.click(
            await screen.findByRole("button", { name: "House tab" }),
        );
        await user.click(screen.getByRole("button", { name: "Charge" }));
        let alerts = await screen.findAllByRole("alert");
        assert.equal(alerts.length, 1);
        assert.equal(alerts[0].textContent, UNCONFIRMED_PAYMENT_MESSAGE);
        assert.equal(paidCount, 0);
        assert.equal(
            (lastSubmitError as Error)?.message,
            UNCONFIRMED_PAYMENT_MESSAGE,
        );

        await user.click(screen.getByRole("button", { name: "Charge" }));
        alerts = await screen.findAllByRole("alert");
        assert.equal(alerts.length, 1);
        assert.equal(alerts[0].textContent, UNCONFIRMED_PAYMENT_MESSAGE);
        assert.ok(
            !/SyntaxError|not-json-html/.test(alerts[0].textContent ?? ""),
        );
        assert.equal(paidCount, 0);
    });

    it("falls back to selector label without a TENDER mount and shows status while pending", async () => {
        const user = userEvent.setup();
        useSettingsStore.setState({ deviceId: "d1", deviceType: "LOCAL" });
        usePluginStore.setState({ loaded: true, uiMounts: {} });
        let finishPay: ((r: Response) => void) | null = null;
        globalThis.fetch = (async (input) => {
            if (String(input).includes("/orders/tenders")) {
                return new Response(JSON.stringify({ tenders: [houseTab] }), {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                });
            }
            return new Promise<Response>((resolve) => {
                finishPay = resolve;
            });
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
            screen.getByRole("button", { name: "Pay with House tab" }),
        );

        assert.ok(
            await screen.findByText(/Waiting for House tab to authorize/),
        );
        assert.equal(
            (
                screen.getByRole("button", {
                    name: "Choose another method",
                }) as HTMLButtonElement
            ).disabled,
            true,
        );

        finishPay!(
            new Response(JSON.stringify(paidOrderBody("")), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }),
        );
        await waitFor(() => assert.equal(recordedLabel, "House tab"));
    });
});

describe("PaymentMethodPanel cash", () => {
    /** Opens the cash dialog; `changeDue` is what the backend answers. */
    async function openCash(total: bigint, changeDue?: unknown) {
        const user = userEvent.setup();
        const sent: unknown[] = [];
        const change: Array<bigint | null | undefined> = [];
        useSettingsStore.setState({ deviceId: "d1", deviceType: "LOCAL" });
        globalThis.fetch = (async (input, init) => {
            if (!String(input).endsWith("/pay-cash")) {
                return new Response("{}", { status: 404 });
            }
            sent.push(JSON.parse(String(init?.body)));
            return new Response(
                JSON.stringify({ order: { id: "ord-1" }, changeDue }),
                {
                    status: 200,
                    headers: { "Content-Type": "application/json" },
                },
            );
        }) as typeof fetch;
        render(
            <MemoryRouter>
                <PaymentMethodPanel
                    order={
                        {
                            id: "ord-1",
                            totalMoney: { amount: total, currency: "CAD" },
                        } as Order
                    }
                    onPaid={(_order, _method, changeDueCents) =>
                        change.push(changeDueCents)
                    }
                />
            </MemoryRouter>,
        );
        await user.click(screen.getByRole("button", { name: "Cash" }));
        const input = screen.getByPlaceholderText("Amount tendered");
        const confirm = () =>
            screen.getByRole<HTMLButtonElement>("button", { name: "Confirm" });
        return { user, sent, change, input, confirm };
    }

    it("takes the exact amount with no change", async () => {
        const till = await openCash(500n, { amount: "0", currency: "CAD" });
        await till.user.type(till.input, "5");
        assert.ok(screen.getByText("Change due: $0.00"));
        await till.user.click(till.confirm());
        await waitFor(() => assert.deepEqual(till.change, [0n]));
        assert.deepEqual(till.sent, [{ amountTendered: "500" }]);
    });

    it("does not let a short payment through", async () => {
        const till = await openCash(500n);
        await till.user.type(till.input, "4.99");
        assert.equal(till.confirm().disabled, true);
        assert.equal(screen.queryByText(/Change due/), null);
        assert.deepEqual(till.sent, []);
    });

    it("keeps every cent of an amount too large for floating point", async () => {
        const till = await openCash(500n, { amount: "0", currency: "CAD" });
        await till.user.type(till.input, "90071992547409.93");
        await till.user.click(till.confirm());
        await waitFor(() => assert.equal(till.sent.length, 1));
        assert.deepEqual(till.sent, [{ amountTendered: "9007199254740993" }]);
    });

    it("reports the change the backend recorded, not the previewed one", async () => {
        const till = await openCash(500n, { amount: "495", currency: "CAD" });
        await till.user.type(till.input, "10");
        assert.ok(screen.getByText("Change due: $5.00"));
        await till.user.click(till.confirm());
        await waitFor(() => assert.deepEqual(till.change, [495n]));
    });

    it("reports no change when the backend sends none", async () => {
        const till = await openCash(500n);
        await till.user.type(till.input, "10");
        await till.user.click(till.confirm());
        await waitFor(() => assert.deepEqual(till.change, [null]));
    });

    for (const [typed, cents] of [
        [".50", "50"],
        ["12.", "1200"],
    ]) {
        it(`reads ${typed} as ${cents} cents`, async () => {
            const till = await openCash(50n);
            await till.user.type(till.input, typed);
            await till.user.click(till.confirm());
            await waitFor(() =>
                assert.deepEqual(till.sent, [{ amountTendered: cents }]),
            );
        });
    }

    for (const amount of ["10,50", "1,000.00", "10.005", "1e3", "-10", "."]) {
        it(`refuses ${amount}`, async () => {
            const till = await openCash(500n);
            await till.user.type(till.input, amount);
            assert.ok(screen.getByText("Enter dollars and cents, like 12.50"));
            assert.equal(till.confirm().disabled, true);
            assert.equal(screen.queryByText(/Change due/), null);
        });
    }
});
