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
    setCompletedOrder: (
        order: Order,
        paymentMethod: PaymentMethod,
        changeDueCents?: bigint | null,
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
    setCompletedOrder: (order, paymentMethod, changeDueCents = null) => {
        saveReceiptSnapshot({
            completedOrder: order,
            paymentMethod,
            changeDueCents,
        });
        set({ completedOrder: order, paymentMethod, changeDueCents });
    },
    clearCompletedOrder: () => {
        clearReceiptSnapshot();
        set({
            completedOrder: null,
            paymentMethod: null,
            changeDueCents: null,
        });
    },
}));
