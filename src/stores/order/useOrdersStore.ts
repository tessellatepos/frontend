import { create } from "zustand";
import type { Discount, Order } from "@tessellatepos/sdk";
import {
    clearReceiptSnapshot,
    loadReceiptSnapshot,
    saveReceiptSnapshot,
    type PaymentMethod,
} from "./receiptStorage.ts";

export type { PaymentMethod };

interface OrdersState {
    discounts: Discount[];
    setDiscounts: (discounts: Discount[]) => void;
    // Set once payment is confirmed; read by the receipt page.
    completedOrder: Order | null;
    paymentMethod: PaymentMethod | null;
    changeDueCents: bigint | null;
    /** The plugin tender's label when paymentMethod is "TENDER". */
    tenderLabel: string | null;
    setCompletedOrder: (
        order: Order,
        paymentMethod: PaymentMethod,
        changeDueCents?: bigint | null,
        tenderLabel?: string | null,
    ) => void;
    clearCompletedOrder: () => void;
}

const initialReceipt = loadReceiptSnapshot();

export const useOrdersStore = create<OrdersState>((set) => ({
    discounts: [],
    setDiscounts: (discounts) => set({ discounts }),
    completedOrder: initialReceipt?.completedOrder ?? null,
    paymentMethod: initialReceipt?.paymentMethod ?? null,
    changeDueCents: initialReceipt?.changeDueCents ?? null,
    tenderLabel: initialReceipt?.tenderLabel ?? null,
    setCompletedOrder: (
        order,
        paymentMethod,
        changeDueCents = null,
        tenderLabel = null,
    ) => {
        saveReceiptSnapshot({
            completedOrder: order,
            paymentMethod,
            changeDueCents,
            tenderLabel,
        });
        set({
            completedOrder: order,
            paymentMethod,
            changeDueCents,
            tenderLabel,
        });
    },
    clearCompletedOrder: () => {
        clearReceiptSnapshot();
        set({
            completedOrder: null,
            paymentMethod: null,
            changeDueCents: null,
            tenderLabel: null,
        });
    },
}));
