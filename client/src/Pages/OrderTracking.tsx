import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, MapPin, Phone } from "lucide-react";
import toast from "react-hot-toast";
import { ApiError } from "../api";
import Loading from "../Components/Loading";
import OrderOTP from "../Components/OrderTracking/OrderOTP";
import OrderTimeLine from "../Components/OrderTracking/OrderTimeLine";
import { useAuth } from "../Context/AuthContext";
import {
  cancelCustomerOrder,
  fetchOrderById,
  retryOrderPayment,
} from "../services/orderApi";
import type { FulfillmentStatus, OrderDetail } from "../Types";
import { formatNairaFromKobo } from "../utils/portions";

const CUSTOMER_CANCELLABLE_STATUSES = new Set<FulfillmentStatus>([
  "AWAITING_PAYMENT",
  "CONFIRMED",
  "ADMIN_REVIEW",
  "ASSIGNED",
  "PACKED",
]);

function getHeaderBadge(order: OrderDetail): { label: string; className: string } {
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
    return { label: "Payment Received · Under Review", className: "bg-amber-100 text-amber-800" };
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

const OrderTracking = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { state, expireSession } = useAuth();
  const token = state.status === "authenticated" ? state.session.token : undefined;

  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(Boolean(token && id));
  const [error, setError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState("");
  const retryKeyRef = useRef<string | null>(null);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState("");

  const reload = useCallback(() => {
    setLoading(true);
    setError("");
    setNotFound(false);
    setRefreshTick((n) => n + 1);
  }, []);

  const handleConfirmCancel = useCallback(async () => {
    if (!token || !order || cancelling) return;
    setCancelling(true);
    setCancelError("");
    try {
      const updated = await cancelCustomerOrder(order.id, token, cancelReason);
      setOrder(updated);
      setCancelModalOpen(false);
      setCancelReason("");
      toast.success("Order cancelled.");
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 401) {
          expireSession(token);
          return;
        }
        setCancelError(err.message);
        if (err.status === 409) {
          fetchOrderById(order.id, token)
            .then((refreshed) => setOrder(refreshed))
            .catch(() => undefined);
        }
      } else {
        setCancelError("Could not cancel this order. Please try again.");
      }
    } finally {
      setCancelling(false);
    }
  }, [token, order, cancelling, cancelReason, expireSession]);

  const handleRetryPayment = useCallback(async () => {
    if (!token || !order || retrying) return;
    setRetrying(true);
    setRetryError("");

    if (!retryKeyRef.current) {
      retryKeyRef.current = crypto.randomUUID();
    }

    try {
      const response = await retryOrderPayment(order.id, retryKeyRef.current, token);
      if (response.paymentAttempt.authorizationUrl) {
        window.location.assign(response.paymentAttempt.authorizationUrl);
        return;
      }
      setOrder(response.order);
      setRetrying(false);
      setRetryError("Could not open Paystack checkout. Please try again.");
    } catch (err) {
      setRetrying(false);
      if (err instanceof ApiError) {
        if (err.status === 401) {
          expireSession(token);
          return;
        }
        if (err.status === 502 || err.status === 503) {
          retryKeyRef.current = null;
        }
        setRetryError(err.message);
      } else {
        setRetryError("Could not start a new payment session. Please try again.");
      }
    }
  }, [token, order, retrying, expireSession]);

  useEffect(() => {
    if (!token || !id) return;
    const controller = new AbortController();

    fetchOrderById(id, token, controller.signal)
      .then((fetched) => {
        if (!controller.signal.aborted) {
          setOrder(fetched);
          setError("");
          setNotFound(false);
        }
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError) {
          if (err.status === 401) {
            expireSession(token);
            return;
          }
          if (err.status === 404) {
            setNotFound(true);
            return;
          }
          setError(err.message);
        } else {
          setError("Could not load this order.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [id, token, refreshTick, expireSession]);

  if (loading) {
    return (
      <div className="min-h-screen bg-app-cream py-16">
        <Loading />
      </div>
    );
  }

  if (notFound || !order) {
    return (
      <div className="min-h-screen bg-app-cream py-12 px-4">
        <div className="max-w-lg mx-auto bg-white rounded-2xl p-8 text-center">
          <h1 className="text-xl font-semibold text-app-green mb-2">
            {notFound ? "Order not found" : "Could not load order"}
          </h1>
          {error && (
            <p role="alert" className="text-sm text-app-error mb-4">
              {error}
            </p>
          )}
          <div className="flex justify-center gap-3">
            {!notFound && (
              <button
                type="button"
                onClick={reload}
                className="px-4 py-2 bg-app-green text-white text-sm font-semibold rounded-xl"
              >
                Try again
              </button>
            )}
            <Link
              to="/orders"
              className="px-4 py-2 bg-app-cream text-app-green text-sm font-semibold rounded-xl"
            >
              Back to My Orders
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const badge = getHeaderBadge(order);
  const canCancel = CUSTOMER_CANCELLABLE_STATUSES.has(order.fulfillmentStatus);

  return (
    <div className="min-h-screen pb-20 bg-app-cream">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <button
          type="button"
          onClick={() => navigate("/orders")}
          className="flex items-center gap-2 text-sm text-app-text-light hover:text-app-green mb-6 transition-colors"
        >
          <ArrowLeft className="size-4" /> Back to Orders
        </button>

        {/* Order ID, Date, Status */}
        <div className="flex items-center justify-between flex-wrap gap-3 mb-6">
          <div>
            <h1 className="text-2xl font-semibold text-app-green">
              Order #{order.id.slice(-8).toUpperCase()}
            </h1>
            <p className="text-sm text-app-text-light mt-1">
              Placed on{" "}
              {new Date(order.createdAt).toLocaleDateString("en-US", {
                month: "long",
                day: "numeric",
                year: "numeric",
              })}
            </p>
          </div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className={`px-4 py-1.5 text-xs font-semibold rounded-full ${badge.className}`}>
              {badge.label}
            </span>
            {canCancel && (
              <button
                type="button"
                onClick={() => {
                  setCancelModalOpen(true);
                  setCancelReason("");
                  setCancelError("");
                }}
                className="px-3.5 py-1.5 text-xs font-semibold rounded-full border border-red-200 bg-white text-red-700 hover:bg-red-50 transition-colors"
              >
                Cancel Order
              </button>
            )}
          </div>
        </div>

        {/* Payment status helper notice when not confirmed */}
        {order.paymentStatus === "PENDING" && order.fulfillmentStatus !== "CANCELLED" && (
          <div className="bg-white rounded-2xl p-5 mb-6 flex items-center justify-between flex-wrap gap-3">
            <div>
              <p className="text-sm font-semibold text-app-green">Payment verification in progress</p>
              <p className="text-xs text-app-text-light mt-0.5">
                Your items remain reserved while Paystack verification finishes.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              {order.nextAction === "CONTINUE_PAYMENT" &&
                order.latestPaymentAttempt?.authorizationUrl && (
                  <a
                    href={order.latestPaymentAttempt.authorizationUrl}
                    className="px-4 py-2 bg-app-orange text-white text-xs font-semibold rounded-xl hover:bg-app-orange-dark transition-colors"
                  >
                    Continue Payment
                  </a>
                )}
              <Link
                to={`/checkout/return?orderId=${order.id}`}
                className="px-4 py-2 bg-app-green text-white text-xs font-semibold rounded-xl hover:bg-app-green-light transition-colors"
              >
                Check Payment Status
              </Link>
            </div>
          </div>
        )}

        {order.nextAction === "RETRY_PAYMENT" && (
          <div className="bg-white rounded-2xl p-5 mb-6">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div>
                <p className="text-sm font-semibold text-app-green">
                  Your payment didn&apos;t go through
                </p>
                <p className="text-xs text-app-text-light mt-0.5">
                  No duplicate order was created — you can try paying for this same order again.
                </p>
              </div>
              <button
                type="button"
                disabled={retrying}
                onClick={() => void handleRetryPayment()}
                className="px-4 py-2 bg-app-orange text-white text-xs font-semibold rounded-xl hover:bg-app-orange-dark transition-colors disabled:opacity-55"
              >
                {retrying
                  ? "Opening Paystack…"
                  : `Retry Payment — ${formatNairaFromKobo(order.totalKobo)}`}
              </button>
            </div>
            {retryError && (
              <p role="alert" className="text-xs text-app-error font-medium mt-3">
                {retryError}
              </p>
            )}
          </div>
        )}

        {order.fulfillmentStatus === "ADMIN_REVIEW" && (
          <div className="bg-white rounded-2xl p-5 mb-6">
            <p className="text-sm font-semibold text-app-green">We received your payment</p>
            <p className="text-xs text-app-text-light mt-0.5">
              One or more items need a quick availability check before dispatch. Please don&apos;t
              pay again.
            </p>
          </div>
        )}

        <div className="grid lg:grid-cols-3 gap-6">
          {/* Left Side - Timeline + OTP */}
          <div className="lg:col-span-2 space-y-6">
            <OrderOTP order={order} />
            <OrderTimeLine order={order} />

            {order.deliveryPartner &&
              order.fulfillmentStatus !== "DELIVERED" &&
              order.fulfillmentStatus !== "CANCELLED" && (
                <div className="bg-white rounded-2xl p-5 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="size-11 rounded-full bg-app-green flex-center">
                      <span className="text-white font-semibold text-sm">
                        {order.deliveryPartner.name.charAt(0)}
                      </span>
                    </div>
                    <div>
                      <p className="text-sm font-semibold text-app-green">
                        {order.deliveryPartner.name}
                      </p>
                      <p className="text-xs text-app-text-light capitalize">
                        {order.deliveryPartner.vehicleType || "bike"} Delivery Partner
                      </p>
                    </div>
                  </div>
                  <a
                    href={`tel:${order.deliveryPartner.phone}`}
                    className="p-2.5 bg-app-cream rounded-xl hover:bg-app-cream-dark transition-colors"
                  >
                    <Phone className="size-4 text-app-green" />
                  </a>
                </div>
              )}
          </div>

          {/* Right Side - Delivery Address & Summary (No Tax/VAT Row) */}
          <div className="space-y-5">
            <div className="bg-white rounded-2xl p-5">
              <h3 className="text-sm font-semibold flex gap-2 items-center text-app-green">
                <MapPin className="size-4" />
                Delivery Address
              </h3>
              <p className="text-sm text-app-text-light leading-relaxed mt-2">
                {order.shippingAddress.label}
                <br />
                {order.shippingAddress.address}
                <br />
                {order.shippingAddress.city}, {order.shippingAddress.state}{" "}
                {order.shippingAddress.zip}
              </p>
            </div>

            <div className="bg-white rounded-2xl p-5">
              <h3 className="text-sm font-semibold text-app-green mb-3">
                Items ({order.items.length})
              </h3>
              <div className="space-y-3">
                {order.items.map((item) => {
                  const qtyText =
                    item.inventoryMode === "BULK"
                      ? `${item.portions} ${item.portions === 1 ? "portion" : "portions"} · ${item.unitsRequired.toLocaleString("en-US")} ${item.portionUnit}`
                      : `${item.portions} ${item.portions === 1 ? "pack" : "packs"} (${item.basePortionSize} ${item.portionUnit} each)`;

                  return (
                    <div key={item.id} className="flex items-center gap-3">
                      {item.productImage ? (
                        <img
                          src={item.productImage}
                          alt={item.productName}
                          className="size-10 rounded-lg object-cover bg-app-cream shrink-0"
                        />
                      ) : (
                        <div className="size-10 rounded-lg bg-app-cream flex-center text-[10px] font-semibold text-app-text-light shrink-0">
                          IMG
                        </div>
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-app-green truncate">
                          {item.productName}
                        </p>
                        <p className="text-xs text-app-text-light">{qtyText}</p>
                      </div>
                      <span className="text-sm font-semibold text-app-green">
                        {formatNairaFromKobo(item.lineTotalKobo)}
                      </span>
                    </div>
                  );
                })}
              </div>

              <div className="mt-4 pt-3 border-t border-app-border space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-app-text-light">Subtotal</span>
                  <span>{formatNairaFromKobo(order.subtotalKobo)}</span>
                </div>

                <div className="flex justify-between">
                  <span className="text-app-text-light">Delivery</span>
                  <span>
                    {order.deliveryFeeKobo === 0 ? (
                      <span className="text-app-success font-medium">Free</span>
                    ) : (
                      formatNairaFromKobo(order.deliveryFeeKobo)
                    )}
                  </span>
                </div>

                <div className="flex justify-between pt-2 border-t border-app-border font-semibold text-app-green">
                  <span>Total</span>
                  <span data-testid="order-detail-total">
                    {formatNairaFromKobo(order.totalKobo)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {cancelModalOpen && (
        <>
          <div
            className="fixed inset-0 bg-black/40 backdrop-blur-xs z-50"
            onClick={() => {
              if (!cancelling) setCancelModalOpen(false);
            }}
          />
          <div className="fixed inset-0 z-50 flex-center p-4">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="cancel-order-title"
              className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-lg border border-app-border animate-fade-in"
            >
              <h2 id="cancel-order-title" className="text-lg font-semibold text-red-700 mb-2">
                Cancel Order
              </h2>
              <p className="text-sm text-zinc-600 mb-4">
                Are you sure you want to cancel this order? This action cannot be undone.
              </p>

              {cancelError && (
                <p role="alert" className="text-xs text-red-600 bg-red-50 rounded-lg px-3 py-2 mb-4">
                  {cancelError}
                </p>
              )}

              <div className="mb-4">
                <label
                  htmlFor="cancel-order-reason"
                  className="block text-xs font-medium text-zinc-600 mb-1"
                >
                  Reason (optional)
                </label>
                <textarea
                  id="cancel-order-reason"
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  rows={3}
                  maxLength={500}
                  placeholder="Let us know why you're cancelling..."
                  className="w-full px-3 py-2 text-sm rounded-xl border border-app-border focus:border-red-400 outline-none resize-none"
                />
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() => {
                    if (!cancelling) setCancelModalOpen(false);
                  }}
                  className="flex-1 py-2.5 text-sm font-medium text-zinc-600 bg-zinc-100 rounded-xl hover:bg-zinc-200 transition-colors disabled:opacity-50"
                >
                  Keep Order
                </button>
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={() => void handleConfirmCancel()}
                  className="flex-1 py-2.5 text-sm font-medium text-white bg-red-600 rounded-xl hover:bg-red-700 transition-colors disabled:opacity-50"
                >
                  {cancelling ? "Cancelling..." : "Confirm Cancellation"}
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default OrderTracking;
