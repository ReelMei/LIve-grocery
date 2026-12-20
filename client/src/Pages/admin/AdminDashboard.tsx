import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
    AlertCircleIcon,
    AlertTriangleIcon,
    PackageIcon,
    ShieldAlertIcon,
    ShoppingBagIcon,
    UsersIcon,
} from "lucide-react";
import { ApiError } from "../../api";
import Loading from "../../Components/Loading";
import { useAuth } from "../../Context/AuthContext";
import {
    fetchAdminDashboard,
    fetchAdminPaymentExceptions,
    fetchAdminStockWarnings,
} from "../../services/orderApi";
import type {
    AdminDashboardResponse,
    AdminPaymentExceptionOrder,
    AdminStockWarningsResponse,
} from "../../Types";
import {
    formatExceptionReason,
    FULFILLMENT_COLORS,
    FULFILLMENT_LABELS,
    PAYMENT_LABELS,
} from "../../utils/orderStatus";
import { formatNairaFromKobo, LOW_STOCK_PORTION_THRESHOLD } from "../../utils/portions";

const DASHBOARD_PANEL_PREVIEW_LIMIT = 6;

export default function AdminDashboard() {
    const { state, expireSession } = useAuth();
    const token = state.status === "authenticated" ? state.session.token : undefined;

    const [dashboard, setDashboard] = useState<AdminDashboardResponse | null>(null);
    const [stockWarnings, setStockWarnings] = useState<AdminStockWarningsResponse | null>(null);
    const [paymentExceptions, setPaymentExceptions] = useState<AdminPaymentExceptionOrder[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [stockWarningsError, setStockWarningsError] = useState("");
    const [paymentExceptionsError, setPaymentExceptionsError] = useState("");
    const [retryingStockWarnings, setRetryingStockWarnings] = useState(false);
    const [retryingPaymentExceptions, setRetryingPaymentExceptions] = useState(false);
    const [reloadKey, setReloadKey] = useState(0);

    useEffect(() => {
        if (!token) return;
        const controller = new AbortController();

        Promise.allSettled([
            fetchAdminDashboard(token, controller.signal),
            fetchAdminStockWarnings(token, controller.signal),
            fetchAdminPaymentExceptions(token, controller.signal, {
                limit: DASHBOARD_PANEL_PREVIEW_LIMIT,
            }),
        ])
            .then(([dashboardResult, stockResult, exceptionsResult]) => {
                if (controller.signal.aborted) return;

                const results = [dashboardResult, stockResult, exceptionsResult];
                for (const result of results) {
                    if (
                        result.status === "rejected" &&
                        result.reason instanceof ApiError &&
                        result.reason.status === 401
                    ) {
                        expireSession(token);
                        return;
                    }
                }

                if (dashboardResult.status === "fulfilled") {
                    setDashboard(dashboardResult.value);
                    setError("");
                } else {
                    const err = dashboardResult.reason;
                    setError(
                        err instanceof ApiError
                            ? err.message
                            : "Could not load dashboard metrics.",
                    );
                }

                if (stockResult.status === "fulfilled") {
                    setStockWarnings(stockResult.value);
                    setStockWarningsError("");
                } else {
                    const err = stockResult.reason;
                    setStockWarningsError(
                        err instanceof ApiError
                            ? err.message
                            : "Could not load stock warnings.",
                    );
                }

                if (exceptionsResult.status === "fulfilled") {
                    setPaymentExceptions(exceptionsResult.value);
                    setPaymentExceptionsError("");
                } else {
                    const err = exceptionsResult.reason;
                    setPaymentExceptionsError(
                        err instanceof ApiError
                            ? err.message
                            : "Could not load payment exceptions.",
                    );
                }
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });

        return () => controller.abort();
    }, [token, expireSession, reloadKey]);

    const handleRetry = () => {
        setLoading(true);
        setError("");
        setStockWarningsError("");
        setPaymentExceptionsError("");
        setReloadKey((k) => k + 1);
    };

    const handleRetryStockWarnings = async () => {
        if (!token || retryingStockWarnings) return;
        setRetryingStockWarnings(true);
        try {
            const result = await fetchAdminStockWarnings(token);
            setStockWarnings(result);
            setStockWarningsError("");
        } catch (err) {
            if (err instanceof ApiError && err.status === 401) {
                expireSession(token);
                return;
            }
            setStockWarningsError(
                err instanceof ApiError ? err.message : "Could not load stock warnings.",
            );
        } finally {
            setRetryingStockWarnings(false);
        }
    };

    const handleRetryPaymentExceptions = async () => {
        if (!token || retryingPaymentExceptions) return;
        setRetryingPaymentExceptions(true);
        try {
            const result = await fetchAdminPaymentExceptions(token, undefined, {
                limit: DASHBOARD_PANEL_PREVIEW_LIMIT,
            });
            setPaymentExceptions(result);
            setPaymentExceptionsError("");
        } catch (err) {
            if (err instanceof ApiError && err.status === 401) {
                expireSession(token);
                return;
            }
            setPaymentExceptionsError(
                err instanceof ApiError ? err.message : "Could not load payment exceptions.",
            );
        } finally {
            setRetryingPaymentExceptions(false);
        }
    };

    if (loading) return <Loading />;

    const hasSiblingData = Boolean(stockWarnings) || paymentExceptions.length > 0;

    if (error && !dashboard && !hasSiblingData) {
        return (
            <div
                role="alert"
                className="bg-red-50 border border-red-200 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
            >
                <div>
                    <h2 className="text-sm font-semibold text-red-800">
                        Failed to load dashboard
                    </h2>
                    <p className="text-sm text-red-700 mt-1">{error}</p>
                </div>
                <button
                    type="button"
                    onClick={handleRetry}
                    className="px-4 py-2 text-sm font-medium bg-red-600 text-white rounded-xl hover:bg-red-700 transition-colors self-start sm:self-auto"
                >
                    Retry
                </button>
            </div>
        );
    }

    const stats = dashboard?.stats;
    const recentOrders = dashboard?.recentOrders ?? [];

    const cards = stats
        ? [
              {
                  label: "Total Orders",
                  value: stats.totalOrders,
                  icon: ShoppingBagIcon,
                  accent: "bg-orange-50 text-orange-600",
                  to: "/admin/orders",
              },
              {
                  label: "Total Users",
                  value: stats.totalUsers,
                  icon: UsersIcon,
                  accent: "bg-blue-50 text-blue-600",
                  to: null,
              },
              {
                  label: "Total Products",
                  value: stats.totalProducts,
                  icon: PackageIcon,
                  accent: "bg-emerald-50 text-emerald-600",
                  to: "/admin/products",
              },
              {
                  label: "Out of Stock",
                  value: stats.outOfStockCount,
                  icon: AlertTriangleIcon,
                  accent: "bg-red-50 text-red-600",
                  to: "/admin/products?stock=out",
              },
              {
                  label: "Low Stock",
                  value: stats.lowStockCount,
                  icon: AlertCircleIcon,
                  accent: "bg-amber-50 text-amber-600",
                  to: "/admin/products?stock=low",
              },
              {
                  label: "Payment Exceptions",
                  value: stats.paymentExceptionCount,
                  icon: ShieldAlertIcon,
                  accent: "bg-purple-50 text-purple-600",
                  to: "/admin/orders?queue=exceptions",
              },
          ]
        : [];

    const totalStockWarningsCount = stockWarnings
        ? stockWarnings.outOfStockCount + stockWarnings.lowStockCount
        : 0;
    const combinedStockWarnings = stockWarnings
        ? [...stockWarnings.outOfStock, ...stockWarnings.lowStock].slice(
              0,
              DASHBOARD_PANEL_PREVIEW_LIMIT,
          )
        : [];
    const topPaymentExceptions = paymentExceptions.slice(0, DASHBOARD_PANEL_PREVIEW_LIMIT);
    const totalPaymentExceptionsCount = Math.max(
        stats?.paymentExceptionCount ?? 0,
        paymentExceptions.length,
    );

    return (
        <div className="space-y-6">
            {error && (
                <div
                    role="alert"
                    className="rounded-2xl bg-red-50 border border-red-200 px-6 py-4 text-sm text-red-700 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
                >
                    <div>
                        <h2 className="text-sm font-semibold text-red-800">
                            Failed to load dashboard
                        </h2>
                        <p className="text-sm text-red-700 mt-0.5">{error}</p>
                    </div>
                    <button
                        type="button"
                        onClick={handleRetry}
                        className="px-4 py-2 text-xs font-medium bg-red-600 text-white rounded-xl hover:bg-red-700 transition-colors self-start sm:self-auto shrink-0"
                    >
                        Retry
                    </button>
                </div>
            )}

            {/* Stat Cards */}
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                {cards.map((card) => {
                    const content = (
                        <>
                            <div>
                                <p className="text-2xl font-semibold text-zinc-900">
                                    {card.value}
                                </p>
                                <p className="text-sm text-app-text-light">{card.label}</p>
                            </div>
                            <div
                                className={`size-10 rounded-xl flex-center shrink-0 ${card.accent}`}
                            >
                                <card.icon className="size-5" />
                            </div>
                        </>
                    );

                    return card.to ? (
                        <Link
                            key={card.label}
                            to={card.to}
                            className="bg-white rounded-2xl p-5 border border-app-border flex justify-between gap-3 hover:border-app-green/40 hover:shadow-sm transition-all"
                        >
                            {content}
                        </Link>
                    ) : (
                        <div
                            key={card.label}
                            className="bg-white rounded-2xl p-5 border border-app-border flex justify-between gap-3"
                        >
                            {content}
                        </div>
                    );
                })}
            </div>

            {/* Actionable Warnings & Payment Exceptions */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Stock Warnings Panel */}
                <section
                    aria-label="Stock Warnings"
                    className="bg-white rounded-2xl border border-app-border overflow-hidden flex flex-col"
                >
                    <div className="px-6 py-4 border-b border-app-border flex items-center justify-between gap-3">
                        <div>
                            <h2 className="text-base font-semibold text-zinc-900">
                                Stock Warnings
                            </h2>
                            <p className="text-xs text-zinc-500">
                                Active products needing restock (0–{LOW_STOCK_PORTION_THRESHOLD}{" "}
                                portions)
                                {totalStockWarningsCount > combinedStockWarnings.length
                                    ? ` · Showing ${combinedStockWarnings.length} of ${totalStockWarningsCount}`
                                    : ""}
                            </p>
                        </div>
                        <Link
                            to="/admin/products?stock=warnings"
                            className="text-sm font-medium text-app-orange hover:text-app-orange-dark transition-colors shrink-0"
                        >
                            Manage Stock →
                        </Link>
                    </div>
                    <div className="p-4 flex-1">
                        {stockWarningsError ? (
                            <div
                                role="alert"
                                className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex items-center justify-between gap-3"
                            >
                                <span>{stockWarningsError}</span>
                                <button
                                    type="button"
                                    disabled={retryingStockWarnings}
                                    onClick={() => void handleRetryStockWarnings()}
                                    className="px-3 py-1 text-xs font-medium bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors shrink-0 disabled:opacity-50"
                                >
                                    {retryingStockWarnings ? "Retrying..." : "Retry"}
                                </button>
                            </div>
                        ) : combinedStockWarnings.length === 0 ? (
                            <p className="text-sm text-zinc-500 py-4 text-center">
                                All active products have healthy stock.
                            </p>
                        ) : (
                            <ul className="divide-y divide-app-border">
                                {combinedStockWarnings.map((item) => {
                                    const isOos = item.warningLevel === "OUT_OF_STOCK";
                                    return (
                                        <li
                                            key={item.id}
                                            className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-3"
                                        >
                                            <div className="min-w-0">
                                                <p className="text-sm font-medium text-zinc-900 truncate">
                                                    {item.name}
                                                </p>
                                                <p className="text-xs text-zinc-500 truncate">
                                                    {item.category} ·{" "}
                                                    {item.availablePortions}{" "}
                                                    {item.availablePortions === 1
                                                        ? "portion"
                                                        : "portions"}
                                                </p>
                                            </div>
                                            <span
                                                className={`px-2.5 py-1 rounded-full text-xs font-semibold shrink-0 ${
                                                    isOos
                                                        ? "bg-red-100 text-red-700"
                                                        : "bg-amber-100 text-amber-800"
                                                }`}
                                            >
                                                {isOos
                                                    ? "0 left — Restock"
                                                    : `${item.availablePortions} left`}
                                            </span>
                                        </li>
                                    );
                                })}
                            </ul>
                        )}
                    </div>
                </section>

                {/* Payment Exceptions Panel */}
                <section
                    aria-label="Payment Exception Queue"
                    className="bg-white rounded-2xl border border-app-border overflow-hidden flex flex-col"
                >
                    <div className="px-6 py-4 border-b border-app-border flex items-center justify-between gap-3">
                        <div>
                            <h2 className="text-base font-semibold text-zinc-900">
                                Payment Exception Queue
                            </h2>
                            <p className="text-xs text-zinc-500">
                                Admin review and paid cancelled orders
                                {totalPaymentExceptionsCount > topPaymentExceptions.length
                                    ? ` · Showing ${topPaymentExceptions.length} of ${totalPaymentExceptionsCount}`
                                    : ""}
                            </p>
                        </div>
                        <Link
                            to="/admin/orders?queue=exceptions"
                            className="text-sm font-medium text-app-orange hover:text-app-orange-dark transition-colors shrink-0"
                        >
                            Review Queue →
                        </Link>
                    </div>
                    <div className="p-4 flex-1">
                        {paymentExceptionsError ? (
                            <div
                                role="alert"
                                className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex items-center justify-between gap-3"
                            >
                                <span>{paymentExceptionsError}</span>
                                <button
                                    type="button"
                                    disabled={retryingPaymentExceptions}
                                    onClick={() => void handleRetryPaymentExceptions()}
                                    className="px-3 py-1 text-xs font-medium bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors shrink-0 disabled:opacity-50"
                                >
                                    {retryingPaymentExceptions ? "Retrying..." : "Retry"}
                                </button>
                            </div>
                        ) : topPaymentExceptions.length === 0 ? (
                            <p className="text-sm text-zinc-500 py-4 text-center">
                                No payment exceptions require review.
                            </p>
                        ) : (
                            <ul className="divide-y divide-app-border">
                                {topPaymentExceptions.map((order) => (
                                    <li
                                        key={order.id}
                                        className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-3"
                                    >
                                        <div className="min-w-0">
                                            <div className="flex items-center gap-2">
                                                <span className="font-mono text-xs font-semibold text-zinc-800">
                                                    #{order.id.slice(-8).toUpperCase()}
                                                </span>
                                                <span className="text-xs text-zinc-500 truncate">
                                                    {order.user?.name || "Unknown User"}
                                                </span>
                                            </div>
                                            <p className="text-xs text-purple-700 font-medium mt-0.5 truncate">
                                                {formatExceptionReason(order.exceptionCategory)}
                                            </p>
                                        </div>
                                        <div className="text-right shrink-0">
                                            <p className="text-sm font-medium text-zinc-900">
                                                {formatNairaFromKobo(order.totalKobo)}
                                            </p>
                                            <span
                                                className={`inline-block mt-0.5 px-2 py-0.5 rounded-full text-[11px] font-semibold ${FULFILLMENT_COLORS[order.fulfillmentStatus] || "bg-zinc-100 text-zinc-600"}`}
                                            >
                                                {FULFILLMENT_LABELS[order.fulfillmentStatus] ||
                                                    order.fulfillmentStatus}
                                            </span>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </section>
            </div>

            {/* Recent Orders */}
            <div className="bg-white rounded-2xl border border-app-border overflow-hidden">
                <div className="px-6 py-5 border-b border-app-border flex items-center justify-between">
                    <h2 className="text-lg font-semibold text-zinc-900">Recent Orders</h2>
                    <Link
                        to="/admin/orders"
                        className="text-sm font-medium text-app-orange hover:text-app-orange-dark transition-colors"
                    >
                        View All →
                    </Link>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm whitespace-nowrap">
                        <thead className="bg-app-cream/50 text-zinc-500 uppercase text-xs font-semibold">
                            <tr>
                                <th className="px-6 py-3">Order ID</th>
                                <th className="px-6 py-3">Customer</th>
                                <th className="px-6 py-3">Items</th>
                                <th className="px-6 py-3">Total</th>
                                <th className="px-6 py-3">Status</th>
                                <th className="px-6 py-3">Date</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-app-border">
                            {recentOrders.length === 0 ? (
                                <tr>
                                    <td
                                        colSpan={6}
                                        className="px-6 py-8 text-center text-zinc-500"
                                    >
                                        No orders yet.
                                    </td>
                                </tr>
                            ) : (
                                recentOrders.map((order) => (
                                    <tr
                                        key={order.id}
                                        className="hover:bg-zinc-50/50 transition-colors"
                                    >
                                        <td className="px-6 py-4 font-mono text-xs text-zinc-500">
                                            #{order.id.slice(-8).toUpperCase()}
                                        </td>
                                        <td className="px-6 py-4">
                                            <p className="font-medium text-zinc-900">
                                                {order.user?.name || "—"}
                                            </p>
                                            <p className="text-xs text-zinc-500">
                                                {order.user?.email || ""}
                                            </p>
                                        </td>
                                        <td className="px-6 py-4 text-zinc-600">
                                            {order.items.length}{" "}
                                            {order.items.length === 1 ? "item" : "items"}
                                        </td>
                                        <td className="px-6 py-4 font-medium text-zinc-900">
                                            {formatNairaFromKobo(order.totalKobo)}
                                            <p className="text-[11px] font-normal text-zinc-500">
                                                {PAYMENT_LABELS[order.paymentStatus] ||
                                                    order.paymentStatus}
                                            </p>
                                        </td>
                                        <td className="px-6 py-4">
                                            <span
                                                className={`px-2.5 py-1 rounded-full text-xs font-semibold ${FULFILLMENT_COLORS[order.fulfillmentStatus] || "bg-zinc-100 text-zinc-600"}`}
                                            >
                                                {FULFILLMENT_LABELS[order.fulfillmentStatus] ||
                                                    order.fulfillmentStatus}
                                            </span>
                                        </td>
                                        <td className="px-6 py-4 text-zinc-500">
                                            {new Date(order.createdAt).toLocaleDateString()}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
