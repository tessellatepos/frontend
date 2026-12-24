// Twins: mobile-app/readerTranscript.ts and frontend/src/test/readerTranscript.ts.
// prettier-ignore
export const transcript = {
    start: { type: "START_PAYMENT", orderId: "ord-1", amount: "500" },
    decline: { type: "PAYMENT_FAILED", orderId: "ord-1", reason: "Card declined" },
    retry: { type: "START_PAYMENT", orderId: "ord-1", amount: "500" },
    approval: { type: "PAYMENT_RESULT", orderId: "ord-1", paymentId: "sq-pay-retry" },
    confirmations: ["sq-pay-retry"],
    receipts: ["ord-1"],
} as const;
