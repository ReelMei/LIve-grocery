import { useNavigate } from "react-router-dom";
import { useCart } from "../Context/CartContext";
import { ArrowRight, Minus, Plus, ShoppingBag, Trash2, X } from "lucide-react";
import {
  calculatePortionSummary,
  formatNairaFromKobo,
  getProductId,
} from "../utils/portions";

const CartSidebar = () => {
  const {
    items,
    updateQuantity,
    removeFromCart,
    cartTotalKobo,
    isCartOpen,
    setIsCartOpen,
  } = useCart();

  const navigate = useNavigate();

  if (!isCartOpen) return null;

  return (
    <>
      {/* Overlay */}
      <div
        onClick={() => setIsCartOpen(false)}
        className="fixed inset-0 bg-black/40 z-50 transition-opacity"
      />

      {/* Sidebar */}
      <aside
        aria-label="Shopping Cart"
        className="fixed right-0 top-0 h-full w-full max-w-md bg-white z-50 shadow-2xl flex flex-col animate-slide-in-right"
      >
        {/* Header */}
        <div className="flex items-center justify-between p-5 border-b border-app-green">
          <div className="flex items-center gap-2">
            <ShoppingBag className="size-5" />
            <h2 className="text-lg font-medium">Your Cart</h2>
            <span className="px-2 py-0.5 text-xs font-semibold bg-app-cream rounded-full">
              {items.length} {items.length === 1 ? "item" : "items"}
            </span>
          </div>
          <button
            type="button"
            aria-label="Close cart"
            onClick={() => setIsCartOpen(false)}
            className="p-2 rounded-xl hover:bg-app-cream transition-colors"
          >
            <X className="size-5" />
          </button>
        </div>

        {/* Cart Items */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-full text-center">
              <ShoppingBag className="size-16 mb-4 text-app-border" />
              <h4 className="text-lg font-medium mb-1">Your Cart is Empty</h4>
            </div>
          ) : (
            items.map((item) => {
              const productId = getProductId(item.product);
              const summary = calculatePortionSummary(item.product, item.quantity);

              return (
                <div
                  key={productId}
                  data-testid="cart-item"
                  className="flex gap-3 bg-app-cream/60 rounded-xl p-3"
                >
                  {item.product.image ? (
                    <img
                      src={item.product.image}
                      alt={item.product.name}
                      className="size-16 rounded-lg object-cover shrink-0"
                    />
                  ) : (
                    <div className="size-16 rounded-lg bg-app-cream flex items-center justify-center shrink-0 text-app-green font-semibold text-lg">
                      {item.product.name.charAt(0).toUpperCase()}
                    </div>
                  )}

                  <div className="flex-1 min-w-0">
                    <h4 className="text-sm font-semibold truncate">{item.product.name}</h4>
                    <p className="text-xs text-app-text-light">
                      {summary.formattedUnitPrice} / {summary.basePortionLabel}
                    </p>
                    <p className="text-xs font-medium text-app-green mt-0.5">
                      <span>{summary.portionsLabel}</span>
                      {" · "}
                      <span>{summary.quantityLabel}</span>
                    </p>

                    <div className="flex items-center justify-between mt-2">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          aria-label={`Decrease portions for ${item.product.name}`}
                          onClick={() => updateQuantity(productId, item.quantity - 1)}
                          className="size-7 rounded-lg bg-white border border-app-border flex items-center justify-center"
                        >
                          <Minus className="size-3" />
                        </button>

                        <span className="text-sm font-semibold w-6 text-center">
                          {item.quantity}
                        </span>

                        <button
                          type="button"
                          aria-label={`Increase portions for ${item.product.name}`}
                          onClick={() => updateQuantity(productId, item.quantity + 1)}
                          className="size-7 rounded-lg bg-white border border-app-border flex items-center justify-center"
                        >
                          <Plus className="size-3" />
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold">
                          {summary.formattedSubtotal}
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove ${item.product.name}`}
                          onClick={() => removeFromCart(productId)}
                          className="p-1 text-app-text-light hover:text-app-error transition-colors"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        {items.length > 0 && (
          <div className="p-5 border-t border-app-border space-y-3">
            <div className="flex justify-between text-sm">
              <span className="text-app-text">Subtotal</span>
              <span data-testid="cart-subtotal" className="font-medium">
                {formatNairaFromKobo(cartTotalKobo)}
              </span>
            </div>

            <div className="flex justify-between text-base font-semibold border-t border-app-border pt-3">
              <span>Total</span>
              <span>{formatNairaFromKobo(cartTotalKobo)}</span>
            </div>

            <button
              type="button"
              onClick={() => {
                setIsCartOpen(false);
                navigate("/checkout");
                window.scrollTo(0, 0);
              }}
              className="w-full py-3 bg-app-orange text-white font-semibold rounded-xl hover:bg-app-orange-dark transition-colors flex-center gap-2 active:scale-[0.98]"
            >
              Checkout Here <ArrowRight className="size-4" />
            </button>
          </div>
        )}
      </aside>
    </>
  );
};

export default CartSidebar;
