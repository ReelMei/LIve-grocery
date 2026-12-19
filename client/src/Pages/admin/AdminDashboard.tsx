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
import { fetchAdminDashboard } from "../../services/orderApi";
import type { AdminDashboardResponse } from "../../Types";
import {
    FULFILLMENT_COLORS,
    FULFILLMENT_LABELS,
    PAYMENT_LABELS,
} from "../../utils/orderStatus";
import { formatNairaFromKobo } from "../../utils/portions";

export default function AdminDashboard() {
    const { state, expireSession } = useAuth();
    const token = state.status === "authenticated" ? state.session.token : undefined;

    const [dashboard, setDashboard] = useState<AdminDashboardResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [reloadKey, setReloadKey] = useState(0);

    useEffect(() => {
        if (!token) return;
        const controller = new AbortController();

        fetchAdminDashboard(token, controller.signal)
            .then((data) => {
                if (controller.signal.aborted) return;
                setDashboard(data);
                setError("");
            })
            .catch((err: unknown) => {
                if (controller.signal.aborted) return;
                if (err instanceof ApiError) {
                    if (err.status === 401) {
                        expireSession(token);
                        return;
                    }
                    setError(err.message);
                } else {
                    setError("Could not load dashboard metrics.");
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
        setReloadKey((k) => k + 1);
    };

    if (loading) return <Loading />;

    if (error && !dashboard) {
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
              },
              {
                  label: "Total Users",
                  value: stats.totalUsers,
                  icon: UsersIcon,
                  accent: "bg-blue-50 text-blue-600",
              },
              {
                  label: "Total Products",
                  value: stats.totalProducts,
                  icon: PackageIcon,
                  accent: "bg-emerald-50 text-emerald-600",
              },
              {
                  label: "Out of Stock",
                  value: stats.outOfStockCount,
                  icon: AlertTriangleIcon,
                  accent: "bg-red-50 text-red-600",
              },
              {
                  label: "Low Stock",
                  value: stats.lowStockCount,
                  icon: AlertCircleIcon,
                  accent: "bg-amber-50 text-amber-600",
              },
              {
                  label: "Payment Exceptions",
                  value: stats.paymentExceptionCount,
                  icon: ShieldAlertIcon,
                  accent: "bg-purple-50 text-purple-600",
              },
          ]
        : [];

    return (
        <div className="space-y-6">
            {error && (
                <div
                    role="alert"
                    className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700 flex items-center justify-between gap-4"
                >
                    <span>{error}</span>
                    <button
                        type="button"
                        onClick={handleRetry}
                        className="px-3 py-1 text-xs font-medium bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors"
                    >
                        Retry
                    </button>
                </div>
            )}

            {/* Stat Cards */}
            <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                {cards.map((card) => (
                    <div
                        key={card.label}
                        className="bg-white rounded-2xl p-5 border border-app-border flex justify-between gap-3"
                    >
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
                    </div>
                ))}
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
