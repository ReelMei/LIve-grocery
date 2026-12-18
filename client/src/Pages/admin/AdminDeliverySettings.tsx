import { useEffect, useMemo, useState } from "react";
import Loading from "../../Components/Loading";
import { ApiError } from "../../api";
import { useAuth } from "../../Context/AuthContext";
import {
  fetchAdminDeliverySettings,
  updateDeliverySettings,
} from "../../services/orderApi";
import {
  formatNairaFromKobo,
  koboToNairaInput,
  parseNairaInputToKobo,
} from "../../utils/portions";

function formatApiError(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    const details = Object.values(error.fieldErrors).flat().filter(Boolean).join(" ");
    return details || error.message;
  }
  return fallback;
}

export default function AdminDeliverySettings() {
  const { state, expireSession } = useAuth();
  const token = state.status === "authenticated" ? state.session.token : undefined;

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [attempt, setAttempt] = useState(0);

  const [feeInput, setFeeInput] = useState("0");
  const [thresholdEnabled, setThresholdEnabled] = useState(false);
  const [thresholdInput, setThresholdInput] = useState("");

  const [feeError, setFeeError] = useState("");
  const [thresholdError, setThresholdError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [savedMessage, setSavedMessage] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();

    fetchAdminDeliverySettings(token, controller.signal)
      .then((settings) => {
        if (controller.signal.aborted) return;
        setLoadError("");
        setFeeInput(koboToNairaInput(settings.flatFeeKobo));
        if (settings.freeDeliveryThresholdKobo !== null) {
          setThresholdEnabled(true);
          setThresholdInput(koboToNairaInput(settings.freeDeliveryThresholdKobo));
        } else {
          setThresholdEnabled(false);
          setThresholdInput("");
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401) {
          expireSession(token);
        }
        setLoadError(formatApiError(error, "Could not load delivery settings. Please try again."));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [attempt, expireSession, token]);

  const parsedFeeKobo = useMemo(() => parseNairaInputToKobo(feeInput), [feeInput]);
  const parsedThresholdKobo = useMemo(
    () => (thresholdEnabled ? parseNairaInputToKobo(thresholdInput) : null),
    [thresholdEnabled, thresholdInput],
  );

  const previewText = useMemo(() => {
    if (parsedFeeKobo === null) {
      return "Enter a valid non-negative NGN delivery fee to preview shopper pricing.";
    }
    if (parsedFeeKobo === 0) {
      return "Delivery is currently free for all orders.";
    }
    if (thresholdEnabled && parsedThresholdKobo !== null && parsedThresholdKobo > 0) {
      return `Shoppers pay ${formatNairaFromKobo(parsedFeeKobo)} for delivery, or Free on orders of ${formatNairaFromKobo(parsedThresholdKobo)} or more.`;
    }
    return `Shoppers pay a flat ${formatNairaFromKobo(parsedFeeKobo)} delivery fee on every order.`;
  }, [parsedFeeKobo, parsedThresholdKobo, thresholdEnabled]);

  const handleFeeChange = (value: string) => {
    setFeeInput(value);
    setFeeError("");
    setSubmitError("");
    setSavedMessage("");
  };

  const handleThresholdToggle = (checked: boolean) => {
    setThresholdEnabled(checked);
    setThresholdError("");
    setSubmitError("");
    setSavedMessage("");
  };

  const handleThresholdChange = (value: string) => {
    setThresholdInput(value);
    setThresholdError("");
    setSubmitError("");
    setSavedMessage("");
  };

  const handleResetDefaults = () => {
    setFeeInput("0");
    setThresholdEnabled(false);
    setThresholdInput("");
    setFeeError("");
    setThresholdError("");
    setSubmitError("");
    setSavedMessage("");
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!token || saving) return;

    setFeeError("");
    setThresholdError("");
    setSubmitError("");
    setSavedMessage("");

    let hasError = false;
    const flatFeeKobo = parseNairaInputToKobo(feeInput);
    if (flatFeeKobo === null) {
      setFeeError("Enter a non-negative NGN amount with up to 2 decimal places.");
      hasError = true;
    }

    let freeDeliveryThresholdKobo: number | null = null;
    if (thresholdEnabled) {
      const parsed = parseNairaInputToKobo(thresholdInput);
      if (parsed === null || parsed <= 0) {
        setThresholdError(
          "Enter a minimum subtotal greater than ₦0 with up to 2 decimal places.",
        );
        hasError = true;
      } else {
        freeDeliveryThresholdKobo = parsed;
      }
    }

    if (hasError || flatFeeKobo === null) return;

    setSaving(true);
    try {
      const updated = await updateDeliverySettings(
        {
          flatFeeKobo,
          freeDeliveryThresholdKobo,
        },
        token,
      );
      setFeeInput(koboToNairaInput(updated.flatFeeKobo));
      if (updated.freeDeliveryThresholdKobo !== null) {
        setThresholdEnabled(true);
        setThresholdInput(koboToNairaInput(updated.freeDeliveryThresholdKobo));
      } else {
        setThresholdEnabled(false);
        setThresholdInput("");
      }
      setSavedMessage(
        "Delivery settings saved. Changes apply to new checkouts only; existing orders keep the delivery fee they were quoted.",
      );
    } catch (error: unknown) {
      if (error instanceof ApiError && error.status === 401) {
        expireSession(token);
      }
      if (error instanceof ApiError) {
        const feeFieldErr = error.fieldErrors.flatFeeKobo?.[0];
        const thresholdFieldErr = error.fieldErrors.freeDeliveryThresholdKobo?.[0];
        if (feeFieldErr) setFeeError(feeFieldErr);
        if (thresholdFieldErr) setThresholdError(thresholdFieldErr);
        if (!feeFieldErr && !thresholdFieldErr) {
          setSubmitError(formatApiError(error, "Could not save delivery settings. Please try again."));
        }
      } else {
        setSubmitError(formatApiError(error, "Could not save delivery settings. Please try again."));
      }
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-2xl p-8 max-w-2xl">
        <Loading />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="bg-white rounded-2xl p-6 max-w-2xl space-y-4">
        <h1 className="text-2xl font-semibold text-app-green">Delivery Settings</h1>
        <p role="alert" className="text-sm text-app-error">
          {loadError}
        </p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            setLoadError("");
            setAttempt((count) => count + 1);
          }}
          className="px-5 py-2.5 rounded-xl bg-app-green text-white text-sm font-semibold hover:bg-app-green-light transition-colors"
        >
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-2xl p-6 max-w-2xl">
      <h1 className="text-2xl font-semibold text-app-green mb-1">Delivery Settings</h1>
      <p className="text-sm text-app-text-light mb-5">
        Set the flat delivery fee and optional free-delivery threshold for new checkouts.
      </p>

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div>
          <label
            htmlFor="admin-delivery-fee"
            className="block text-sm font-medium text-app-green mb-1.5"
          >
            Flat delivery fee (₦ NGN)
          </label>
          <input
            id="admin-delivery-fee"
            name="flatFeeNaira"
            type="text"
            inputMode="decimal"
            value={feeInput}
            onChange={(e) => handleFeeChange(e.target.value)}
            disabled={saving}
            placeholder="0"
            className="w-full px-3.5 py-2.5 text-sm border border-app-border rounded-xl bg-white text-app-text focus:outline-none focus:border-app-green disabled:opacity-55"
          />
          <p className="text-xs text-app-text-light mt-1.5">
            Set to 0 for free delivery on all orders.
          </p>
          {feeError && (
            <p role="alert" className="text-sm text-app-error mt-1.5">
              {feeError}
            </p>
          )}
        </div>

        <label
          htmlFor="admin-threshold-toggle"
          className="flex items-center justify-between gap-3 px-3.5 py-3 bg-app-cream rounded-xl cursor-pointer"
        >
          <div>
            <div className="text-sm font-semibold text-app-green">
              Enable free-delivery threshold
            </div>
            <div className="text-xs text-app-text-light">
              Waive the flat fee at or above a minimum subtotal.
            </div>
          </div>
          <input
            id="admin-threshold-toggle"
            type="checkbox"
            checked={thresholdEnabled}
            onChange={(e) => handleThresholdToggle(e.target.checked)}
            disabled={saving}
            className="size-4.5 accent-app-green"
          />
        </label>

        {thresholdEnabled && (
          <div>
            <label
              htmlFor="admin-delivery-threshold"
              className="block text-sm font-medium text-app-green mb-1.5"
            >
              Minimum subtotal for free delivery (₦ NGN)
            </label>
            <input
              id="admin-delivery-threshold"
              name="freeDeliveryThresholdNaira"
              type="text"
              inputMode="decimal"
              value={thresholdInput}
              onChange={(e) => handleThresholdChange(e.target.value)}
              disabled={saving}
              placeholder="20000"
              className="w-full px-3.5 py-2.5 text-sm border border-app-border rounded-xl bg-white text-app-text focus:outline-none focus:border-app-green disabled:opacity-55"
            />
            {thresholdError && (
              <p role="alert" className="text-sm text-app-error mt-1.5">
                {thresholdError}
              </p>
            )}
          </div>
        )}

        <div className="pt-1 space-y-1.5">
          <p
            aria-live="polite"
            data-testid="delivery-settings-preview"
            className="text-sm font-medium text-app-green"
          >
            {previewText}
          </p>
          <p className="text-xs text-app-text-light">
            Changes apply to new checkouts only. Existing orders keep the delivery fee they were
            quoted.
          </p>
        </div>

        {submitError && (
          <p role="alert" className="text-sm text-app-error">
            {submitError}
          </p>
        )}

        {savedMessage && (
          <p role="status" className="text-sm font-medium text-app-success">
            {savedMessage}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3 pt-2">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 rounded-xl bg-app-green text-white text-sm font-semibold hover:bg-app-green-light transition-colors disabled:opacity-55 disabled:cursor-not-allowed"
          >
            {saving ? "Saving…" : "Save Settings"}
          </button>
          <button
            type="button"
            onClick={handleResetDefaults}
            disabled={saving}
            className="px-5 py-2.5 rounded-xl bg-app-cream text-app-green text-sm font-semibold hover:bg-app-cream-dark transition-colors disabled:opacity-55 disabled:cursor-not-allowed"
          >
            Reset to ₦0 default
          </button>
        </div>
      </form>
    </div>
  );
}
