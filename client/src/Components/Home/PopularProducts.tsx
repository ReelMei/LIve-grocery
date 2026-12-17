import { useEffect, useState } from "react";
import type { Product } from "../../Types";
import { ArrowBigRight } from "lucide-react";
import { Link } from "react-router-dom";
import ProductCard from "./ProductCard";
import { getProducts } from "../../services/productApi";
import { getProductId } from "../../utils/portions";

const PopularProducts = () => {
  const [products, setProducts] = useState<Product[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    getProducts(undefined, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) setProducts(list.slice(0, 10));
      })
      .catch(() => {
        if (!controller.signal.aborted) setProducts([]);
      });
    return () => controller.abort();
  }, []);

  return (
    <section className="pb-16">
      <div className="max-w-7xl mx-auto">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h2 className="text-2xl font-semibold">Trending Products</h2>
            <p className="text-sm text-app-text-light mt-1">
              Check out our most popular products this season!
            </p>
          </div>

          <Link
            to="/products"
            className="text-sm font-semibold text-app-orange hover:text-app-orange-dark flex items-center gap-1 transition-colors"
          >
            View All <ArrowBigRight className="size-4" />
          </Link>
        </div>

        {products.length === 0 ? (
          <p className="text-sm text-app-text-light py-8">
            No products available yet.
          </p>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 xl:gap-8">
            {products.map((product) => (
              <ProductCard key={getProductId(product)} product={product} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
};

export default PopularProducts;
