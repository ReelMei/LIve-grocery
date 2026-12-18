import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Calendar, ChevronRight, Package } from "lucide-react";
import { ApiError } from "../api";
import Loading from "../Components/Loading";
import { useAuth } from "../Context/AuthContext";
import { fetchMyOrders, retryOrderPayment } from "../services/orderApi";
import type { OrderSummary } from "../Types";
import { formatNairaFromKobo } from "../utils/portions";

type OrderTab = "all" | "pending" | "active" | "review" | "delivered";

const TABS: { key: OrderTab; label: string }[] = [
  { key: "all", label: "All Orders" },
  { key: "pending", label: "Pending Payment" },
  { key: "active", label: "In Progress" },
  { key: "review", label: "Admin Review" },
  { key: "delivered", label: "Delivered" },
];

function getOrderTabGroup(order: OrderSummary): Exclude<OrderTab, "all"> | null {
  if (order.fulfillmentStatus === "CANCELLED") return null;
  if (order.fulfillmentStatus === "DELIVERED") return "delivered";
  if (order.fulfillmentStatus === "ADMIN_REVIEW") return "review";
  if (order.paymentStatus !== "PAID") return "pending";
  return "active";
}

function getStatusBadge(order: OrderSummary): { label: string; className: string } {
  if (order.fulfillmentStatus === "CANCELLED") {
    return { label: "Cancelled", className: "bg-red-100 text-red-700" };
  }
  if (order.paymentStatus === "PENDING") {
    return { label: "Verifying Payment", className: "bg-amber-100 text-amber-800" };
  }
  if (order.paymentStatus === "FAILED") {
    return { label: "Payment Failed", className: "bg-red-100 text-red-700" };
  }
  if (order.paymentStatus === "EXPIRED") {
    return { label: "Payment Expired", className: "bg-red-100 text-red-700" };
  }
  if (order.fulfillmentStatus === "ADMIN_REVIEW") {
    return { label: "Admin Review", className: "bg-amber-100 text-amber-800" };
  }
  if (order.fulfillmentStatus === "DELIVERED") {
    return { label: "Delivered", className: "bg-green-100 text-green-800" };
  }
  if (order.fulfillmentStatus === "OUT_FOR_DELIVERY") {
    return { label: "Out for Delivery", className: "bg-blue-100 text-blue-800" };
  }
  if (order.fulfillmentStatus === "PACKED") {
    return { label: "Packed", className: "bg-blue-100 text-blue-800" };
  }
  if (order.fulfillmentStatus === "ASSIGNED") {
    return { label: "Rider Assigned", className: "bg-blue-100 text-blue-800" };
  }
  return { label: "Paid · Confirmed", className: "bg-green-100 text-green-800" };
}

const MyOrders = () => {
  const { state, expireSession } = useAuth();
  const token = state.status === "authenticated" ? state.session.token : undefined;

  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [activeTab, setActiveTab] = useState<OrderTab>("all");
  const [refreshTick, setRefreshTick] = useState(0);
  const [retryingOrderId, setRetryingOrderId] = useState<string | null>(null);
  const [retryErrors, setRetryErrors] = useState<Record<string, string>>({});
  const retryKeysRef = useRef<Map<string, string>>(new Map());

  const reload = useCallback(() => {
    setLoading(true);
    setLoadError("");
    setRefreshTick((n) => n + 1);
  }, []);

  const handleRetryPayment = useCallback(
    async (orderId: string) => {
      if (!token || retryingOrderId) return;
      setRetryingOrderId(orderId);
      setRetryErrors((prev) => {
        const next = { ...prev };
        delete next[orderId];
        return next;
      });

      let key = retryKeysRef.current.get(orderId);
      if (!key) {
        key = crypto.randomUUID();
        retryKeysRef.current.set(orderId, key);
      }

      try {
        const response = await retryOrderPayment(orderId, key, token);
        if (response.paymentAttempt.authorizationUrl) {
          window.location.assign(response.paymentAttempt.authorizationUrl);
          return;
        }
        setRetryingOrderId(null);
        setRetryErrors((prev) => ({
          ...prev,
          [orderId]: "Could not open Paystack checkout. Please try again.",
        }));
      } catch (error) {
        setRetryingOrderId(null);
        if (error instanceof ApiError) {
          if (error.status === 401) {
            expireSession(token);
            return;
          }
          if (error.status === 502 || error.status === 503) {
            retryKeysRef.current.delete(orderId);
          }
          setRetryErrors((prev) => ({ ...prev, [orderId]: error.message }));
        } else {
          setRetryErrors((prev) => ({
            ...prev,
            [orderId]: "Could not start a new payment session. Please try again.",
          }));
        }
      }
    },
    [token, retryingOrderId, expireSession],
  );

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();

    fetchMyOrders(token, undefined, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) {
          setOrders(list);
          setLoadError("");
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          expireSession(token);
          return;
        }
        setLoadError(error instanceof Error ? error.message : "Could not load your orders.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [token, refreshTick, expireSession]);

  const filteredOrders = useMemo(() => {
    if (activeTab === "all") return orders;
    return orders.filter((order) => getOrderTabGroup(order) === activeTab);
  }, [orders, activeTab]);

  return (
    <div className="min-h-screen bg-app-cream pb-20">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <h1 className="text-2xl font-semibold text-app-green mb-6">My Orders</h1>

        {/* Filter Tabs */}
        <div className="flex gap-2 mb-6 overflow-x-auto pb-1">
          {TABS.map((tab) => (
            <button
              type="button"
              key={tab.key}
              onClick={() => setActiveTab(tab.key)}
              className={`px-4 py-2 text-sm font-medium rounded-xl whitespace-nowrap transition-colors ${
                activeTab === tab.key
                  ? "bg-app-green text-white"
                  : "bg-white text-app-text-light hover:bg-app-cream-dark"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {loading ? (
          <Loading />
        ) : loadError ? (
          <div className="bg-white rounded-2xl p-6">
            <p role="alert" className="text-sm text-app-error font-medium">
              {loadError}
            </p>
            <button
              type="button"
              onClick={reload}
              className="mt-2 text-sm font-semibold text-app-green underline"
            >
              Try again
            </button>
          </div>
        ) : orders.length === 0 ? (
          <div className="bg-white rounded-2xl text-center py-14 px-6">
            <Package className="size-14 text-app-border mx-auto mb-3" />
            <h2 className="text-lg font-semibold text-app-green mb-1">No orders yet</h2>
            <p className="text-sm text-app-text-light mb-5">
              Add groceries to your cart to place your first order.
            </p>
            <Link
              to="/products"
              className="inline-flex px-5 py-2.5 bg-app-green text-white text-sm font-semibold rounded-xl hover:bg-app-green-light transition-colors"
            >
              Start Shopping
            </Link>
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="bg-white rounded-2xl text-center py-12 px-6">
            <p className="text-sm text-app-text-light">No orders in this tab.</p>
          </div>
        ) : (
          <div className="space-y-4">
            {filteredOrders.map((order) => {
              const badge = getStatusBadge(order);
              return (
                <article
                  key={order.id}
                  className="bg-white rounded-2xl p-5"
                >
                  <div className="flex items-start justify-between gap-3 mb-3">
                    <div>
                      <p className="text-sm font-semibold text-app-green">
                        Order #{order.id.slice(-8).toUpperCase()}
                      </p>
                      <div className="flex items-center gap-1.5 mt-1 text-xs text-app-text-light">
                        <Calendar className="size-3" />
                        <span>
                          {new Date(order.createdAt).toLocaleDateString("en-US", {
                            month: "short",
                            day: "numeric",
                            year: "numeric",
                          })}
                        </span>
                        <span>&middot;</span>
                        <span>
                          {order.items.length} {order.items.length === 1 ? "item" : "items"}
                        </span>
                      </div>
                    </div>

                    <span
                      className={`px-3 py-1 text-xs font-semibold rounded-full whitespace-nowrap ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </div>

                  {/* Item Thumbnails */}
                  {order.items.length > 0 && (
                    <div className="flex items-center gap-2 mb-3">
                      {order.items.slice(0, 4).map((item) =>
                        item.productImage ? (
                          <img
                            key={item.id}
                            src={item.productImage}
                            alt={item.productName}
                            className="size-12 rounded-xl object-cover bg-app-cream"
                          />
                        ) : (
                          <div
                            key={item.id}
                            className="size-12 rounded-xl bg-app-cream flex-center text-xs font-semibold text-app-text-light"
                          >
                            IMG
                          </div>
                        ),
                      )}
                      {order.items.length > 4 && (
                        <div className="size-12 rounded-xl bg-app-cream flex-center text-xs font-semibold text-app-text-light">
                          +{order.items.length - 4}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Footer: Total & Actions */}
                  {retryErrors[order.id] && (
                    <p role="alert" className="text-xs text-app-error font-medium mb-2">
                      {retryErrors[order.id]}
                    </p>
                  )}

                  <div className="flex items-center justify-between pt-3 border-t border-app-cream-dark flex-wrap gap-3">
                    <span className="text-sm font-bold text-app-green">
                      {formatNairaFromKobo(order.totalKobo)}
                    </span>

                    <div className="flex items-center gap-2 flex-wrap">
                      {order.nextAction === "RETRY_PAYMENT" && (
                        <button
                          type="button"
                          disabled={retryingOrderId === order.id}
                          onClick={() => void handleRetryPayment(order.id)}
                          className="px-3.5 py-2 bg-app-orange text-white text-xs font-semibold rounded-xl hover:bg-app-orange-dark transition-colors disabled:opacity-55"
                        >
                          {retryingOrderId === order.id ? "Opening Paystack…" : "Retry Payment"}
                        </button>
                      )}
                      {order.nextAction === "CONTINUE_PAYMENT" &&
                        order.latestPaymentAttempt?.authorizationUrl && (
                          <a
                            href={order.latestPaymentAttempt.authorizationUrl}
                            className="px-3.5 py-2 bg-app-orange text-white text-xs font-semibold rounded-xl hover:bg-app-orange-dark transition-colors"
                          >
                            Continue Payment
                          </a>
                        )}
                      {order.paymentStatus === "PENDING" && (
                        <Link
                          to={`/checkout/return?orderId=${order.id}`}
                          className="px-3.5 py-2 bg-app-cream text-app-green text-xs font-semibold rounded-xl hover:bg-app-cream-dark transition-colors inline-flex items-center gap-1"
                        >
                          Check Status <ChevronRight className="size-3.5" />
                        </Link>
                      )}
                      <Link
                        to={`/orders/${order.id}`}
                        className="px-3.5 py-2 bg-app-cream text-app-green text-xs font-semibold rounded-xl hover:bg-app-cream-dark transition-colors inline-flex items-center gap-1"
                      >
                        {order.paymentStatus === "PAID" ? "Track Order" : "Details"}{" "}
                        <ChevronRight className="size-3.5" />
                      </Link>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default MyOrders;
