import type { FulfillmentStatus, PaymentStatus } from "../Types";

export const FULFILLMENT_STATUS_VALUES: FulfillmentStatus[] = [
    "AWAITING_PAYMENT",
    "CONFIRMED",
    "ADMIN_REVIEW",
    "ASSIGNED",
    "PACKED",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
];

export const PAYMENT_STATUS_VALUES: PaymentStatus[] = [
    "PENDING",
    "PAID",
    "FAILED",
    "EXPIRED",
];

export const FULFILLMENT_LABELS: Record<FulfillmentStatus, string> = {
    AWAITING_PAYMENT: "Awaiting Payment",
    CONFIRMED: "Confirmed",
    ADMIN_REVIEW: "Admin Review",
    ASSIGNED: "Assigned",
    PACKED: "Packed",
    OUT_FOR_DELIVERY: "Out for Delivery",
    DELIVERED: "Delivered",
    CANCELLED: "Cancelled",
};

export const FULFILLMENT_COLORS: Record<FulfillmentStatus, string> = {
    AWAITING_PAYMENT: "bg-zinc-100 text-zinc-700",
    CONFIRMED: "bg-amber-100 text-amber-800",
    ADMIN_REVIEW: "bg-orange-100 text-orange-800",
    ASSIGNED: "bg-indigo-100 text-indigo-800",
    PACKED: "bg-cyan-100 text-cyan-800",
    OUT_FOR_DELIVERY: "bg-purple-100 text-purple-800",
    DELIVERED: "bg-green-100 text-green-800",
    CANCELLED: "bg-red-100 text-red-800",
};

export const PAYMENT_LABELS: Record<PaymentStatus, string> = {
    PENDING: "Pending",
    PAID: "Paid",
    FAILED: "Failed",
    EXPIRED: "Expired",
};

export const EXCEPTION_REASON_LABELS: Record<string, string> = {
    DUPLICATE_PAYMENT_ATTEMPT: "Duplicate Payment Attempt",
    LATE_PAYMENT_INSUFFICIENT_STOCK: "Late Payment (Insufficient Stock)",
    PAID_AFTER_CANCELLATION_REFUND_REVIEW: "Paid After Cancellation (Refund Review)",
    ADMIN_REVIEW_REQUIRED: "Admin Review Required",
    AMOUNT_MISMATCH: "Payment Amount Mismatch",
    CURRENCY_MISMATCH: "Payment Currency Mismatch",
    PAYMENT_EXCEPTION: "Payment Exception",
};

export function formatExceptionReason(reason: string | null | undefined): string {
    const trimmed = reason?.trim();
    if (!trimmed) return "Payment Exception";
    if (Object.prototype.hasOwnProperty.call(EXCEPTION_REASON_LABELS, trimmed)) {
        return EXCEPTION_REASON_LABELS[trimmed];
    }
    const formatted = trimmed
        .split("_")
        .filter(Boolean)
        .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
        .join(" ");
    return formatted || "Payment Exception";
}

export function isPaymentExceptionOrder(order: {
    paymentStatus: PaymentStatus;
    fulfillmentStatus: FulfillmentStatus;
}): boolean {
    return (
        order.fulfillmentStatus === "ADMIN_REVIEW" ||
        (order.paymentStatus === "PAID" && order.fulfillmentStatus === "CANCELLED")
    );
}
