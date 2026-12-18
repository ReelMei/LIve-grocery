import { useEffect, useState } from "react";
import { TruckIcon } from "lucide-react";
import toast from "react-hot-toast";
import { ApiError } from "../../api";
import Loading from "../../Components/Loading";
import { useAuth } from "../../Context/AuthContext";
import {
    assignOrderToCourier,
    fetchAdminCouriers,
    fetchAdminOrders,
    reassignOrderToCourier,
    updateAdminOrderStatus,
} from "../../services/orderApi";
import type { AdminCourier, AdminOrder, FulfillmentStatus } from "../../Types";
import { formatNairaFromKobo } from "../../utils/portions";

const FULFILLMENT_LABELS: Record<FulfillmentStatus, string> = {
    AWAITING_PAYMENT: "Awaiting Payment",
    CONFIRMED: "Confirmed",
    ADMIN_REVIEW: "Admin Review",
    ASSIGNED: "Assigned",
    PACKED: "Packed",
    OUT_FOR_DELIVERY: "Out for Delivery",
    DELIVERED: "Delivered",
    CANCELLED: "Cancelled",
};

const FULFILLMENT_COLORS: Record<FulfillmentStatus, string> = {
    AWAITING_PAYMENT: "bg-zinc-100 text-zinc-700",
    CONFIRMED: "bg-amber-100 text-amber-800",
    ADMIN_REVIEW: "bg-orange-100 text-orange-800",
    ASSIGNED: "bg-indigo-100 text-indigo-800",
    PACKED: "bg-cyan-100 text-cyan-800",
    OUT_FOR_DELIVERY: "bg-purple-100 text-purple-800",
    DELIVERED: "bg-green-100 text-green-800",
    CANCELLED: "bg-red-100 text-red-800",
};

export default function AdminOrders() {
    const { state, expireSession } = useAuth();
    const token = state.status === "authenticated" ? state.session.token : undefined;

    const [orders, setOrders] = useState<AdminOrder[]>([]);
    const [couriers, setCouriers] = useState<AdminCourier[]>([]);
    const [loading, setLoading] = useState(true);
    const [pageError, setPageError] = useState("");
    const [assignOrderId, setAssignOrderId] = useState<string | null>(null);
    const [modalMode, setModalMode] = useState<"assign" | "reassign">("assign");
    const [selectedCourierId, setSelectedCourierId] = useState("");
    const [reassignReason, setReassignReason] = useState("");
    const [assigning, setAssigning] = useState(false);
    const [assignError, setAssignError] = useState("");
    const [resolvingOrderId, setResolvingOrderId] = useState<string | null>(null);

    useEffect(() => {
        if (!token) return;
        const controller = new AbortController();

        Promise.all([
            fetchAdminOrders(token, controller.signal),
            fetchAdminCouriers(token, controller.signal),
        ])
            .then(([fetchedOrders, fetchedCouriers]) => {
                if (controller.signal.aborted) return;
                setOrders(fetchedOrders);
                setCouriers(fetchedCouriers.filter((c) => c.isActive));
                setPageError("");
            })
            .catch((err: unknown) => {
                if (controller.signal.aborted) return;
                if (err instanceof ApiError) {
                    if (err.status === 401) {
                        expireSession(token);
                        return;
                    }
                    setPageError(err.message);
                } else {
                    setPageError("Could not load orders.");
                }
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });

        return () => controller.abort();
    }, [token, expireSession]);

    const activeModalOrder = assignOrderId
        ? orders.find((o) => o.id === assignOrderId) ?? null
        : null;
    const modalCouriers =
        modalMode === "reassign" && activeModalOrder?.deliveryPartner
            ? couriers.filter((c) => c.id !== activeModalOrder.deliveryPartner?.id)
            : couriers;

    const closeCourierModal = () => {
        if (assigning) return;
        setAssignOrderId(null);
        setSelectedCourierId("");
        setReassignReason("");
        setAssignError("");
    };

    const handleAssign = async () => {
        if (!token || !assignOrderId || !selectedCourierId || assigning) return;
        setAssigning(true);
        setAssignError("");
        try {
            const updated =
                modalMode === "reassign"
                    ? await reassignOrderToCourier(
                          assignOrderId,
                          selectedCourierId,
                          token,
                          reassignReason,
                      )
                    : await assignOrderToCourier(assignOrderId, selectedCourierId, token);
            setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
            toast.success(
                modalMode === "reassign"
                    ? "Delivery partner reassigned!"
                    : "Delivery partner assigned!",
            );
            setAssignOrderId(null);
            setSelectedCourierId("");
            setReassignReason("");
        } catch (err) {
            if (err instanceof ApiError) {
                if (err.status === 401) {
                    expireSession(token);
                    return;
                }
                setAssignError(err.message);
                if (err.status === 409) {
                    setSelectedCourierId("");
                    Promise.all([fetchAdminOrders(token), fetchAdminCouriers(token)])
                        .then(([refreshedOrders, refreshedCouriers]) => {
                            setOrders(refreshedOrders);
                            setCouriers(refreshedCouriers.filter((c) => c.isActive));
                        })
                        .catch(() => undefined);
                }
            } else {
                setAssignError(
                    modalMode === "reassign"
                        ? "Could not reassign delivery partner."
                        : "Could not assign delivery partner.",
                );
            }
        } finally {
            setAssigning(false);
        }
    };

    const handleResolveReview = async (orderId: string) => {
        if (!token || resolvingOrderId) return;
        setResolvingOrderId(orderId);
        setPageError("");
        try {
            const updated = await updateAdminOrderStatus(orderId, "CONFIRMED", token);
            setOrders((prev) =>
                prev.map((o) => (o.id === updated.id ? { ...o, ...updated } : o)),
            );
            toast.success("Order confirmed for dispatch.");
        } catch (err) {
            if (err instanceof ApiError) {
                if (err.status === 401) {
                    expireSession(token);
                    return;
                }
                setPageError(err.message);
            } else {
                setPageError("Could not update order status.");
            }
        } finally {
            setResolvingOrderId(null);
        }
    };

    if (loading) return <Loading />;

    return (
        <>
            <div className="bg-white rounded-2xl shadow-sm border border-app-border overflow-hidden">
                <div className="px-6 py-5 border-b border-app-border flex items-center justify-between gap-4">
                    <h1 className="text-xl font-semibold text-zinc-900">Orders</h1>
                    <span className="text-xs text-zinc-500">
                        {orders.length} {orders.length === 1 ? "order" : "orders"}
                    </span>
                </div>

                {pageError && (
                    <div role="alert" className="mx-6 mt-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
                        {pageError}
                    </div>
                )}

                <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm whitespace-nowrap">
                        <thead className="bg-app-cream/50 text-zinc-500 uppercase text-xs font-semibold">
                            <tr>
                                <th className="px-6 py-4">Order Details</th>
                                <th className="px-6 py-4">Customer</th>
                                <th className="px-6 py-4">Total</th>
                                <th className="px-6 py-4">Delivery Partner</th>
                                <th className="px-6 py-4">Status</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-app-border">
                            {orders.length === 0 ? (
                                <tr>
                                    <td colSpan={5} className="px-6 py-8 text-center text-zinc-500">
                                        No orders found.
                                    </td>
                                </tr>
                            ) : (
                                orders.map((order) => {
                                    const canAssign =
                                        order.paymentStatus === "PAID" &&
                                        order.fulfillmentStatus === "CONFIRMED" &&
                                        !order.deliveryPartner;
                                    const canReassign =
                                        order.fulfillmentStatus === "ASSIGNED" &&
                                        Boolean(order.deliveryPartner) &&
                                        !order.courierAcceptedAt;
                                    const isAcceptedAssigned =
                                        order.fulfillmentStatus === "ASSIGNED" &&
                                        Boolean(order.deliveryPartner) &&
                                        Boolean(order.courierAcceptedAt);
                                    const canResolveReview =
                                        order.paymentStatus === "PAID" &&
                                        order.fulfillmentStatus === "ADMIN_REVIEW";

                                    return (
                                        <tr key={order.id} className="hover:bg-zinc-50/50 transition-colors">
                                            <td className="px-6 py-4">
                                                <p className="font-semibold text-zinc-900">
                                                    #{order.id.slice(-8).toUpperCase()}
                                                </p>
                                                <p className="text-xs text-zinc-500">
                                                    {new Date(order.createdAt).toLocaleString()}
                                                </p>
                                            </td>
                                            <td className="px-6 py-4">
                                                <p className="font-medium text-zinc-900">
                                                    {order.user?.name || "Unknown User"}
                                                </p>
                                                <p className="text-xs text-zinc-500">
                                                    {order.user?.email || "No email"}
                                                </p>
                                            </td>
                                            <td className="px-6 py-4 font-medium text-zinc-900">
                                                {formatNairaFromKobo(order.totalKobo)}
                                                <p className="text-[11px] font-normal text-zinc-500">
                                                    {order.paymentStatus}
                                                </p>
                                            </td>
                                            <td className="px-6 py-4">
                                                {order.deliveryPartner ? (
                                                    <div className="flex items-center gap-3">
                                                        <div className="flex items-center gap-2">
                                                            <div className="size-6 rounded-full bg-app-green flex-center">
                                                                <span className="text-white text-[10px] font-semibold">
                                                                    {order.deliveryPartner.name?.charAt(0)}
                                                                </span>
                                                            </div>
                                                            <div>
                                                                <p className="text-xs font-medium text-zinc-900">
                                                                    {order.deliveryPartner.name}
                                                                </p>
                                                                <p className="text-[10px] text-zinc-500">
                                                                    {order.deliveryPartner.phone}
                                                                </p>
                                                            </div>
                                                        </div>
                                                        {canReassign && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setModalMode("reassign");
                                                                    setAssignOrderId(order.id);
                                                                    setSelectedCourierId("");
                                                                    setReassignReason("");
                                                                    setAssignError("");
                                                                }}
                                                                className="px-2.5 py-1 text-xs font-medium bg-amber-50 text-amber-800 rounded-lg hover:bg-amber-100 transition-colors"
                                                            >
                                                                Reassign
                                                            </button>
                                                        )}
                                                        {isAcceptedAssigned && (
                                                            <button
                                                                type="button"
                                                                disabled
                                                                title="Courier has already accepted this order"
                                                                className="px-2.5 py-1 text-xs font-medium bg-zinc-100 text-zinc-400 rounded-lg cursor-not-allowed"
                                                            >
                                                                Reassign
                                                            </button>
                                                        )}
                                                    </div>
                                                ) : canAssign ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setModalMode("assign");
                                                            setAssignOrderId(order.id);
                                                            setSelectedCourierId("");
                                                            setReassignReason("");
                                                            setAssignError("");
                                                        }}
                                                        className="px-3 py-1.5 text-xs font-medium bg-indigo-50 text-indigo-700 rounded-lg hover:bg-indigo-100 transition-colors flex items-center gap-1"
                                                    >
                                                        <TruckIcon className="size-3" /> Assign
                                                    </button>
                                                ) : (
                                                    <span className="text-xs text-zinc-400">Unassigned</span>
                                                )}
                                            </td>
                                            <td className="px-6 py-4">
                                                <div className="flex items-center gap-2">
                                                    <span
                                                        className={`px-3 py-1 rounded-full text-xs font-semibold ${FULFILLMENT_COLORS[order.fulfillmentStatus] || "bg-zinc-100 text-zinc-800"}`}
                                                    >
                                                        {FULFILLMENT_LABELS[order.fulfillmentStatus] || order.fulfillmentStatus}
                                                    </span>
                                                    {canResolveReview && (
                                                        <button
                                                            type="button"
                                                            disabled={resolvingOrderId === order.id}
                                                            onClick={() => void handleResolveReview(order.id)}
                                                            className="px-2.5 py-1 text-xs font-medium bg-app-green/10 text-app-green rounded-lg hover:bg-app-green/20 transition-colors disabled:opacity-50"
                                                        >
                                                            {resolvingOrderId === order.id ? "Confirming..." : "Confirm"}
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {assignOrderId && (
                <>
                    <div
                        className="fixed inset-0 bg-app-cream/80 backdrop-blur z-50"
                        onClick={closeCourierModal}
                    />
                    <div className="fixed inset-0 z-50 flex-center p-4">
                        <div
                            role="dialog"
                            aria-modal="true"
                            aria-labelledby="assign-courier-title"
                            className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-lg border border-app-border animate-fade-in"
                        >
                            <h2 id="assign-courier-title" className="text-lg font-semibold text-app-green mb-4">
                                {modalMode === "reassign"
                                    ? "Reassign Delivery Partner"
                                    : "Assign Delivery Partner"}
                            </h2>

                            {assignError && (
                                <p role="alert" className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2 mb-4">
                                    {assignError}
                                </p>
                            )}

                            {modalCouriers.length === 0 ? (
                                <p className="text-sm text-zinc-500 mb-4">
                                    {modalMode === "reassign"
                                        ? "No other active delivery partners are available for reassignment."
                                        : "No active delivery partners. Please onboard or activate a partner first."}
                                </p>
                            ) : (
                                <div className="space-y-2 mb-4 max-h-60 overflow-y-auto">
                                    {modalCouriers.map((courier) => (
                                        <label
                                            key={courier.id}
                                            className={`flex items-center gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                                                selectedCourierId === courier.id
                                                    ? "border-app-green bg-app-green/5"
                                                    : "border-app-border hover:bg-app-cream"
                                            }`}
                                        >
                                            <input
                                                type="radio"
                                                name="courier"
                                                value={courier.id}
                                                checked={selectedCourierId === courier.id}
                                                onChange={() => setSelectedCourierId(courier.id)}
                                                className="text-app-green"
                                            />
                                            <div className="size-8 rounded-full bg-app-green flex-center shrink-0">
                                                <span className="text-white text-xs font-semibold">
                                                    {courier.name.charAt(0)}
                                                </span>
                                            </div>
                                            <div className="min-w-0">
                                                <p className="text-sm font-medium text-zinc-900 truncate">
                                                    {courier.name}
                                                </p>
                                                <p className="text-xs text-zinc-500 capitalize">
                                                    {courier.vehicleType || "bike"} • {courier.phone}
                                                </p>
                                            </div>
                                        </label>
                                    ))}
                                </div>
                            )}

                            {modalMode === "reassign" && (
                                <div className="mb-4">
                                    <label
                                        htmlFor="reassign-reason"
                                        className="block text-xs font-medium text-zinc-600 mb-1"
                                    >
                                        Reason (optional)
                                    </label>
                                    <input
                                        id="reassign-reason"
                                        type="text"
                                        value={reassignReason}
                                        onChange={(e) => setReassignReason(e.target.value)}
                                        maxLength={500}
                                        placeholder="e.g. Courier unavailable"
                                        className="w-full px-3 py-2 text-sm rounded-xl border border-app-border focus:border-app-green outline-none"
                                    />
                                </div>
                            )}

                            <div className="flex gap-2">
                                <button
                                    type="button"
                                    disabled={assigning}
                                    onClick={closeCourierModal}
                                    className="flex-1 py-2.5 text-sm font-medium text-zinc-600 bg-zinc-100 rounded-xl hover:bg-zinc-200 transition-colors disabled:opacity-50"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="button"
                                    onClick={() => void handleAssign()}
                                    disabled={!selectedCourierId || assigning}
                                    className="flex-1 py-2.5 text-sm font-medium text-white bg-app-green rounded-xl hover:bg-app-green-light transition-colors disabled:opacity-50"
                                >
                                    {assigning
                                        ? modalMode === "reassign"
                                            ? "Reassigning..."
                                            : "Assigning..."
                                        : modalMode === "reassign"
                                          ? "Confirm Reassignment"
                                          : "Confirm Assignment"}
                                </button>
                            </div>
                        </div>
                    </div>
                </>
            )}
        </>
    );
}
