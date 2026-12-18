import { CheckCircleIcon, ClockIcon, MapPinIcon, PackageIcon, PhoneIcon, TruckIcon } from "lucide-react";
import type { CourierOrder, FulfillmentStatus } from "../../Types";
import { formatNairaFromKobo } from "../../utils/portions";

interface DeliveryOrderCardProps {
    order: CourierOrder;
    tab: "active" | "completed";
    busy: boolean;
    onAccept: (orderId: string) => void;
    onUpdateStatus: (orderId: string, status: "PACKED" | "OUT_FOR_DELIVERY") => void;
    onOpenOtpModal: (orderId: string) => void;
}

const STATUS_LABELS: Record<FulfillmentStatus, string> = {
    AWAITING_PAYMENT: "Awaiting Payment",
    CONFIRMED: "Confirmed",
    ADMIN_REVIEW: "Admin Review",
    ASSIGNED: "Assigned",
    PACKED: "Packed",
    OUT_FOR_DELIVERY: "Out for Delivery",
    DELIVERED: "Delivered",
    CANCELLED: "Cancelled",
};

const STATUS_STYLES: Record<FulfillmentStatus, string> = {
    AWAITING_PAYMENT: "bg-zinc-100 text-zinc-600",
    CONFIRMED: "bg-amber-100 text-amber-800",
    ADMIN_REVIEW: "bg-orange-100 text-orange-800",
    ASSIGNED: "bg-indigo-100 text-indigo-800",
    PACKED: "bg-cyan-100 text-cyan-800",
    OUT_FOR_DELIVERY: "bg-purple-100 text-purple-800",
    DELIVERED: "bg-green-100 text-green-800",
    CANCELLED: "bg-red-100 text-red-800",
};

export default function DeliveryOrderCard({
    order,
    tab,
    busy,
    onAccept,
    onUpdateStatus,
    onOpenOtpModal,
}: DeliveryOrderCardProps) {
    const isAccepted = Boolean(order.courierAcceptedAt);

    return (
        <article className="bg-white rounded-2xl border border-app-border overflow-hidden">
            {/* Header */}
            <div className="px-5 py-4 border-b border-app-border flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                    <span className="text-sm font-mono font-semibold text-zinc-700">
                        #{order.id.slice(-8).toUpperCase()}
                    </span>
                    <span
                        className={`px-2.5 py-1 text-xs font-semibold rounded-full ${STATUS_STYLES[order.fulfillmentStatus] || "bg-zinc-100 text-zinc-600"}`}
                    >
                        {STATUS_LABELS[order.fulfillmentStatus] || order.fulfillmentStatus}
                    </span>
                </div>
                <span className="text-sm font-semibold text-zinc-900">
                    {formatNairaFromKobo(order.totalKobo)}
                </span>
            </div>

            {/* Body */}
            <div className="px-5 py-4 space-y-3">
                {/* Customer */}
                <div className="flex items-center gap-2 text-sm">
                    <div className="size-8 rounded-full bg-app-cream flex-center shrink-0">
                        <span className="text-xs font-semibold text-app-green">
                            {order.customer.name.charAt(0)}
                        </span>
                    </div>
                    <div>
                        <p className="font-medium text-zinc-900">{order.customer.name}</p>
                        {order.customer.phone && (
                            <p className="text-xs text-zinc-500 flex items-center gap-1">
                                <PhoneIcon className="size-3" /> {order.customer.phone}
                            </p>
                        )}
                    </div>
                </div>

                {/* Address */}
                <div className="flex items-start gap-2 text-sm text-zinc-600">
                    <MapPinIcon className="size-4 text-app-green shrink-0 mt-0.5" />
                    <p>
                        {order.shippingAddress.label ? `${order.shippingAddress.label} — ` : ""}
                        {order.shippingAddress.address}, {order.shippingAddress.city},{" "}
                        {order.shippingAddress.state} {order.shippingAddress.zip}
                    </p>
                </div>

                {/* Items count */}
                <p className="text-xs text-zinc-500">
                    {order.items.length} {order.items.length === 1 ? "item" : "items"} • PAID
                </p>
            </div>

            {/* Actions */}
            {tab === "active" && (
                <div className="px-5 py-3 border-t border-app-border flex flex-wrap gap-2">
                    {order.fulfillmentStatus === "ASSIGNED" && !isAccepted && (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => onAccept(order.id)}
                            className="px-4 py-2 text-sm font-medium bg-app-green text-white rounded-xl hover:bg-app-green-light transition-colors flex items-center gap-1.5 disabled:opacity-50"
                        >
                            <CheckCircleIcon className="w-3.5 h-3.5" />
                            Accept Order
                        </button>
                    )}

                    {order.fulfillmentStatus === "ASSIGNED" && isAccepted && (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => onUpdateStatus(order.id, "PACKED")}
                            className="px-4 py-2 text-sm font-medium bg-blue-50 text-blue-700 rounded-xl hover:bg-blue-100 transition-colors flex items-center gap-1.5 disabled:opacity-50"
                        >
                            <PackageIcon className="w-3.5 h-3.5" />
                            Mark Packed
                        </button>
                    )}

                    {order.fulfillmentStatus === "PACKED" && (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => onUpdateStatus(order.id, "OUT_FOR_DELIVERY")}
                            className="px-4 py-2 text-sm font-medium bg-purple-50 text-purple-700 rounded-xl hover:bg-purple-100 transition-colors flex items-center gap-1.5 disabled:opacity-50"
                        >
                            <TruckIcon className="w-3.5 h-3.5" />
                            Out for Delivery
                        </button>
                    )}

                    {order.fulfillmentStatus === "OUT_FOR_DELIVERY" && (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={() => onOpenOtpModal(order.id)}
                            className="px-4 py-2 text-sm font-medium bg-green-600 text-white rounded-xl hover:bg-green-700 transition-colors flex items-center gap-1.5 disabled:opacity-50"
                        >
                            <CheckCircleIcon className="w-3.5 h-3.5" />
                            Confirm Delivery
                        </button>
                    )}
                </div>
            )}

            {tab === "completed" && (
                <div className="px-5 py-3 border-t border-app-border">
                    <p className="text-xs text-zinc-500 flex items-center gap-1">
                        <ClockIcon className="size-3" />
                        Delivered{" "}
                        {new Date(order.deliveredAt || order.createdAt).toLocaleString("en-US", {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                        })}
                    </p>
                </div>
            )}
        </article>
    );
}
