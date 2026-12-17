import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { Category } from "../../Types";
import { getCategories } from "../../services/categoryApi";

const HomeCategories = () => {
  const [categories, setCategories] = useState<Category[]>([]);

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

  if (categories.length === 0) {
    return null;
  }

  return (
    <section className="py-16">
      <div className="max-w-7xl mx-auto">
        <div>
          <h2 className="text-2xl font-semibold">Browse Our Catalogue</h2>
          <p className="text-app-text-light text-sm mt-1">
            Shop from a wide range of your favorite products
          </p>
        </div>
        <div className="flex items-center mt-8 overflow-x-scroll no-scrollbar">
          {categories.map((cat) => (
            <Link
              key={cat.id ?? cat.slug}
              to={`/products?category=${encodeURIComponent(cat.slug)}`}
              onClick={() => window.scrollTo(0, 0)}
              className="group flex flex-col items-center gap-3 p-4 shrink-0"
            >
              <div className="size-16 sm:size-26 sm:p-2 rounded-2xl overflow-hidden bg-orange-100/75 group-hover:ring-2 ring-orange-400/75 transition-all flex items-center justify-center">
                {cat.image ? (
                  <img
                    src={cat.image}
                    alt={cat.name}
                    className="w-full h-full object-contain rounded-full transition-all"
                  />
                ) : (
                  <span className="text-lg font-semibold text-app-orange-dark">
                    {cat.name.charAt(0).toUpperCase()}
                  </span>
                )}
              </div>

              <span className="text-xs font-medium text-zinc-600 text-center leading-tight">
                {cat.name}
              </span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
};

export default HomeCategories;
