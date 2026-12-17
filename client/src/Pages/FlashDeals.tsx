import { useEffect, useState } from "react";
import type { Product } from "../Types";
import { Zap } from "lucide-react";
import Loading from "../Components/Loading";
import ProductCard from "../Components/Home/ProductCard";
import { getFlashDeals } from "../services/productApi";
import { getProductId } from "../utils/portions";

const FlashDeals = () => {
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    getFlashDeals(controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) {
          setProducts(list);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setProducts([]);
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, []);

  return (
    <div className="min-h-screen bg-app-cream">
      {/* Banner */}
      <div className="bg-linear-to-r from-app-orange to-app-orange-dark text-white py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <div className="flex-center gap-2 mb-3">
            <Zap className="size-6 fill-white" />
            <h1 className="text-2xl font-semibold">Flash Deals</h1>
            <Zap className="size-6 fill-white" />
          </div>
          <p className="text-white/80 max-w-md m-auto mt-2">
            Limited-time offers on fresh groceries. Grab your portions while stock lasts.
          </p>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {loading ? (
          <Loading />
        ) : products.length === 0 ? (
          <div className="text-center py-16">
            <Zap className="size-6 mx-auto mb-4 text-app-border" />
            <h2 className="text-lg font-semibold text-app-green mb-2">
              No active deals right now
            </h2>
            <p className="text-sm text-app-text-light">
              Check back soon for fresh offers.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 gap-4">
            {products.map((product) => (
              <ProductCard key={getProductId(product)} product={product} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default FlashDeals;
