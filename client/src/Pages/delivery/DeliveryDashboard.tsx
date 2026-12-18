import { useEffect, useState } from "react";
import { PackageIcon } from "lucide-react";
import toast from "react-hot-toast";
import { ApiError } from "../../api";
import DeliveryOrderCard from "../../Components/Delivery/DeliveryOrderCard";
import OtpModal from "../../Components/Delivery/OtpModal";
import Loading from "../../Components/Loading";
import { useAuth } from "../../Context/AuthContext";
import {
    acceptCourierOrder,
    advanceCourierOrderStatus,
    fetchCourierOrders,
    verifyCourierOrderOtp,
} from "../../services/orderApi";
import type { CourierOrder } from "../../Types";

export default function DeliveryDashboard() {
    const { state, expireSession } = useAuth();
    const token = state.status === "authenticated" ? state.session.token : undefined;

    const [orders, setOrders] = useState<CourierOrder[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [tab, setTab] = useState<"active" | "completed">("active");
    const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
    const [otpModalOrderId, setOtpModalOrderId] = useState<string | null>(null);
    const [otp, setOtp] = useState("");
    const [otpError, setOtpError] = useState("");
    const [verifyingOtp, setVerifyingOtp] = useState(false);

    useEffect(() => {
        if (!token) return;
        const controller = new AbortController();

        fetchCourierOrders(token, controller.signal)
            .then((fetched) => {
                if (controller.signal.aborted) return;
                setOrders(fetched);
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
                    setError("Could not load assigned deliveries.");
                }
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });

        return () => controller.abort();
    }, [token, expireSession]);

    const replaceOrder = (updated: CourierOrder) => {
        setOrders((prev) => prev.map((o) => (o.id === updated.id ? updated : o)));
    };

    const refreshOrders = (authToken: string) => {
        fetchCourierOrders(authToken)
            .then((fetched) => setOrders(fetched))
            .catch(() => undefined);
    };

    const handleAccept = async (orderId: string) => {
        if (!token || busyOrderId) return;
        setBusyOrderId(orderId);
        setError("");
        try {
            const updated = await acceptCourierOrder(orderId, token);
            replaceOrder(updated);
            toast.success("Order accepted.");
        } catch (err) {
            if (err instanceof ApiError) {
                if (err.status === 401) {
                    expireSession(token);
                    return;
                }
                setError(err.message);
                if (err.status === 403 || err.status === 409) {
                    refreshOrders(token);
                }
            } else {
                setError("Could not accept order.");
            }
        } finally {
            setBusyOrderId(null);
        }
    };

    const handleUpdateStatus = async (
        orderId: string,
        nextStatus: "PACKED" | "OUT_FOR_DELIVERY",
    ) => {
        if (!token || busyOrderId) return;
        setBusyOrderId(orderId);
        setError("");
        try {
            const updated = await advanceCourierOrderStatus(orderId, nextStatus, token);
            replaceOrder(updated);
            toast.success(
                nextStatus === "PACKED" ? "Order marked as packed." : "Order is out for delivery.",
            );
        } catch (err) {
            if (err instanceof ApiError) {
                if (err.status === 401) {
                    expireSession(token);
                    return;
                }
                setError(err.message);
                if (err.status === 403 || err.status === 409) {
                    refreshOrders(token);
                }
            } else {
                setError("Could not update order status.");
            }
        } finally {
            setBusyOrderId(null);
        }
    };

    const handleVerifyOtp = async () => {
        if (!token || !otpModalOrderId || otp.length !== 6 || verifyingOtp) return;
        setVerifyingOtp(true);
        setOtpError("");
        try {
            const updated = await verifyCourierOrderOtp(otpModalOrderId, otp, token);
            replaceOrder(updated);
            setOtpModalOrderId(null);
            setOtp("");
            toast.success("Delivery confirmed!");
        } catch (err) {
            if (err instanceof ApiError) {
                if (err.status === 401) {
                    expireSession(token);
                    return;
                }
                if (err.status === 403 || err.status === 409) {
                    setOtpModalOrderId(null);
                    setOtp("");
                    setError(err.message);
                    refreshOrders(token);
                    return;
                }
                setOtpError(err.message);
            } else {
                setOtpError("Could not verify delivery OTP.");
            }
        } finally {
            setVerifyingOtp(false);
        }
    };

    const activeOrders = orders.filter(
        (o) => o.fulfillmentStatus !== "DELIVERED" && o.fulfillmentStatus !== "CANCELLED",
    );
    const completedOrders = orders.filter((o) => o.fulfillmentStatus === "DELIVERED");
    const visibleOrders = tab === "active" ? activeOrders : completedOrders;

    if (loading) return <Loading />;

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                    <h1 className="text-xl font-semibold text-zinc-900">Deliveries</h1>
                    <p className="text-sm text-zinc-500">
                        Manage your assigned orders and confirm drop-offs with the customer OTP.
                    </p>
                </div>

                <div className="inline-flex rounded-xl bg-white border border-app-border p-1">
                    <button
                        type="button"
                        onClick={() => setTab("active")}
                        className={`px-4 py-1.5 text-sm font-medium rounded-lg transition-colors ${
                            tab === "active"
                                ? "bg-app-green text-white"
                                : "text-zinc-600 hover:text-zinc-900"
                        }`}
                    >
                        Active ({activeOrders.length})
                    </button>
                    <button
                        type="button"
                        onClick={() => setTab("completed")}
                        className={`px-4 py-1.5 text-sm font-medium rounded-lg transition-colors ${
                            tab === "completed"
                                ? "bg-app-green text-white"
                                : "text-zinc-600 hover:text-zinc-900"
                        }`}
                    >
                        Completed ({completedOrders.length})
                    </button>
                </div>
            </div>

            {error && (
                <div role="alert" className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">
                    {error}
                </div>
            )}

            {visibleOrders.length === 0 ? (
                <div className="text-center py-16 bg-white rounded-2xl border border-app-border">
                    <PackageIcon className="size-12 text-app-border mx-auto mb-3" />
                    <h2 className="text-lg font-semibold text-zinc-900 mb-1">
                        {tab === "active" ? "No active deliveries" : "No completed deliveries yet"}
                    </h2>
                    <p className="text-sm text-zinc-500">
                        {tab === "active"
                            ? "New orders assigned to you will appear here."
                            : "Completed deliveries verified with customer OTP will appear here."}
                    </p>
                </div>
            ) : (
                <div className="grid gap-4 md:grid-cols-2">
                    {visibleOrders.map((order) => (
                        <DeliveryOrderCard
                            key={order.id}
                            order={order}
                            tab={tab}
                            busy={busyOrderId === order.id}
                            onAccept={(id) => void handleAccept(id)}
                            onUpdateStatus={(id, status) => void handleUpdateStatus(id, status)}
                            onOpenOtpModal={(id) => {
                                setOtpModalOrderId(id);
                                setOtp("");
                                setOtpError("");
                            }}
                        />
                    ))}
                </div>
            )}

            {otpModalOrderId && (
                <OtpModal
                    setOtpModal={setOtpModalOrderId}
                    otp={otp}
                    setOtp={setOtp}
                    handleComplete={() => void handleVerifyOtp()}
                    submitting={verifyingOtp}
                    error={otpError}
                />
            )}
        </div>
    );
}
