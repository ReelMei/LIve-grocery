import { Link, useNavigate, useParams } from "react-router-dom";
import { useCart } from "../Context/CartContext";
import { useEffect, useState } from "react";
import type { Product } from "../Types";
import Loading from "../Components/Loading";
import {
  ArrowBigRight,
  ArrowLeft,
  Home,
  Leaf,
  Minus,
  Plus,
  ShoppingCart,
  Star,
} from "lucide-react";
import DummyReviewsSection from "../assets/DummyReviewsSection";
import ProductCard from "../Components/Home/ProductCard";
import { getProduct, getProducts } from "../services/productApi";
import {
  calculatePortionSummary,
  formatAvailableStock,
  formatNairaFromKobo,
  getProductId,
  isProductAvailable,
} from "../utils/portions";

const ProductPage = () => {
  const { id } = useParams();
  const navigate = useNavigate();
  const { items, addToCart, updateQuantity, removeFromCart } = useCart();

  const [fetched, setFetched] = useState<{
    id: string;
    product: Product | null;
    notFound: boolean;
  } | null>(null);
  const [relatedState, setRelatedState] = useState<{
    productId: string;
    products: Product[];
  }>({ productId: "", products: [] });
  const [localSelection, setLocalSelection] = useState<{
    id: string | undefined;
    quantity: number;
  }>({ id, quantity: 1 });
  const localQuantity = localSelection.id === id ? localSelection.quantity : 1;

  useEffect(() => {
    window.scrollTo(0, 0);
    if (!id) return;

    const controller = new AbortController();
    getProduct(id, controller.signal)
      .then((item) => {
        if (!controller.signal.aborted) {
          setFetched({ id, product: item, notFound: false });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFetched({ id, product: null, notFound: true });
        }
      });

    return () => controller.abort();
  }, [id]);

  const loading = Boolean(id && fetched?.id !== id);
  const product: Product | null = fetched && fetched.id === id ? fetched.product : null;
  const notFound = !id || Boolean(fetched && fetched.id === id && fetched.notFound);

  const productCategory = product?.category;
  const currentProductId = product ? getProductId(product) : "";

  useEffect(() => {
    if (!productCategory || !currentProductId) return;

    const controller = new AbortController();
    getProducts({ category: productCategory }, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) {
          setRelatedState({
            productId: currentProductId,
            products: list.filter((item) => getProductId(item) !== currentProductId).slice(0, 5),
          });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setRelatedState({ productId: currentProductId, products: [] });
        }
      });

    return () => controller.abort();
  }, [productCategory, currentProductId]);

  const relatedProducts =
    relatedState.productId === currentProductId ? relatedState.products : [];

  if (loading) return <Loading />;

  if (notFound || !product) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center p-8 text-center">
        <h1 className="text-2xl font-semibold text-app-green mb-2">Product not found</h1>
        <p className="text-sm text-app-text-light mb-6">
          The product you are looking for is unavailable.
        </p>
        <Link
          to="/products"
          className="px-5 py-2.5 bg-app-green text-white rounded-xl font-medium"
        >
          Browse Products
        </Link>
      </div>
    );
  }

  const productId = getProductId(product);
  const cartItem = items.find((item) => getProductId(item.product) === productId);
  const inCart = !!cartItem;
  const displayQuantity = inCart ? cartItem.quantity : localQuantity;
  const portionSummary = calculatePortionSummary(product, displayQuantity);
  const available = isProductAvailable(product);
  const unavailableLabel = product.isActive === false ? "Unavailable" : "Out of Stock";

  const categoryLabel = product.category.replace(/-/g, " ");

  const handleMinus = () => {
    if (inCart) {
      if (cartItem.quantity > 1) updateQuantity(productId, cartItem.quantity - 1);
      else removeFromCart(productId);
    } else {
      setLocalSelection({ id, quantity: Math.max(1, localQuantity - 1) });
    }
  };

  const handlePlus = () => {
    if (!available) return;
    if (inCart) updateQuantity(productId, cartItem.quantity + 1);
    else setLocalSelection({ id, quantity: localQuantity + 1 });
  };

  return (
    <div className="min-h-screen">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* BreadCrumbs */}
        <nav className="flex items-center gap-2 text-sm text-app-text-light mb-6">
          <Link to="/" className="hover:text-app-green transition-colors">
            <Home className="size-4" />
          </Link>
          <span>/</span>
          <Link to="/products" className="hover:text-app-green transition-colors">
            Products
          </Link>
          <span>/</span>
          <Link
            to={`/products?category=${product.category}`}
            className="hover:text-app-green transition-colors capitalize"
          >
            {categoryLabel}
          </Link>
          <span>/</span>
          <span className="text-app-green font-medium truncate max-w-50">
            {product.name}
          </span>
        </nav>

        {/* BackButton */}
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="mb-6 items-center text-sm text-app-text-light hover:text-app-green transitions-colors flex gap-1.5"
        >
          <ArrowLeft className="size-4" /> Return
        </button>

        {/* Product Details Section */}
        <div className="bg-white/50 rounded-2xl overflow-hidden">
          <div className="grid md:grid-cols-2 gap-0">
            {/* LeftSide */}
            <div className="relative flex-center p-8 md:p-12 min-h-80 md:min-h-120">
              {product.image ? (
                <img
                  src={product.image}
                  alt={product.name}
                  className="w-auto object-contain max-h-90"
                />
              ) : (
                <div className="size-48 rounded-2xl bg-app-cream flex items-center justify-center text-app-green text-4xl font-semibold">
                  {product.name.charAt(0).toUpperCase()}
                </div>
              )}

              {/* Badges */}
              <div className="absolute top-5 left-5 flex flex-wrap gap-1.5">
                {!available && (
                  <span className="px-2.5 py-1 text-xs font-semibold bg-zinc-800 text-white rounded-full">
                    {unavailableLabel}
                  </span>
                )}
                {product.isOrganic && (
                  <span className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold bg-app-green text-white rounded-full">
                    <Leaf className="w-3 h-3" />
                    Organic
                  </span>
                )}
                {available && product.discount > 0 && (
                  <span className="px-2.5 py-1 text-xs font-semibold bg-app-orange text-white rounded-full">
                    {product.discount} % OFF
                  </span>
                )}
              </div>
            </div>

            {/* RightSide */}
            <div className="p-6 md:p-10 flex flex-col justify-center">
              <span className="text-xs capitalize font-medium text-app-text-light tracking-wider mb-2">
                {categoryLabel}
              </span>
              <h1 className="text-2xl md:text-3xl font-semibold text-app-green mb-3">
                {product.name}
              </h1>

              {/* Rating */}
              {product.rating > 0 && (
                <div className="flex items-center gap-2 mb-5">
                  <div className="flex items-center gap-0.5">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <Star
                        key={star}
                        className={`w-4 h-4 ${
                          star <= Math.round(product.rating)
                            ? "text-app-warning fill-app-warning"
                            : "text-app-border"
                        }`}
                      />
                    ))}
                  </div>
                  <span className="text-sm font-medium">{product.rating}</span>
                  <span className="text-sm text-app-text-light">
                    ({product.reviewCount})
                  </span>
                </div>
              )}

              {/* Price */}
              <div className="flex items-baseline gap-3 mb-2">
                <span className="text-3xl md:text-4xl font-semibold text-app-green">
                  {portionSummary.formattedUnitPrice}
                </span>
                <span className="text-sm text-app-text-light">
                  per {portionSummary.basePortionLabel}
                </span>
                {product.originalPrice > product.price && (
                  <span className="text-lg text-app-text-light line-through">
                    {formatNairaFromKobo(Math.round(product.originalPrice * 100))}
                  </span>
                )}
              </div>

              <p className="text-xs font-medium text-app-text-light mb-5">
                {portionSummary.portionsLabel} · {portionSummary.quantityLabel} ·{" "}
                {portionSummary.formattedSubtotal}
              </p>

              {/* Description */}
              <p className="text-sm text-app-text-light leading-relaxed mb-6">
                {product.description}
              </p>

              {/* Stock */}
              <div className="mb-6">
                {available ? (
                  <span className="font-medium text-sm text-app-success">
                    In Stock ({formatAvailableStock(product)} available)
                  </span>
                ) : (
                  <span className="text-sm text-app-error font-medium">
                    {product.isActive === false ? "Currently Unavailable" : "Out Of Stock"}
                  </span>
                )}
              </div>

              {/* Add to Cart & Goods Quantity */}
              <div className="flex items-center gap-3">
                <div className="flex items-center border border-app-border rounded-xl overflow-hidden">
                  <button
                    type="button"
                    aria-label="Decrease portions"
                    disabled={!available && !inCart}
                    onClick={handleMinus}
                    className="p-3 hover:bg-app-cream transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="px-5 text-sm font-semibold min-w-10 text-center">
                    {displayQuantity}
                  </span>
                  <button
                    type="button"
                    aria-label="Increase portions"
                    disabled={!available}
                    onClick={handlePlus}
                    className="p-3 hover:bg-app-cream transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
                <button
                  type="button"
                  disabled={!available}
                  onClick={() => {
                    if (available && !inCart) addToCart(product, localQuantity);
                  }}
                  className={`flex-1 py-3 font-semibold rounded-xl transition-colors flex-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98] ${
                    inCart
                      ? "bg-app-green text-app-cream border border-app-green"
                      : "bg-app-orange text-white hover:bg-app-orange-dark"
                  }`}
                >
                  <ShoppingCart className="w-4 h-4" />
                  {!available ? unavailableLabel : inCart ? "On Cart" : "Add to Cart"}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Customer Reviews */}
        {product.reviewCount > 0 && <DummyReviewsSection product={product} />}

        {/* Related Products */}
        {relatedProducts.length > 0 && (
          <section className="mt-12 mb-44">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h2 className="text-2xl font-semibold text-app-green">
                  Related Products
                </h2>
                <p className="text-sm text-app-text-light mt-1">
                  more from {categoryLabel}
                </p>
              </div>
              <Link
                className="text-sm font-semibold text-app-orange hover:text-app-orange-dark flex items-center gap-1 transition-colors"
                to={`/products?category=${product.category}`}
              >
                View All <ArrowBigRight className="size-4" />
              </Link>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 xl:gap-8">
              {relatedProducts.map((rp) => (
                <ProductCard key={getProductId(rp)} product={rp} />
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};

export default ProductPage;
