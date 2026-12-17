import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertCircle, Check, Clock, RefreshCw } from "lucide-react";
import { ApiError } from "../api";
import { useAuth } from "../Context/AuthContext";
import { fetchOrderById, retryOrderPayment } from "../services/orderApi";
import type { OrderDetail } from "../Types";
import { formatNairaFromKobo } from "../utils/portions";

const POLL_INTERVAL_MS = 3_000;
const MAX_POLL_DURATION_MS = 60_000;

const PaymentReturn = () => {
  const [searchParams] = useSearchParams();
  const orderId = searchParams.get("orderId")?.trim() || "";
  const { state, expireSession } = useAuth();
  const token = state.status === "authenticated" ? state.session.token : undefined;

  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(Boolean(token && orderId));
  const [refreshing, setRefreshing] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [connectionError, setConnectionError] = useState("");
  const [pollingStopped, setPollingStopped] = useState(false);
  const [pollRun, setPollRun] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState("");

  const pollStartRef = useRef<number>(0);
  const retryKeyRef = useRef<string | null>(null);

  const handleManualRefresh = useCallback(() => {
    setRefreshing(true);
    setConnectionError("");
    setPollingStopped(false);
    setPollRun((n) => n + 1);
  }, []);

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
    } catch (error) {
      setRetrying(false);
      if (error instanceof ApiError) {
        if (error.status === 401) {
          expireSession(token);
          return;
        }
        if (error.status === 502 || error.status === 503) {
          retryKeyRef.current = null;
        }
        setRetryError(error.message);
      } else {
        setRetryError("Could not start a new payment session. Please try again.");
      }
    }
  }, [token, order, retrying, expireSession]);

  useEffect(() => {
    if (!token || !orderId) return;
    let cancelled = false;
    let timerId: number | null = null;
    pollStartRef.current = Date.now();

    const poll = async () => {
      try {
        const fetched = await fetchOrderById(orderId, token);
        if (cancelled) return;
        setOrder(fetched);
        setNotFound(false);
        setConnectionError("");
        setLoading(false);
        setRefreshing(false);

        if (fetched.paymentStatus === "PENDING") {
          const elapsed = Date.now() - pollStartRef.current;
          if (elapsed < MAX_POLL_DURATION_MS) {
            timerId = window.setTimeout(() => {
              void poll();
            }, POLL_INTERVAL_MS);
          } else {
            setPollingStopped(true);
          }
        }
      } catch (error) {
        if (cancelled) return;
        setLoading(false);
        setRefreshing(false);
        if (error instanceof ApiError) {
          if (error.status === 401) {
            expireSession(token);
            return;
          }
          if (error.status === 404) {
            setNotFound(true);
            return;
          }
          setConnectionError(error.message);
        } else {
          setConnectionError("Connection lost while checking payment status.");
        }
        setPollingStopped(true);
      }
    };

    void poll();

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, [token, orderId, pollRun, expireSession]);

  if (!orderId || notFound) {
    return (
      <div className="min-h-screen bg-app-cream py-12 px-4">
        <div className="max-w-lg mx-auto bg-white rounded-2xl p-8 text-center">
          <div className="size-12 rounded-full bg-red-100 text-red-700 flex-center mx-auto mb-4">
            <AlertCircle className="size-6" />
          </div>
          <h1 className="text-xl font-semibold text-app-green mb-2">Order not found</h1>
          <p className="text-sm text-app-text-light mb-6">
            We couldn&apos;t find this order in your account. Check your recent orders below.
          </p>
          <Link
            to="/orders"
            className="inline-flex px-5 py-2.5 bg-app-green text-white text-sm font-semibold rounded-xl hover:bg-app-green-light transition-colors"
          >
            Go to My Orders
          </Link>
        </div>
      </div>
    );
  }

  const orderShort = order ? `#${order.id.slice(-8).toUpperCase()}` : "";

  if (loading && !order) {
    return (
      <div className="min-h-screen bg-app-cream py-12 px-4">
        <div
          aria-live="polite"
          className="max-w-lg mx-auto bg-white rounded-2xl p-8 text-center"
        >
          <div className="size-10 rounded-full border-3 border-app-cream-dark border-t-app-orange animate-spin mx-auto mb-4" />
          <span className="inline-flex px-3 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 mb-3">
            Verifying Payment
          </span>
          <h1 className="text-xl font-semibold text-app-green mb-2">
            Confirming your payment...
          </h1>
          <p className="text-sm text-app-text-light">
            Checking your order status with the server. Your items remain reserved while Paystack
            verification finishes.
          </p>
        </div>
      </div>
    );
  }

  // Paid & Confirmed
  if (order && order.paymentStatus === "PAID" && order.fulfillmentStatus !== "ADMIN_REVIEW") {
    return (
      <div className="min-h-screen bg-app-cream py-12 px-4">
        <div
          aria-live="polite"
          className="max-w-lg mx-auto bg-white rounded-2xl p-8 text-center"
        >
          <div className="size-12 rounded-full bg-green-100 text-green-700 flex-center mx-auto mb-4">
            <Check className="size-6" />
          </div>
          <span className="inline-flex px-3 py-1 rounded-full text-xs font-semibold bg-green-100 text-green-800 mb-3">
            Payment Confirmed
          </span>
          <h1 className="text-xl font-semibold text-app-green mb-2">
            Order {orderShort} is confirmed
          </h1>
          <p className="text-sm text-app-text-light mb-5">
            We received <strong>{formatNairaFromKobo(order.totalKobo)}</strong> via Paystack and
            reserved your groceries for packing.
          </p>

          <div className="bg-app-cream rounded-xl p-4 text-left text-sm space-y-2 mb-6">
            <div className="flex justify-between gap-4">
              <span className="text-app-text-light">Delivering to</span>
              <span className="font-semibold text-app-green text-right">
                {order.shippingAddress.address}, {order.shippingAddress.city}
              </span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-app-text-light">Total paid</span>
              <span className="font-semibold text-app-green">
                {formatNairaFromKobo(order.totalKobo)}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-center gap-3 flex-wrap">
            <Link
              to={`/orders/${order.id}`}
              className="px-5 py-2.5 bg-app-green text-white text-sm font-semibold rounded-xl hover:bg-app-green-light transition-colors"
            >
              View Order
            </Link>
            <Link
              to="/products"
              className="px-5 py-2.5 bg-app-cream text-app-green text-sm font-semibold rounded-xl hover:bg-app-cream-dark transition-colors"
            >
              Continue Shopping
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Paid & Admin Review
  if (order && order.paymentStatus === "PAID" && order.fulfillmentStatus === "ADMIN_REVIEW") {
    return (
      <div className="min-h-screen bg-app-cream py-12 px-4">
        <div
          aria-live="polite"
          className="max-w-lg mx-auto bg-white rounded-2xl p-8 text-center"
        >
          <div className="size-12 rounded-full bg-amber-100 text-amber-800 flex-center mx-auto mb-4">
            <Clock className="size-6" />
          </div>
          <span className="inline-flex px-3 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 mb-3">
            Payment Received &middot; Under Review
          </span>
          <h1 className="text-xl font-semibold text-app-green mb-2">We received your payment</h1>
          <p className="text-sm text-app-text-light mb-3">
            We received <strong>{formatNairaFromKobo(order.totalKobo)}</strong> for Order{" "}
            <strong>{orderShort}</strong>. One or more items need a quick availability check before
            dispatch.
          </p>
          <p className="text-xs text-app-text-light mb-6">
            Please don&apos;t pay again. Our team is reviewing your order.
          </p>
          <Link
            to="/orders"
            className="inline-flex px-5 py-2.5 bg-app-green text-white text-sm font-semibold rounded-xl hover:bg-app-green-light transition-colors"
          >
            Track in My Orders
          </Link>
        </div>
      </div>
    );
  }

  // Failed or Expired
  if (order && (order.paymentStatus === "FAILED" || order.paymentStatus === "EXPIRED")) {
    const canRetry = order.nextAction === "RETRY_PAYMENT";
    return (
      <div className="min-h-screen bg-app-cream py-12 px-4">
        <div
          aria-live="polite"
          className="max-w-lg mx-auto bg-white rounded-2xl p-8 text-center"
        >
          <div className="size-12 rounded-full bg-red-100 text-red-700 flex-center mx-auto mb-4">
            <AlertCircle className="size-6" />
          </div>
          <span className="inline-flex px-3 py-1 rounded-full text-xs font-semibold bg-red-100 text-red-700 mb-3">
            Payment Not Completed
          </span>
          <h1 className="text-xl font-semibold text-app-green mb-2">
            Your payment didn&apos;t go through
          </h1>
          <p className="text-sm text-app-text-light mb-5">
            The Paystack session for Order <strong>{orderShort}</strong> (
            {formatNairaFromKobo(order.totalKobo)}) did not complete. No duplicate order was
            created
            {canRetry ? " — you can try paying for this same order again." : "."}
          </p>

          {retryError && (
            <p role="alert" className="text-sm text-app-error font-medium mb-4">
              {retryError}
            </p>
          )}

          <div className="flex items-center justify-center gap-3 flex-wrap">
            {canRetry ? (
              <button
                type="button"
                disabled={retrying}
                onClick={() => void handleRetryPayment()}
                className="px-5 py-2.5 bg-app-orange text-white text-sm font-semibold rounded-xl hover:bg-app-orange-dark transition-colors disabled:opacity-55"
              >
                {retrying
                  ? "Opening Paystack…"
                  : `Retry Payment — ${formatNairaFromKobo(order.totalKobo)}`}
              </button>
            ) : (
              <Link
                to={`/orders/${order.id}`}
                className="px-5 py-2.5 bg-app-green text-white text-sm font-semibold rounded-xl hover:bg-app-green-light transition-colors"
              >
                View Order Details
              </Link>
            )}
            <Link
              to="/orders"
              className="px-5 py-2.5 bg-app-cream text-app-green text-sm font-semibold rounded-xl hover:bg-app-cream-dark transition-colors"
            >
              My Orders
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Pending / Verifying state
  return (
    <div className="min-h-screen bg-app-cream py-12 px-4">
      <div
        aria-live="polite"
        className="max-w-lg mx-auto bg-white rounded-2xl p-8 text-center"
      >
        {!pollingStopped && !connectionError ? (
          <div className="size-10 rounded-full border-3 border-app-cream-dark border-t-app-orange animate-spin mx-auto mb-4" />
        ) : (
          <div className="size-12 rounded-full bg-amber-100 text-amber-800 flex-center mx-auto mb-4">
            <Clock className="size-6" />
          </div>
        )}

        <span className="inline-flex px-3 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 mb-3">
          Verifying Payment
        </span>
        <h1 className="text-xl font-semibold text-app-green mb-2">
          Confirming your payment...
        </h1>
        {order && (
          <p className="text-sm text-app-text-light mb-3">
            Checking Paystack for <strong>Order {orderShort}</strong> (
            {formatNairaFromKobo(order.totalKobo)}). Your items remain reserved while verification
            finishes.
          </p>
        )}
        <p className="text-xs text-app-text-light mb-5">
          Stock is held for 30 minutes (plus a 10-minute grace extension). You can leave and check
          My Orders anytime.
        </p>

        {connectionError && (
          <p role="alert" className="text-sm text-app-error font-medium mb-4">
            {connectionError}
          </p>
        )}

        <div className="flex items-center justify-center gap-3 flex-wrap">
          {order?.nextAction === "CONTINUE_PAYMENT" &&
            order.latestPaymentAttempt?.authorizationUrl && (
              <a
                href={order.latestPaymentAttempt.authorizationUrl}
                className="px-5 py-2.5 bg-app-orange text-white text-sm font-semibold rounded-xl hover:bg-app-orange-dark transition-colors"
              >
                Continue Payment
              </a>
            )}
          <button
            type="button"
            disabled={refreshing}
            onClick={handleManualRefresh}
            className="px-5 py-2.5 bg-app-green text-white text-sm font-semibold rounded-xl hover:bg-app-green-light transition-colors disabled:opacity-55 inline-flex items-center gap-2"
          >
            <RefreshCw className={`size-4 ${refreshing ? "animate-spin" : ""}`} />
            {refreshing ? "Checking..." : "Refresh Status"}
          </button>
          <Link
            to="/orders"
            className="px-5 py-2.5 bg-app-cream text-app-green text-sm font-semibold rounded-xl hover:bg-app-cream-dark transition-colors"
          >
            Go to My Orders
          </Link>
        </div>
      </div>
    </div>
  );
};

export default PaymentReturn;
