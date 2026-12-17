import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { ApiError, type FieldErrors } from "../api";
import CheckoutAddress from "../Components/Checkout/CheckoutAddress";
import CheckoutReview from "../Components/Checkout/CheckoutReview";
import Loading from "../Components/Loading";
import { useAuth } from "../Context/AuthContext";
import { useCart } from "../Context/CartContext";
import {
  calculateDeliveryFeeKobo,
  fetchDeliverySettings,
  fetchSavedAddresses,
  submitCheckout,
  type ApiSavedAddress,
} from "../services/orderApi";
import type { CheckoutPayload, DeliverySettings, InlineCheckoutAddress } from "../Types";
import { formatNairaFromKobo, getProductId } from "../utils/portions";

const blankInlineAddress: InlineCheckoutAddress = {
  label: "",
  address: "",
  city: "",
  state: "",
  zip: "",
  isDefault: false,
};

const Checkout = () => {
  const navigate = useNavigate();
  const { state, expireSession } = useAuth();
  const token = state.status === "authenticated" ? state.session.token : undefined;
  const { items, cartTotalKobo, clearCart } = useCart();

  const [step, setStep] = useState<1 | 2>(1);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [refreshTick, setRefreshTick] = useState(0);

  const [savedAddresses, setSavedAddresses] = useState<ApiSavedAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [useInlineAddress, setUseInlineAddress] = useState(false);
  const [inlineAddress, setInlineAddress] = useState<InlineCheckoutAddress>(blankInlineAddress);
  const [saveAddress, setSaveAddress] = useState(true);
  const [inlineErrors, setInlineErrors] = useState<FieldErrors>({});

  const [deliverySettings, setDeliverySettings] = useState<DeliverySettings | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  const idempotencyKeys = useRef(new Map<string, string>());

  const reload = useCallback(() => {
    setLoading(true);
    setLoadError("");
    setSettingsError("");
    setRefreshTick((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();

    Promise.allSettled([
      fetchSavedAddresses(token, controller.signal),
      fetchDeliverySettings(controller.signal),
    ])
      .then(([addrRes, settingsRes]) => {
        if (controller.signal.aborted) return;

        if (addrRes.status === "rejected") {
          const err = addrRes.reason;
          if (err instanceof ApiError && err.status === 401) {
            expireSession(token);
            return;
          }
          setLoadError(
            err instanceof Error ? err.message : "Could not load your saved addresses.",
          );
          setSavedAddresses((prev) => {
            if (prev.length === 0) setUseInlineAddress(true);
            return prev;
          });
        } else {
          const list = addrRes.value;
          setSavedAddresses(list);
          if (list.length > 0) {
            const def = list.find((a) => a.isDefault) ?? list[0];
            setSelectedAddressId((prev) =>
              prev && list.some((a) => a.id === prev) ? prev : def.id,
            );
            setUseInlineAddress(false);
          } else {
            setSelectedAddressId(null);
            setUseInlineAddress(true);
          }
        }

        if (settingsRes.status === "rejected") {
          const err = settingsRes.reason;
          setDeliverySettings(null);
          setSettingsError(
            err instanceof Error ? err.message : "Could not load delivery pricing.",
          );
        } else {
          setDeliverySettings(settingsRes.value);
          setSettingsError("");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [token, refreshTick, expireSession]);

  const deliveryFeeKobo = useMemo(() => {
    if (!deliverySettings) return 0;
    return calculateDeliveryFeeKobo(cartTotalKobo, deliverySettings);
  }, [cartTotalKobo, deliverySettings]);

  const totalKobo = cartTotalKobo + deliveryFeeKobo;

  const selectedSavedAddress = useMemo(
    () => savedAddresses.find((a) => a.id === selectedAddressId) ?? null,
    [savedAddresses, selectedAddressId],
  );

  const validateAddressStep = (): boolean => {
    if (!useInlineAddress) {
      if (!selectedSavedAddress) {
        setSubmitError("Please select a delivery address.");
        return false;
      }
      setInlineErrors({});
      return true;
    }

    const errors: FieldErrors = {};
    if (!inlineAddress.label.trim()) errors.label = ["Label is required."];
    if (!inlineAddress.address.trim()) errors.address = ["Street address is required."];
    if (!inlineAddress.city.trim()) errors.city = ["City is required."];
    if (!inlineAddress.state.trim()) errors.state = ["State is required."];
    if (!inlineAddress.zip.trim()) errors.zip = ["Postal / Zip code is required."];

    setInlineErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleContinueToReview = () => {
    setSubmitError("");
    if (validateAddressStep()) {
      setStep(2);
      window.scrollTo(0, 0);
    }
  };

  const buildPayload = (): CheckoutPayload | null => {
    const checkoutItems = items.map((item) => ({
      productId: getProductId(item.product),
      portions: item.quantity,
    }));

    if (!useInlineAddress) {
      if (!selectedSavedAddress) return null;
      return {
        addressId: selectedSavedAddress.id,
        items: checkoutItems,
      };
    }

    return {
      address: {
        label: inlineAddress.label.trim(),
        address: inlineAddress.address.trim(),
        city: inlineAddress.city.trim(),
        state: inlineAddress.state.trim(),
        zip: inlineAddress.zip.trim(),
        ...(saveAddress && inlineAddress.isDefault ? { isDefault: true } : {}),
      },
      saveAddress,
      items: checkoutItems,
    };
  };

  const handlePayWithPaystack = async () => {
    if (!token || submitting || !deliverySettings) return;
    const payload = buildPayload();
    if (!payload) {
      setStep(1);
      return;
    }

    setSubmitting(true);
    setSubmitError("");

    const payloadKey = JSON.stringify(payload);
    let idempotencyKey = idempotencyKeys.current.get(payloadKey);
    if (!idempotencyKey) {
      idempotencyKey = crypto.randomUUID();
      idempotencyKeys.current.set(payloadKey, idempotencyKey);
    }

    try {
      const response = await submitCheckout(payload, idempotencyKey, token);
      const authUrl = response.paymentAttempt.authorizationUrl;
      if (!authUrl) {
        setSubmitError("Could not start Paystack checkout. Please try again.");
        setSubmitting(false);
        return;
      }

      clearCart();
      window.location.assign(authUrl);
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.status === 401) {
          expireSession(token);
          return;
        }
        if (error.status === 502) {
          idempotencyKeys.current.delete(payloadKey);
        }
        const firstFieldError = Object.values(error.fieldErrors).flat().find(Boolean);
        setSubmitError(firstFieldError || error.message);
      } else {
        setSubmitError(
          error instanceof Error ? error.message : "Could not complete checkout. Please try again.",
        );
      }
      setSubmitting(false);
    }
  };

  if (items.length === 0) {
    return (
      <div className="min-h-screen bg-app-cream flex-center px-4">
        <div className="bg-white rounded-2xl p-8 text-center max-w-md w-full">
          <h1 className="text-xl font-semibold text-app-green mb-2">Your cart is empty</h1>
          <p className="text-sm text-app-text-light mb-5">
            Add groceries to your cart to start checkout.
          </p>
          <button
            type="button"
            onClick={() => navigate("/products")}
            className="px-5 py-2.5 bg-app-green text-white text-sm font-semibold rounded-xl hover:bg-app-green-light transition-colors"
          >
            Browse Products
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-app-cream py-16">
        <Loading />
      </div>
    );
  }

  const addressSummary = useInlineAddress
    ? `${inlineAddress.label.trim() || "New"} — ${inlineAddress.address.trim()}, ${inlineAddress.city.trim()}, ${inlineAddress.state.trim()} ${inlineAddress.zip.trim()}`
    : selectedSavedAddress
      ? `${selectedSavedAddress.label} — ${selectedSavedAddress.address}, ${selectedSavedAddress.city}, ${selectedSavedAddress.state} ${selectedSavedAddress.zip}`
      : "";

  const addressBadge = useInlineAddress
    ? saveAddress
      ? "New · Will save"
      : "One-time address"
    : "Saved address";

  const showThresholdBox =
    deliverySettings !== null &&
    deliverySettings.flatFeeKobo > 0 &&
    deliverySettings.freeDeliveryThresholdKobo !== null &&
    deliverySettings.freeDeliveryThresholdKobo > 0;

  const thresholdKobo = deliverySettings?.freeDeliveryThresholdKobo ?? 0;
  const remainingForFreeKobo = Math.max(0, thresholdKobo - cartTotalKobo);
  const progressPct =
    thresholdKobo > 0 ? Math.min(100, Math.round((cartTotalKobo / thresholdKobo) * 100)) : 0;

  return (
    <div className="min-h-screen bg-app-cream">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="flex items-center gap-2 text-sm text-app-text-light hover:text-app-green mb-5 transition-colors"
        >
          <ArrowLeft className="size-4" /> Back
        </button>

        <h1 className="text-2xl font-semibold text-app-green mb-4">Checkout</h1>

        {/* 2-Step Stepper */}
        <div className="flex items-center gap-2.5 mb-6 flex-wrap">
          <button
            type="button"
            disabled={submitting}
            onClick={() => setStep(1)}
            className={`px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${
              step === 1
                ? "bg-app-green text-white"
                : "bg-green-100 text-app-green"
            }`}
          >
            1. Delivery Address
          </button>
          <ChevronRight className="size-4 text-app-text-light" />
          <button
            type="button"
            disabled={submitting}
            onClick={handleContinueToReview}
            className={`px-4 py-2 rounded-xl text-sm font-semibold transition-colors ${
              step === 2
                ? "bg-app-green text-white"
                : "bg-white text-app-text-light"
            }`}
          >
            2. Review &amp; Pay
          </button>
        </div>

        {(loadError || settingsError) && (
          <div className="mb-5">
            <p role="alert" className="text-sm text-app-error font-medium">
              {loadError || settingsError}
            </p>
            <button
              type="button"
              onClick={reload}
              className="mt-1 text-sm font-semibold text-app-green underline"
            >
              Try again
            </button>
          </div>
        )}

        <div className="grid md:grid-cols-3 gap-6 items-start">
          <div className="md:col-span-2">
            {step === 1 && submitError && (
              <p role="alert" className="text-sm text-app-error font-medium mb-4">
                {submitError}
              </p>
            )}
            {step === 1 ? (
              <CheckoutAddress
                savedAddresses={savedAddresses}
                selectedAddressId={selectedAddressId}
                onSelectSavedAddress={(id) => {
                  setSelectedAddressId(id);
                  setUseInlineAddress(false);
                  setInlineErrors({});
                }}
                useInlineAddress={useInlineAddress}
                onToggleInlineAddress={() => {
                  setUseInlineAddress((prev) => !prev);
                  setInlineErrors({});
                }}
                inlineAddress={inlineAddress}
                onChangeInlineAddress={setInlineAddress}
                saveAddress={saveAddress}
                onChangeSaveAddress={setSaveAddress}
                inlineErrors={inlineErrors}
                onContinue={handleContinueToReview}
              />
            ) : (
              <CheckoutReview
                addressSummary={addressSummary}
                addressBadge={addressBadge}
                items={items}
                totalKobo={totalKobo}
                submitting={submitting}
                disabled={!deliverySettings}
                error={submitError}
                onChangeAddress={() => {
                  setSubmitError("");
                  setStep(1);
                }}
                onPay={() => void handlePayWithPaystack()}
              />
            )}
          </div>

          {/* Order Summary Sidebar — Zero Tax Row */}
          <aside className="bg-white rounded-2xl p-5 sticky top-24">
            <h3 className="text-sm font-semibold text-app-green mb-4">Order Summary</h3>
            <div className="space-y-2.5 text-sm">
              <div className="flex justify-between">
                <span className="text-app-text-light">
                  Subtotal ({items.length} {items.length === 1 ? "item" : "items"})
                </span>
                <span className="font-medium text-app-text">
                  {formatNairaFromKobo(cartTotalKobo)}
                </span>
              </div>

              <div className="flex justify-between">
                <span className="text-app-text-light">Delivery</span>
                <span>
                  {!deliverySettings ? (
                    <span className="text-app-text-light">—</span>
                  ) : deliveryFeeKobo === 0 ? (
                    <span className="text-app-success font-medium">Free</span>
                  ) : (
                    formatNairaFromKobo(deliveryFeeKobo)
                  )}
                </span>
              </div>

              <div className="flex justify-between pt-3 mt-1 border-t border-app-border text-base font-bold text-app-green">
                <span>Total</span>
                <span data-testid="checkout-total">{formatNairaFromKobo(totalKobo)}</span>
              </div>
            </div>

            {showThresholdBox && (
              <div className="mt-4 p-3 rounded-xl bg-app-cream">
                <p className="text-xs font-medium text-app-green">
                  {remainingForFreeKobo === 0
                    ? "You unlocked free delivery!"
                    : `Add ${formatNairaFromKobo(remainingForFreeKobo)} more for free delivery`}
                </p>
                <div className="h-1.5 bg-app-cream-dark rounded-full overflow-hidden mt-2">
                  <div
                    className="h-full bg-app-green rounded-full transition-all"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
};

export default Checkout;
