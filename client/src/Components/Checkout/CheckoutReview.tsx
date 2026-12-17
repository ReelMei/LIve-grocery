import { Lock, Truck } from "lucide-react";
import type { CartItem } from "../../Types";
import {
  calculatePortionSummary,
  formatNairaFromKobo,
  getProductId,
} from "../../utils/portions";

interface CheckoutReviewProps {
  addressSummary: string;
  addressBadge: string;
  items: CartItem[];
  totalKobo: number;
  submitting: boolean;
  disabled: boolean;
  error: string;
  onChangeAddress: () => void;
  onPay: () => void;
}

export default function CheckoutReview({
  addressSummary,
  addressBadge,
  items,
  totalKobo,
  submitting,
  disabled,
  error,
  onChangeAddress,
  onPay,
}: CheckoutReviewProps) {
  return (
    <div className="bg-white rounded-2xl p-6 animate-fade-in">
      <div className="flex items-center justify-between gap-3 mb-5">
        <h2 className="text-lg font-semibold text-app-green">Review &amp; Pay</h2>
        <button
          type="button"
          disabled={submitting}
          onClick={onChangeAddress}
          className="px-3 py-1.5 text-xs font-semibold rounded-xl bg-app-cream text-app-green hover:bg-app-cream-dark transition-colors disabled:opacity-55"
        >
          Change address
        </button>
      </div>

      {/* Delivery Address Summary */}
      <div className="mb-5 p-4 bg-app-cream rounded-xl">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="text-sm font-semibold text-app-green flex items-center gap-1.5">
            <Truck className="size-4" /> Delivering to
          </span>
          <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-green-100 text-green-800">
            {addressBadge}
          </span>
        </div>
        <p className="text-sm text-app-text">{addressSummary}</p>
      </div>

      {/* Items */}
      <div className="mb-5">
        <h3 className="text-sm font-semibold text-app-green mb-2">
          Items ({items.length})
        </h3>
        <div className="divide-y divide-app-cream-dark">
          {items.map((item) => {
            const summary = calculatePortionSummary(item.product, item.quantity);
            return (
              <div key={getProductId(item.product)} className="flex items-center gap-3 py-2.5">
                {item.product.image ? (
                  <img
                    src={item.product.image}
                    alt={item.product.name}
                    className="size-12 rounded-xl object-cover bg-app-cream shrink-0"
                  />
                ) : (
                  <div className="size-12 rounded-xl bg-app-cream flex-center text-xs font-semibold text-app-text-light shrink-0">
                    IMG
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium text-app-green truncate">
                    {item.product.name}
                  </p>
                  <p className="text-xs text-app-text-light">
                    {summary.portionsLabel} &middot; {summary.quantityLabel}
                  </p>
                </div>
                <span className="text-sm font-semibold text-app-green">
                  {summary.formattedSubtotal}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      <p className="text-xs text-app-text-light mb-4 flex items-start gap-2">
        <Lock className="size-3.5 shrink-0 mt-0.5 text-app-green" />
        <span>
          You&apos;ll be redirected to Paystack Hosted Checkout to complete payment in NGN. Your
          items are held for 30 minutes while you pay.
        </span>
      </p>

      {error && (
        <p role="alert" className="text-sm text-app-error font-medium mb-3">
          {error}
        </p>
      )}

      <button
        type="button"
        onClick={onPay}
        disabled={submitting || disabled}
        className="w-full py-3.5 px-5 bg-app-orange text-white text-sm font-semibold rounded-xl hover:bg-app-orange-dark transition-colors disabled:opacity-55 disabled:cursor-not-allowed"
      >
        {submitting
          ? "Redirecting to Paystack..."
          : `Pay ${formatNairaFromKobo(totalKobo)} with Paystack`}
      </button>
    </div>
  );
}
