import { afterEach, it } from "node:test";
import assert from "node:assert/strict";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Order } from "@tessellatepos/sdk";
import { transcript as tx } from "@/test/readerTranscript";
import PaymentMethodPanel from "./PaymentMethodPanel";

const original = globalThis.fetch;
Object.assign(globalThis, { NodeFilter: window.NodeFilter });
afterEach(() => {
    cleanup();
    globalThis.fetch = original;
    Reflect.deleteProperty(window, "ReactNativeWebView");
});
const order = {
    id: tx.start.orderId,
    totalMoney: { amount: 500n, currency: "USD" },
} as Order;
async function setup(target: Window | Document, drop = false) {
    const starts: unknown[] = [],
        confirmations: string[] = [],
        receipts: string[] = [];
    const user = userEvent.setup();
    const click = (name: string) =>
        user.click(screen.getByRole("button", { name }));
    Object.assign(window, {
        ReactNativeWebView: {
            postMessage: (msg: string) => starts.push(JSON.parse(msg)),
        },
    });
    globalThis.fetch = (async (url, init) => {
        if (String(url).endsWith("/tenders"))
            return Response.json({ tenders: [] });
        if (!confirmations.length && !init?.method)
            return Response.json({ id: order.id, state: "OPEN" });
        if (String(url).endsWith("/pay-mobile-reader")) {
            confirmations.push(JSON.parse(String(init?.body)).paymentId);
            if (drop) throw new Error("lost response");
        }
        return Response.json({
            id: order.id,
            state: "COMPLETED",
            tenders: [{ type: "CARD", paymentId: tx.approval.paymentId }],
        });
    }) as typeof fetch;
    const paid = (result: Order) => {
        receipts.push(result.id!);
    };
    const view = render(
        <PaymentMethodPanel
            order={order}
            onPaid={paid}
        />,
    );
    const send = async (...messages: unknown[]) => {
        await act(async () => {
            for (const data of messages)
                target.dispatchEvent(
                    new window.MessageEvent("message", {
                        origin: "",
                        data: JSON.stringify(data),
                    }),
                );
        });
    };
    await click("Card — Mobile Reader");
    assert.deepEqual(starts, [tx.start]);
    return { starts, confirmations, receipts, click, send, view, paid };
}

for (const target of [window, document]) {
    const os = target === window ? "iOS" : "Android";
    it(os + " accepts a delayed approval from 0.0.3 exactly once", async () => {
        const { send, confirmations, receipts } = await setup(target);
        await send(tx.decline);
        screen.getByText(tx.decline.reason);
        await send(tx.approval, tx.approval, tx.decline);
        await send(tx.approval);
        assert.deepEqual(confirmations, tx.confirmations);
        assert.deepEqual(receipts, tx.receipts);
    });
    it(os + " retries from the till", async () => {
        const { send, starts, click, confirmations, receipts } =
            await setup(target);
        await send(tx.decline);
        await click("Try again");
        await click("Card — Mobile Reader");
        assert.deepEqual(starts, [tx.start, tx.retry]);
        await send(tx.approval, tx.approval);
        assert.deepEqual(confirmations, tx.confirmations);
        assert.deepEqual(receipts, tx.receipts);
    });
}

it("holds cash until the cashier reconciles a late approval", async () => {
    const { send, click, confirmations, receipts } = await setup(window);
    await send(tx.decline);
    await click("Try again");
    await click("Cash");
    await send(tx.approval);
    screen.getByText(/sq-pay-retry/);
    assert.ok(!screen.queryByText("Confirm"));
    await click("Confirm reader payment");
    await waitFor(() => assert.deepEqual(receipts, tx.receipts));
    assert.deepEqual(confirmations, tx.confirmations);
});

it("recovers a dropped response without charging or confirming twice", async () => {
    const { send, click, starts, confirmations, receipts } = await setup(
        document,
        true,
    );
    await send(tx.approval);
    assert.ok(!screen.queryByText("Try again"));
    await click("Retry confirmation");
    await waitFor(() => assert.deepEqual(receipts, tx.receipts));
    assert.deepEqual(confirmations, tx.confirmations);
    assert.equal(starts.length, 1);
});

it("blocks another payment while cancellation is unresolved", async () => {
    const { send, receipts } = await setup(document);
    await send({ ...tx.decline, reason: "Check Square", unknown: true });
    screen.getByText("Check Square");
    assert.ok(!screen.queryByText("Try again"));
    await send(tx.approval);
    assert.deepEqual(receipts, tx.receipts);
});

it("stops listening when the order changes", async () => {
    const { send, view, paid, confirmations } = await setup(window);
    view.rerender(
        <PaymentMethodPanel
            order={{ ...order, id: "other" }}
            onPaid={paid}
        />,
    );
    await send(tx.approval, { ...tx.approval, orderId: "other" });
    assert.deepEqual(confirmations, []);
});

it("retries the same ID only when the first request never reached the order", async () => {
    const { send, click, starts, confirmations, receipts } = await setup(
        window,
        true,
    );
    await send(tx.approval);
    globalThis.fetch = (async (url, init) => {
        if (String(url).endsWith("/pay-mobile-reader")) {
            confirmations.push(JSON.parse(String(init?.body)).paymentId);
            return Response.json({ id: order.id, state: "COMPLETED" });
        }
        return Response.json({ id: order.id, state: "OPEN" });
    }) as typeof fetch;
    await click("Retry confirmation");
    await waitFor(() => assert.deepEqual(receipts, tx.receipts));
    assert.deepEqual(confirmations, [
        tx.approval.paymentId,
        tx.approval.paymentId,
    ]);
    assert.equal(starts.length, 1);
});

it("blocks a competing terminal completion and keeps the reader ID visible", async () => {
    const { send, click, receipts, confirmations } = await setup(window);
    await send(tx.decline);
    await click("Try again");
    let complete!: (response: Response) => void;
    globalThis.fetch = () =>
        new Promise<Response>((resolve) => {
            complete = resolve;
        });
    await click("Card — Terminal");
    await send(tx.approval);
    await act(async () => {
        complete(Response.json({ status: "COMPLETED" }));
    });
    screen.getByText(/Another payment was recorded/);
    screen.getByText(/sq-pay-retry/);
    assert.ok(!screen.queryByRole("button"));
    assert.deepEqual(receipts, []);
    assert.deepEqual(confirmations, []);
});

it("shows both IDs when two distinct approvals arrive before confirmation", async () => {
    const { send, receipts } = await setup(document);
    await send(tx.approval, { ...tx.approval, paymentId: "another-id" });
    screen.getByText(/sq-pay-retry, another-id/);
    assert.deepEqual(receipts, []);
    assert.ok(!screen.queryByRole("button"));
});

const noCharge = "No charge in Square, choose another method";
const unknown = {
    ...tx.decline,
    reason: "Payment status unknown. Check Square before charging again.",
    unknown: true,
};

it("keeps listening after checking Square and interrupts cash on the same order", async () => {
    const { send, click, starts, confirmations, receipts } =
        await setup(document);
    await send(unknown);
    screen.getByText(/\$5\.00/);
    await click(noCharge);
    await click("Cash");
    screen.getByRole("dialog");
    await send(tx.approval);
    assert.ok(!screen.queryByRole("dialog"));
    screen.getByText(/sq-pay-retry/);
    assert.deepEqual(confirmations, []);
    await click("Confirm reader payment");
    await waitFor(() => assert.deepEqual(receipts, tx.receipts));
    assert.deepEqual(starts, [tx.start]);
});

it("keeps both IDs visible if the reader is restarted after an unknown outcome", async () => {
    const { send, click, starts, confirmations, receipts } =
        await setup(window);
    await send(unknown);
    await click(noCharge);
    await click("Card — Mobile Reader");
    assert.deepEqual(starts, [tx.start, tx.retry]);
    await send(tx.approval);
    await send({ ...tx.approval, paymentId: "second-id" });
    screen.getByText("Multiple reader approvals");
    screen.getByText(/sq-pay-retry, second-id/);
    assert.ok(!screen.queryByRole("button"));
    assert.deepEqual(receipts, []);
    assert.deepEqual(confirmations, []);
});
