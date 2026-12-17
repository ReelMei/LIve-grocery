import { ChevronRight, MapPin, Plus } from "lucide-react";
import type { FieldErrors } from "../../api";
import type { ApiSavedAddress } from "../../services/orderApi";
import type { InlineCheckoutAddress } from "../../Types";

interface CheckoutAddressProps {
  savedAddresses: ApiSavedAddress[];
  selectedAddressId: string | null;
  onSelectSavedAddress: (id: string) => void;
  useInlineAddress: boolean;
  onToggleInlineAddress: () => void;
  inlineAddress: InlineCheckoutAddress;
  onChangeInlineAddress: (next: InlineCheckoutAddress) => void;
  saveAddress: boolean;
  onChangeSaveAddress: (save: boolean) => void;
  inlineErrors: FieldErrors;
  onContinue: () => void;
}

const CheckoutAddress = ({
  savedAddresses,
  selectedAddressId,
  onSelectSavedAddress,
  useInlineAddress,
  onToggleInlineAddress,
  inlineAddress,
  onChangeInlineAddress,
  saveAddress,
  onChangeSaveAddress,
  inlineErrors,
  onContinue,
}: CheckoutAddressProps) => {
  const hasSaved = savedAddresses.length > 0;

  const updateField = (field: keyof InlineCheckoutAddress, value: string | boolean) => {
    onChangeInlineAddress({ ...inlineAddress, [field]: value });
  };

  return (
    <div className="bg-white rounded-2xl p-6 animate-fade-in">
      <h2 className="text-lg font-semibold text-app-green mb-4 flex items-center gap-2">
        <MapPin className="size-5" /> Delivery Address
      </h2>

      {hasSaved && (
        <div className="grid sm:grid-cols-2 gap-3 mb-4">
          {savedAddresses.map((addr) => {
            const isSelected = !useInlineAddress && selectedAddressId === addr.id;
            return (
              <button
                type="button"
                key={addr.id}
                onClick={() => onSelectSavedAddress(addr.id)}
                className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
                  isSelected
                    ? "border-app-green bg-app-cream"
                    : "border-app-border bg-white hover:bg-app-cream"
                }`}
              >
                <div className="flex items-center gap-2 mb-1">
                  <span className="font-semibold text-app-green text-sm">{addr.label}</span>
                  {addr.isDefault && (
                    <span className="text-[10px] font-semibold text-app-orange uppercase tracking-wider bg-orange-50 px-2 py-0.5 rounded-full">
                      Default
                    </span>
                  )}
                </div>
                <p className="text-sm text-app-text truncate">{addr.address}</p>
                <p className="text-xs text-app-text-light">
                  {addr.city}, {addr.state} {addr.zip}
                </p>
              </button>
            );
          })}
        </div>
      )}

      {hasSaved && (
        <button
          type="button"
          onClick={onToggleInlineAddress}
          className="w-full py-2.5 px-4 rounded-xl bg-app-cream text-app-green text-sm font-semibold hover:bg-app-cream-dark transition-colors flex items-center justify-center gap-1.5"
        >
          {useInlineAddress ? (
            "Use a saved address instead"
          ) : (
            <>
              <Plus className="size-4" /> Deliver to a new address
            </>
          )}
        </button>
      )}

      {useInlineAddress && (
        <div className={hasSaved ? "mt-5 pt-5 border-t border-app-border" : ""}>
          <h3 className="text-sm font-semibold text-app-green mb-3">New Delivery Address</h3>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="sm:col-span-2 block">
              <span className="block text-xs font-medium text-app-green mb-1">Label</span>
              <input
                type="text"
                placeholder="e.g. Home, Office"
                value={inlineAddress.label}
                onChange={(e) => updateField("label", e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-app-border bg-white focus:border-app-green outline-none"
              />
              {inlineErrors.label?.[0] && (
                <p role="alert" className="text-xs text-app-error mt-1">
                  {inlineErrors.label[0]}
                </p>
              )}
            </label>

            <label className="sm:col-span-2 block">
              <span className="block text-xs font-medium text-app-green mb-1">Street address</span>
              <input
                type="text"
                placeholder="14 Admiralty Way, Lekki Phase 1"
                value={inlineAddress.address}
                onChange={(e) => updateField("address", e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-app-border bg-white focus:border-app-green outline-none"
              />
              {inlineErrors.address?.[0] && (
                <p role="alert" className="text-xs text-app-error mt-1">
                  {inlineErrors.address[0]}
                </p>
              )}
            </label>

            <label className="block">
              <span className="block text-xs font-medium text-app-green mb-1">City</span>
              <input
                type="text"
                placeholder="Lagos"
                value={inlineAddress.city}
                onChange={(e) => updateField("city", e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-app-border bg-white focus:border-app-green outline-none"
              />
              {inlineErrors.city?.[0] && (
                <p role="alert" className="text-xs text-app-error mt-1">
                  {inlineErrors.city[0]}
                </p>
              )}
            </label>

            <label className="block">
              <span className="block text-xs font-medium text-app-green mb-1">State</span>
              <input
                type="text"
                placeholder="Lagos"
                value={inlineAddress.state}
                onChange={(e) => updateField("state", e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-app-border bg-white focus:border-app-green outline-none"
              />
              {inlineErrors.state?.[0] && (
                <p role="alert" className="text-xs text-app-error mt-1">
                  {inlineErrors.state[0]}
                </p>
              )}
            </label>

            <label className="sm:col-span-2 block">
              <span className="block text-xs font-medium text-app-green mb-1">
                Postal / Zip code
              </span>
              <input
                type="text"
                placeholder="106104"
                value={inlineAddress.zip}
                onChange={(e) => updateField("zip", e.target.value)}
                className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-app-border bg-white focus:border-app-green outline-none"
              />
              {inlineErrors.zip?.[0] && (
                <p role="alert" className="text-xs text-app-error mt-1">
                  {inlineErrors.zip[0]}
                </p>
              )}
            </label>
          </div>

          <label className="mt-4 flex items-center justify-between gap-3 p-3.5 rounded-xl bg-app-cream cursor-pointer">
            <div>
              <span className="block text-sm font-semibold text-app-green">
                Save for future orders
              </span>
              <span className="block text-xs text-app-text-light">
                Keep this address in your address book.
              </span>
            </div>
            <input
              type="checkbox"
              checked={saveAddress}
              onChange={(e) => {
                const next = e.target.checked;
                onChangeSaveAddress(next);
                if (!next && inlineAddress.isDefault) {
                  updateField("isDefault", false);
                }
              }}
              className="size-4 accent-app-green"
            />
          </label>

          {saveAddress && (
            <label className="mt-2.5 flex items-center gap-2 text-xs text-app-green cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(inlineAddress.isDefault)}
                onChange={(e) => updateField("isDefault", e.target.checked)}
                className="size-4 accent-app-green"
              />
              Set as my default delivery address
            </label>
          )}
        </div>
      )}

      <div className="mt-6 flex justify-end">
        <button
          type="button"
          onClick={onContinue}
          className="px-5 py-2.5 bg-app-green text-white text-sm font-semibold rounded-xl hover:bg-app-green-light transition-colors flex items-center gap-1.5"
        >
          Continue to Review &amp; Pay <ChevronRight className="size-4" />
        </button>
      </div>
    </div>
  );
};

export default CheckoutAddress;
