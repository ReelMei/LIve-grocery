import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ShieldAlertIcon, TruckIcon } from "lucide-react";
import toast from "react-hot-toast";
import { ApiError } from "../../api";
import Loading from "../../Components/Loading";
import { useAuth } from "../../Context/AuthContext";
import {
    assignOrderToCourier,
    fetchAdminCouriers,
    fetchAdminOrders,
    fetchAdminPaymentExceptions,
    reassignOrderToCourier,
    updateAdminOrderStatus,
} from "../../services/orderApi";
import type {
    AdminCourier,
    AdminOrder,
    AdminOrdersPagination,
    AdminPaymentAttemptDetail,
    AdminPaymentExceptionOrder,
    FulfillmentStatus,
    PaymentStatus,
} from "../../Types";
import {
    formatExceptionReason,
    FULFILLMENT_COLORS,
    FULFILLMENT_LABELS,
    FULFILLMENT_STATUS_VALUES,
    isPaymentExceptionOrder,
    PAYMENT_LABELS,
    PAYMENT_STATUS_VALUES,
} from "../../utils/orderStatus";
import { formatNairaFromKobo } from "../../utils/portions";

type AdminOrderRow = AdminOrder & {
    exceptionCategory?: string;
    exceptionReason?: string;
    paymentAttempts?: AdminPaymentAttemptDetail[];
};

const ORDERS_PAGE_SIZE = 50;

export default function AdminOrders() {
    const { state, expireSession } = useAuth();
    const token = state.status === "authenticated" ? state.session.token : undefined;
    const [searchParams, setSearchParams] = useSearchParams();
    const isExceptionsQueue = searchParams.get("queue") === "exceptions";

    const [orders, setOrders] = useState<AdminOrderRow[]>([]);
    const [pagination, setPagination] = useState<AdminOrdersPagination>({
        total: 0,
        limit: ORDERS_PAGE_SIZE,
        offset: 0,
        hasMore: false,
    });
    const [offset, setOffset] = useState(0);
    const [couriers, setCouriers] = useState<AdminCourier[]>([]);
    const [couriersLoading, setCouriersLoading] = useState(true);
    const [initialLoading, setInitialLoading] = useState(true);
    const [ordersLoading, setOrdersLoading] = useState(false);
    const [ordersError, setOrdersError] = useState("");
    const [couriersError, setCouriersError] = useState("");
    const [actionError, setActionError] = useState("");
    const [fulfillmentFilter, setFulfillmentFilter] = useState<FulfillmentStatus | "">("");
    const [paymentFilter, setPaymentFilter] = useState<PaymentStatus | "">("");
    const [reloadKey, setReloadKey] = useState(0);

    const effectiveFulfillmentFilter: FulfillmentStatus | "" = isExceptionsQueue
        ? ""
        : fulfillmentFilter;
    const effectivePaymentFilter: PaymentStatus | "" = isExceptionsQueue ? "" : paymentFilter;
    const effectiveOffset = isExceptionsQueue ? 0 : offset;

    const fulfillmentFilterRef = useRef(effectiveFulfillmentFilter);
    const isExceptionsQueueRef = useRef(isExceptionsQueue);

    useEffect(() => {
        fulfillmentFilterRef.current = effectiveFulfillmentFilter;
        isExceptionsQueueRef.current = isExceptionsQueue;
    }, [effectiveFulfillmentFilter, isExceptionsQueue]);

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

        fetchAdminCouriers(token, controller.signal)
            .then((fetchedCouriers) => {
                if (controller.signal.aborted) return;
                setCouriers(fetchedCouriers.filter((c) => c.isActive));
                setCouriersError("");
            })
            .catch((err: unknown) => {
                if (controller.signal.aborted) return;
                if (err instanceof ApiError) {
                    if (err.status === 401) {
                        expireSession(token);
                        return;
                    }
                    setCouriersError(err.message);
                } else {
                    setCouriersError("Could not load delivery partners.");
                }
            })
            .finally(() => {
                if (!controller.signal.aborted) setCouriersLoading(false);
            });

        return () => controller.abort();
    }, [token, expireSession, reloadKey]);

    useEffect(() => {
        if (!token) return;
        const controller = new AbortController();

        const loadOrders = isExceptionsQueue
            ? fetchAdminPaymentExceptions(token, controller.signal).then((fetchedOrders) => ({
                  orders: fetchedOrders as AdminOrderRow[],
                  pagination: {
                      total: fetchedOrders.length,
                      limit: fetchedOrders.length || ORDERS_PAGE_SIZE,
                      offset: 0,
                      hasMore: false,
                  },
              }))
            : fetchAdminOrders(
                  token,
                  {
                      ...(effectiveFulfillmentFilter
                          ? { fulfillmentStatus: effectiveFulfillmentFilter }
                          : {}),
                      ...(effectivePaymentFilter ? { paymentStatus: effectivePaymentFilter } : {}),
                      limit: ORDERS_PAGE_SIZE,
                      offset: effectiveOffset,
                  },
                  controller.signal,
              );

        loadOrders
            .then(({ orders: fetchedOrders, pagination: nextPagination }) => {
                if (controller.signal.aborted) return;
                setOrders(fetchedOrders);
                setPagination(nextPagination);
                setOrdersError("");
            })
            .catch((err: unknown) => {
                if (controller.signal.aborted) return;
                if (err instanceof ApiError) {
                    if (err.status === 401) {
                        expireSession(token);
                        return;
                    }
                    setOrders([]);
                    setPagination({
                        total: 0,
                        limit: ORDERS_PAGE_SIZE,
                        offset: 0,
                        hasMore: false,
                    });
                    setOrdersError(err.message);
                } else {
                    setOrders([]);
                    setPagination({
                        total: 0,
                        limit: ORDERS_PAGE_SIZE,
                        offset: 0,
                        hasMore: false,
                    });
                    setOrdersError(
                        isExceptionsQueue
                            ? "Could not load payment exceptions."
                            : "Could not load orders.",
                    );
                }
            })
            .finally(() => {
                if (!controller.signal.aborted) {
                    setInitialLoading(false);
                    setOrdersLoading(false);
                }
            });

        return () => controller.abort();
    }, [
        token,
        expireSession,
        isExceptionsQueue,
        effectiveFulfillmentFilter,
        effectivePaymentFilter,
        effectiveOffset,
        reloadKey,
    ]);

    const handleRetry = () => {
        setOrdersLoading(true);
        setCouriersLoading(true);
        setOrdersError("");
        setCouriersError("");
        setReloadKey((k) => k + 1);
    };

    const setExceptionsQueueParam = (enabled: boolean) => {
        const nextParams = new URLSearchParams(searchParams);
        if (enabled) {
            nextParams.set("queue", "exceptions");
        } else {
            nextParams.delete("queue");
        }
        setSearchParams(nextParams, { replace: true });
    };

    const handleToggleExceptionsQueue = () => {
        setOrdersLoading(true);
        setOffset(0);
        if (!isExceptionsQueue) {
            setFulfillmentFilter("");
            setPaymentFilter("");
            setExceptionsQueueParam(true);
        } else {
            setExceptionsQueueParam(false);
        }
    };

    const handleFulfillmentFilterChange = (value: string) => {
        setOrdersLoading(true);
        setOffset(0);
        if (isExceptionsQueue) setExceptionsQueueParam(false);
        setFulfillmentFilter(value as FulfillmentStatus | "");
    };

    const handlePaymentFilterChange = (value: string) => {
        setOrdersLoading(true);
        setOffset(0);
        if (isExceptionsQueue) setExceptionsQueueParam(false);
        setPaymentFilter(value as PaymentStatus | "");
    };

    const handleClearFilters = () => {
        setOrdersLoading(true);
        setOffset(0);
        if (isExceptionsQueue) setExceptionsQueueParam(false);
        setFulfillmentFilter("");
        setPaymentFilter("");
    };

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
            const currentFilter = fulfillmentFilterRef.current;
            const pruned = Boolean(currentFilter && updated.fulfillmentStatus !== currentFilter);
            setOrders((prev) =>
                prev
                    .map((o) => (o.id === updated.id ? updated : o))
                    .filter((o) => !currentFilter || o.fulfillmentStatus === currentFilter),
            );
            if (pruned) {
                setPagination((prev) => {
                    const nextTotal = Math.max(0, prev.total - 1);
                    const nextPageLength = Math.max(0, orders.length - 1);
                    return {
                        ...prev,
                        total: nextTotal,
                        hasMore: prev.offset + nextPageLength < nextTotal,
                    };
                });
            }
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
                    setOrdersLoading(true);
                    setCouriersLoading(true);
                    setReloadKey((k) => k + 1);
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
        setActionError("");
        try {
            const updated = await updateAdminOrderStatus(orderId, "CONFIRMED", token);
            const inExceptionsQueue = isExceptionsQueueRef.current;
            const currentFilter = fulfillmentFilterRef.current;
            const pruned = inExceptionsQueue
                ? !isPaymentExceptionOrder(updated)
                : Boolean(currentFilter && updated.fulfillmentStatus !== currentFilter);
            setOrders((prev) =>
                prev
                    .map((o) => (o.id === updated.id ? { ...o, ...updated } : o))
                    .filter((o) => {
                        if (inExceptionsQueue) {
                            return isPaymentExceptionOrder(o);
                        }
                        return !currentFilter || o.fulfillmentStatus === currentFilter;
                    }),
            );
            if (!inExceptionsQueue && pruned) {
                setPagination((prev) => {
                    const nextTotal = Math.max(0, prev.total - 1);
                    const nextPageLength = Math.max(0, orders.length - 1);
                    return {
                        ...prev,
                        total: nextTotal,
                        hasMore: prev.offset + nextPageLength < nextTotal,
                    };
                });
            }
            toast.success("Order confirmed for dispatch.");
        } catch (err) {
            if (err instanceof ApiError) {
                if (err.status === 401) {
                    expireSession(token);
                    return;
                }
                setActionError(err.message);
            } else {
                setActionError("Could not update order status.");
            }
        } finally {
            setResolvingOrderId(null);
        }
    };

    if (initialLoading) return <Loading />;

    const loadError = ordersError || couriersError;
    const hasActiveFilters = Boolean(
        isExceptionsQueue || effectiveFulfillmentFilter || effectivePaymentFilter,
    );
    const totalCount = isExceptionsQueue ? orders.length : pagination.total;
    const showPagination = !isExceptionsQueue && (pagination.offset > 0 || pagination.hasMore);

    return (
        <>
            <div className="bg-white rounded-2xl shadow-sm border border-app-border overflow-hidden">
                <div className="px-6 py-5 border-b border-app-border flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                    <div className="flex items-center gap-3">
                        <h1 className="text-xl font-semibold text-zinc-900">Orders</h1>
                        <span className="text-xs text-zinc-500">
                            {ordersLoading
                                ? "Updating..."
                                : showPagination && orders.length > 0
                                  ? `Showing ${pagination.offset + 1}–${pagination.offset + orders.length} of ${totalCount} orders`
                                  : `${totalCount} ${totalCount === 1 ? "order" : "orders"}`}
                        </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                        <button
                            type="button"
                            aria-pressed={isExceptionsQueue}
                            onClick={handleToggleExceptionsQueue}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-xl border transition-colors ${
                                isExceptionsQueue
                                    ? "bg-purple-700 text-white border-purple-700"
                                    : "bg-purple-50 text-purple-800 border-purple-200 hover:bg-purple-100"
                            }`}
                        >
                            <ShieldAlertIcon className="size-3.5" />
                            Payment Exceptions
                        </button>

                        <div className="flex items-center gap-2">
                            <label
                                htmlFor="admin-fulfillment-filter"
                                className="text-xs font-medium text-zinc-600"
                            >
                                Fulfillment
                            </label>
                            <select
                                id="admin-fulfillment-filter"
                                aria-label="Filter by fulfillment status"
                                value={effectiveFulfillmentFilter}
                                onChange={(e) => handleFulfillmentFilterChange(e.target.value)}
                                className="px-3 py-1.5 text-sm rounded-xl border border-app-border bg-white text-zinc-800 focus:border-app-green outline-none"
                            >
                                <option value="">All Fulfillment Statuses</option>
                                {FULFILLMENT_STATUS_VALUES.map((status) => (
                                    <option key={status} value={status}>
                                        {FULFILLMENT_LABELS[status]}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="flex items-center gap-2">
                            <label
                                htmlFor="admin-payment-filter"
                                className="text-xs font-medium text-zinc-600"
                            >
                                Payment
                            </label>
                            <select
                                id="admin-payment-filter"
                                aria-label="Filter by payment status"
                                value={effectivePaymentFilter}
                                onChange={(e) => handlePaymentFilterChange(e.target.value)}
                                className="px-3 py-1.5 text-sm rounded-xl border border-app-border bg-white text-zinc-800 focus:border-app-green outline-none"
                            >
                                <option value="">All Payment Statuses</option>
                                {PAYMENT_STATUS_VALUES.map((status) => (
                                    <option key={status} value={status}>
                                        {PAYMENT_LABELS[status]}
                                    </option>
                                ))}
                            </select>
                        </div>

                        {hasActiveFilters && (
                            <button
                                type="button"
                                onClick={handleClearFilters}
                                className="px-3 py-1.5 text-xs font-medium text-zinc-600 bg-zinc-100 rounded-xl hover:bg-zinc-200 transition-colors"
                            >
                                Clear filters
                            </button>
                        )}
                    </div>
                </div>

                {loadError && (
                    <div
                        role="alert"
                        className="mx-6 mt-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex items-center justify-between gap-4"
                    >
                        <span>{loadError}</span>
                        <button
                            type="button"
                            onClick={handleRetry}
                            className="px-3 py-1 text-xs font-medium bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors shrink-0"
                        >
                            Retry
                        </button>
                    </div>
                )}

                {actionError && (
                    <div
                        role="alert"
                        className="mx-6 mt-4 rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex items-center justify-between gap-4"
                    >
                        <span>{actionError}</span>
                        <button
                            type="button"
                            onClick={() => setActionError("")}
                            className="px-3 py-1 text-xs font-medium bg-red-100 text-red-800 rounded-lg hover:bg-red-200 transition-colors shrink-0"
                        >
                            Dismiss
                        </button>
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
                        <tbody
                            aria-busy={ordersLoading}
                            className={`divide-y divide-app-border transition-opacity ${ordersLoading ? "opacity-50 pointer-events-none" : ""}`}
                        >
                            {orders.length === 0 ? (
                                <tr>
                                    <td colSpan={5} className="px-6 py-8 text-center text-zinc-500">
                                        {hasActiveFilters
                                            ? "No orders match the selected filters."
                                            : "No orders found."}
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
                                    const isException = isPaymentExceptionOrder(order);
                                    const exceptionCode =
                                        order.exceptionCategory ??
                                        order.exceptionReason ??
                                        order.adminReviewReason ??
                                        (order.paymentStatus === "PAID" &&
                                        order.fulfillmentStatus === "CANCELLED"
                                            ? "PAID_AFTER_CANCELLATION_REFUND_REVIEW"
                                            : "ADMIN_REVIEW_REQUIRED");
                                    const attempts: AdminPaymentAttemptDetail[] =
                                        (order as AdminPaymentExceptionOrder).paymentAttempts ?? [];

                                    return (
                                        <tr
                                            key={order.id}
                                            className={`transition-colors ${
                                                isException
                                                    ? "bg-purple-50/30 hover:bg-purple-50/60"
                                                    : "hover:bg-zinc-50/50"
                                            }`}
                                        >
                                            <td className="px-6 py-4 align-top">
                                                <p className="font-semibold text-zinc-900">
                                                    #{order.id.slice(-8).toUpperCase()}
                                                </p>
                                                <p className="text-xs text-zinc-500">
                                                    {new Date(order.createdAt).toLocaleString()}
                                                </p>
                                                {isException && (
                                                    <div className="mt-2 space-y-1.5 whitespace-normal max-w-xs">
                                                        <span
                                                            title={exceptionCode}
                                                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-purple-100 text-purple-800"
                                                        >
                                                            {formatExceptionReason(exceptionCode)}
                                                        </span>
                                                        {attempts.length > 0 && (
                                                            <div className="space-y-1 pt-0.5">
                                                                <p className="text-[11px] font-semibold text-zinc-600">
                                                                    Payment Attempts ({attempts.length})
                                                                </p>
                                                                <ul className="space-y-1">
                                                                    {attempts.map((attempt) => (
                                                                        <li
                                                                            key={attempt.id}
                                                                            className="text-[11px] text-zinc-600 bg-white border border-app-border rounded-lg px-2 py-1"
                                                                        >
                                                                            <div className="flex items-center justify-between gap-2">
                                                                                <span className="font-mono text-[10px] text-zinc-800 break-all">
                                                                                    {attempt.reference}
                                                                                </span>
                                                                                <span className="font-semibold text-zinc-700 shrink-0">
                                                                                    {attempt.status}
                                                                                </span>
                                                                            </div>
                                                                            <div className="text-[10px] text-zinc-500 flex items-center justify-between gap-2 mt-0.5">
                                                                                <span>
                                                                                    {formatNairaFromKobo(
                                                                                        attempt.amountKobo,
                                                                                    )}
                                                                                </span>
                                                                                {attempt.providerStatus && (
                                                                                    <span>
                                                                                        {attempt.providerStatus}
                                                                                    </span>
                                                                                )}
                                                                            </div>
                                                                            {attempt.failureReason && (
                                                                                <p className="text-[10px] text-red-600 mt-0.5">
                                                                                    {attempt.failureReason}
                                                                                </p>
                                                                            )}
                                                                        </li>
                                                                    ))}
                                                                </ul>
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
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
                                                    {PAYMENT_LABELS[order.paymentStatus] ||
                                                        order.paymentStatus}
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
                                                                disabled={ordersLoading}
                                                                onClick={() => {
                                                                    setModalMode("reassign");
                                                                    setAssignOrderId(order.id);
                                                                    setSelectedCourierId("");
                                                                    setReassignReason("");
                                                                    setAssignError("");
                                                                }}
                                                                className="px-2.5 py-1 text-xs font-medium bg-amber-50 text-amber-800 rounded-lg hover:bg-amber-100 transition-colors disabled:opacity-50"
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
                                                        disabled={ordersLoading}
                                                        onClick={() => {
                                                            setModalMode("assign");
                                                            setAssignOrderId(order.id);
                                                            setSelectedCourierId("");
                                                            setReassignReason("");
                                                            setAssignError("");
                                                        }}
                                                        className="px-3 py-1.5 text-xs font-medium bg-indigo-50 text-indigo-700 rounded-lg hover:bg-indigo-100 transition-colors flex items-center gap-1 disabled:opacity-50"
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
                                                            disabled={ordersLoading || resolvingOrderId === order.id}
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

                {showPagination && (() => {
                    const totalPages = Math.max(1, Math.ceil(pagination.total / pagination.limit));
                    const currentPage = Math.min(
                        totalPages,
                        Math.floor(pagination.offset / pagination.limit) + 1,
                    );
                    return (
                    <div className="px-6 py-4 border-t border-app-border flex items-center justify-between gap-4">
                        <span className="text-xs text-zinc-500">
                            Page {currentPage} of {totalPages}
                        </span>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                disabled={ordersLoading || pagination.offset === 0}
                                onClick={() => {
                                    setOrdersLoading(true);
                                    setOffset((prev) => Math.max(0, prev - ORDERS_PAGE_SIZE));
                                }}
                                className="px-3 py-1.5 text-xs font-medium text-zinc-700 bg-zinc-100 rounded-lg hover:bg-zinc-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                Previous
                            </button>
                            <button
                                type="button"
                                disabled={ordersLoading || !pagination.hasMore}
                                onClick={() => {
                                    setOrdersLoading(true);
                                    setOffset((prev) => prev + ORDERS_PAGE_SIZE);
                                }}
                                className="px-3 py-1.5 text-xs font-medium text-zinc-700 bg-zinc-100 rounded-lg hover:bg-zinc-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                                Next
                            </button>
                        </div>
                    </div>
                    );
                })()}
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

                            {couriersLoading ? (
                                <p className="text-sm text-zinc-500 mb-4">
                                    Loading delivery partners...
                                </p>
                            ) : modalCouriers.length === 0 ? (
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
