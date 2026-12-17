import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Search } from "lucide-react";
import type { Product } from "../Types";
import { getProducts } from "../services/productApi";
import Loading from "../Components/Loading";
import ProductCard from "../Components/Home/ProductCard";
import { getProductId } from "../utils/portions";

const SearchResults = () => {
  const [searchParams] = useSearchParams();
  const query = (searchParams.get("q") || "").trim();
  const [state, setState] = useState<{
    query: string;
    products: Product[];
  } | null>(null);

  useEffect(() => {
    if (!query) return;

    const controller = new AbortController();
    getProducts({ search: query }, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) {
          setState({ query, products: list });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState({ query, products: [] });
        }
      });

    return () => controller.abort();
  }, [query]);

  const loading = Boolean(query && state?.query !== query);
  const products = query && state?.query === query ? state.products : [];

  return (
    <div className="min-h-screen bg-app-cream">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-6">
          <h1 className="text-2xl font-semibold text-app-green">
            {query ? `Search results for "${query}"` : "Search Products"}
          </h1>
          {query && !loading && (
            <p className="text-sm text-app-text-light mt-1">
              {products.length} {products.length === 1 ? "product" : "products"} found
            </p>
          )}
        </div>

        {!query ? (
          <div className="text-center py-16">
            <Search className="size-8 mx-auto mb-3 text-app-border" />
            <p className="text-sm text-app-text-light mb-4">
              Enter a product name in the search bar to find groceries.
            </p>
            <Link
              to="/products"
              className="px-5 py-2.5 text-sm font-medium bg-app-green text-white rounded-xl"
            >
              Browse All Products
            </Link>
          </div>
        ) : loading ? (
          <Loading />
        ) : products.length === 0 ? (
          <div className="text-center py-16">
            <p className="text-lg font-semibold text-app-green mb-2">No products found</p>
            <p className="text-sm text-app-text-light mb-5">
              We could not find any products matching "{query}".
            </p>
            <Link
              to="/products"
              className="px-5 py-2.5 text-sm font-medium bg-app-green text-white rounded-xl"
            >
              Browse All Products
            </Link>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 xl:gap-8">
            {products.map((product) => (
              <ProductCard key={getProductId(product)} product={product} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

export default SearchResults;
