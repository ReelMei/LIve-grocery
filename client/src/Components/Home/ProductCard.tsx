import { useNavigate } from "react-router-dom";
import type { Product } from "../../Types";
import { Plus, Star } from "lucide-react";
import { useCart } from "../../Context/CartContext";
import {
  formatNairaFromKobo,
  getProductId,
  getProductPriceKobo,
  isProductAvailable,
} from "../../utils/portions";

interface Props {
  product: Product;
}

const ProductCard = ({ product }: Props) => {
  const { addToCart } = useCart();
  const navigate = useNavigate();

  const productId = getProductId(product);
  const available = isProductAvailable(product);
  const priceKobo = getProductPriceKobo(product);
  const unavailableLabel = product.isActive === false ? "Unavailable" : "Out of Stock";

  return (
    <div
      className="bg-white rounded-2xl overflow-hidden shadow hover:shadow-md transition-all duration-300 group animate-fade-in cursor-pointer"
      onClick={() => navigate(`/products/${productId}`)}
    >
      <div className="relative aspect-square overflow-hidden bg-app-cream/40">
        {product.image ? (
          <img
            src={product.image}
            alt={product.name}
            className="w-full h-full object-cover p-4 group-hover:p-2 transition-all duration-300"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-app-green text-3xl font-semibold">
            {product.name.charAt(0).toUpperCase()}
          </div>
        )}

        <div className="absolute top-3 left-3 flex flex-wrap gap-1.5">
          {!available && (
            <span className="px-2 py-0.5 text-[10px] font-semibold uppercase bg-zinc-800/85 text-white rounded-full">
              {unavailableLabel}
            </span>
          )}
          {available && product.discount > 0 && (
            <span className="px-2 py-0.5 text-[10px] font-semibold uppercase bg-app-orange-dark text-white rounded-full">
              {product.discount} % OFF
            </span>
          )}
        </div>
      </div>

      {/* Product Details */}
      <div className="p-3.5 text-zinc-700">
        <h3 className="text-sm leading-snug mb-2 line-clamp-2">{product.name}</h3>

        {/* Rating */}
        {product.rating > 0 && (
          <div className="flex items-center gap-1 mb-2">
            <Star className="size-3 text-app-warning fill-app-warning" />
            <span className="text-xs font-medium text-app-text">{product.rating}</span>
            <span className="text-xs text-app-text-light">({product.reviewCount})</span>
          </div>
        )}

        {/* Pricing */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 truncate">
            <span className="text-base font-medium">{formatNairaFromKobo(priceKobo)}</span>
            <span className="text-xs text-app-text-light block">/{product.unit}</span>
            {product.originalPrice > product.price && (
              <span className="text-xs font-bold text-app-orange line-through ml-1.5">
                {formatNairaFromKobo(Math.round(product.originalPrice * 100))}
              </span>
            )}
          </div>
          <button
            type="button"
            disabled={!available}
            aria-label={available ? `Add ${product.name} to cart` : `${product.name} ${unavailableLabel}`}
            onClick={(e) => {
              e.stopPropagation();
              if (available) addToCart(product);
            }}
            className="size-7 rounded-full bg-app-orange text-white flex-center shrink-0 hover:bg-app-orange-dark transition-colors active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-app-orange"
          >
            <Plus className="size-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};

export default ProductCard;
