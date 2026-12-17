import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Category, Product } from "../Types";
import { ChevronDown, Home, SlidersHorizontal } from "lucide-react";
import ProductCard from "../Components/Home/ProductCard";
import Loading from "../Components/Loading";
import FilterPanel from "../Components/FilterPanel";
import { getCategories } from "../services/categoryApi";
import { getProducts } from "../services/productApi";
import { getProductId } from "../utils/portions";

const Products = () => {
  const [searchParams, setSearchParams] = useSearchParams();
  const [categories, setCategories] = useState<Category[]>([]);
  const [loadedState, setLoadedState] = useState<{
    key: string;
    products: Product[];
  } | null>(null);
  const [mobileFiltersOpen, setMobileFilterOpen] = useState(false);

  const category = searchParams.get("category") || "";
  const organic = searchParams.get("organic") || "";
  const sort = searchParams.get("sort") || "";
  const minPrice = searchParams.get("minPrice") || "";
  const maxPrice = searchParams.get("maxPrice") || "";
  const filterKey = JSON.stringify({ category, organic, sort, minPrice, maxPrice });
  const loading = loadedState?.key !== filterKey;
  const products = loadedState?.key === filterKey ? loadedState.products : [];

  useEffect(() => {
    const controller = new AbortController();
    getCategories({ signal: controller.signal })
      .then((list) => {
        if (!controller.signal.aborted) setCategories(list);
      })
      .catch(() => {
        if (!controller.signal.aborted) setCategories([]);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const apiSort =
      sort === "price_asc" || sort === "low-price"
        ? "low-price"
        : sort === "price_desc" || sort === "high-price"
          ? "high-price"
          : undefined;

    getProducts(
      {
        category: category || undefined,
        sort: apiSort,
        minPrice: minPrice ? Number(minPrice) : undefined,
        maxPrice: maxPrice ? Number(maxPrice) : undefined,
      },
      controller.signal,
    )
      .then((list) => {
        if (!active || controller.signal.aborted) return;
        let filtered = organic === "true" ? list.filter((p) => p.isOrganic) : list;
        if (sort === "name") {
          filtered = [...filtered].sort((a, b) => a.name.localeCompare(b.name));
        } else if (sort === "rating") {
          filtered = [...filtered].sort((a, b) => b.rating - a.rating);
        }
        setLoadedState({ key: filterKey, products: filtered });
      })
      .catch(() => {
        if (!active || controller.signal.aborted) return;
        setLoadedState({ key: filterKey, products: [] });
      });

    return () => {
      active = false;
      controller.abort();
    };
  }, [category, organic, sort, maxPrice, minPrice, filterKey]);

  const updateFilter = (key: string, value: string) => {
    const newParams = new URLSearchParams(searchParams);
    if (value) {
      newParams.set(key, value);
    } else {
      newParams.delete(key);
    }
    if (key !== "page") {
      newParams.delete("page");
    }
    setSearchParams(newParams);
  };

  const clearFilters = () => {
    setSearchParams({});
  };

  const activeCategory = categories.find((c) => c.slug === category || c.id === category);
  const hasFilters = category || organic || minPrice || maxPrice;

  return (
    <div className="min-h-screen bg-app-cream">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {/* Breadcrumbs */}
        <nav className="flex items-center gap-2 text-sm text-app-text-light mb-6">
          <Link to="/" className="hover:text-app-green transition-colors">
            <Home className="size-4" />
          </Link>
          <span>/</span>
          <span className="text-app-green font-medium">
            {activeCategory
              ? activeCategory.name
              : category
                ? category.replace(/-/g, " ")
                : "All Products"}
          </span>
        </nav>

        <div className="flex gap-8 xl:gap-10">
          {/* Desktop Sidebar */}
          <aside className="hidden lg:block w-64 shrink-0">
            <div className="bg-white rounded-2xl p-4 sticky top-24">
              <FilterPanel
                categories={categories}
                category={category}
                organic={organic}
                minPrice={minPrice}
                maxPrice={maxPrice}
                updateFilter={updateFilter}
                clearFilters={clearFilters}
                hasFilters={hasFilters}
              />
            </div>
          </aside>

          {/* Main Content */}
          <main className="flex-1">
            {/* Header */}
            <div className="flex items-center justify-between mb-6">
              <div>
                <h1 className="text-2xl font-semibold text-app-green capitalize">
                  {activeCategory
                    ? activeCategory.name
                    : category
                      ? category.replace(/-/g, " ")
                      : "All Products"}
                </h1>
                <p className="text-sm text-app-text-light mt-0.5">
                  {products.length} products found
                </p>
              </div>

              <div className="flex flex-col lg:items-center gap-3">
                {/* Toggle for Mobile Filter */}
                <button
                  type="button"
                  onClick={() => setMobileFilterOpen(true)}
                  className="lg:hidden flex items-center gap-2 px-3 py-2 text-sm bg-white rounded-xl border border-app-border hover:bg-app-cream transition-colors"
                >
                  <SlidersHorizontal className="size-4" /> Filters
                </button>

                {/* Sort */}
                <div className="relative">
                  <select
                    value={sort}
                    onChange={(e) => updateFilter("sort", e.target.value)}
                    className="appearance-none pl-3 pr-8 py-2 text-sm bg-white rounded-xl border border-app-border focus:border-app-green outline-none cursor-pointer"
                  >
                    <option value="">Newest</option>
                    <option value="low-price">Price: Low - High</option>
                    <option value="high-price">Price: High - Low</option>
                    <option value="rating">Top Rated</option>
                    <option value="name">A-Z</option>
                  </select>

                  <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-app-text-light pointer-events-none" />
                </div>
              </div>
            </div>

            {/* Product Grid */}
            {loading ? (
              <Loading />
            ) : products.length === 0 ? (
              <div className="text-center py-16">
                <p className="text-lg font-semibold text-app-green mb-2">No Products Found</p>
                <p className="text-sm text-app-text-light mb-4">
                  Try adjusting your filters or browse all products.
                </p>
                <button
                  type="button"
                  onClick={clearFilters}
                  className="px-5 py-2 text-sm font-medium bg-app-green text-white rounded-xl hover:bg-app-green-light transition-colors"
                >
                  Clear Filters
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 xl:gap-8">
                {products.map((product) => (
                  <ProductCard key={getProductId(product)} product={product} />
                ))}
              </div>
            )}
          </main>
        </div>
      </div>

      {/* Mobile Filter Modal */}
      {mobileFiltersOpen && (
        <div
          className="fixed inset-0 bg-black/40 z-50"
          onClick={() => setMobileFilterOpen(false)}
        >
          <div
            className="fixed bottom-0 left-0 right-0 bg-white z-50 rounded-t-2xl max-h-[80vh] overflow-y-auto animate-slide-in-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between p-4 border-b border-app-border">
              <h3 className="text-lg font-semibold text-app-green">Filters</h3>
              <button
                type="button"
                onClick={() => setMobileFilterOpen(false)}
                className="p-2 hover:bg-app-cream rounded-lg"
              >
                Close
              </button>
            </div>

            <div className="p-4">
              <FilterPanel
                categories={categories}
                category={category}
                organic={organic}
                minPrice={minPrice}
                maxPrice={maxPrice}
                updateFilter={updateFilter}
                clearFilters={clearFilters}
                hasFilters={hasFilters}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default Products;
