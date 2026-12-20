import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { PlusIcon, PackagePlusIcon, PencilIcon, XIcon } from "lucide-react";
import type { Product } from "../../Types";
import Loading from "../../Components/Loading";
import { ApiError } from "../../api";
import { useAuth } from "../../Context/AuthContext";
import { adjustProductStock, getProducts, updateProduct } from "../../services/productApi";
import {
  calculatePortionSummary,
  formatAvailableStock,
  getActiveStockWarningLevel,
  getAvailablePortions,
  getProductId,
} from "../../utils/portions";

type StockFilter = "all" | "warnings" | "out" | "low";

function parseStockFilter(value: string | null): StockFilter {
  if (value === "warnings" || value === "out" || value === "low") {
    return value;
  }
  return "all";
}

function errorMessage(error: unknown) {
  if (error instanceof ApiError) {
    const details = Object.values(error.fieldErrors).flat().filter(Boolean).join(" ");
    return details || error.message;
  }
  return "The request failed. Please try again.";
}

export default function AdminProducts() {
  const { state, expireSession } = useAuth();
  const token = state.status === "authenticated" ? state.session.token : undefined;
  const [searchParams, setSearchParams] = useSearchParams();
  const stockFilter = parseStockFilter(searchParams.get("stock"));

  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [listError, setListError] = useState("");
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [activeProduct, setActiveProduct] = useState<Product | null>(null);
  const [stockMode, setStockMode] = useState<"SET" | "DELTA">("SET");
  const [stockAmount, setStockAmount] = useState("");
  const [stockReason, setStockReason] = useState("");
  const [stockError, setStockError] = useState("");
  const [savingStock, setSavingStock] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    getProducts({ includeInactive: true }, controller.signal, token)
      .then((list) => {
        if (!controller.signal.aborted) setProducts(list);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 401 && token) {
          expireSession(token);
        }
        setListError(errorMessage(error));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [attempt, expireSession, token]);

  const openStockModal = (product: Product) => {
    setActiveProduct(product);
    setStockMode("SET");
    setStockAmount(String(product.inventory?.onHand ?? product.stock ?? 0));
    setStockReason("");
    setStockError("");
  };

  const closeStockModal = () => {
    setActiveProduct(null);
    setStockError("");
  };

  const handleToggleActive = async (product: Product) => {
    if (!token || togglingId) return;
    const productId = getProductId(product);
    setTogglingId(productId);
    try {
      const updated = await updateProduct(
        productId,
        { isActive: !(product.isActive ?? true) },
        token,
      );
      setProducts((current) =>
        current.map((entry) => (getProductId(entry) === productId ? updated : entry)),
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) expireSession(token);
      setListError(errorMessage(error));
    } finally {
      setTogglingId(null);
    }
  };

  const handleStockSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!activeProduct || !token || savingStock) return;
    setSavingStock(true);
    setStockError("");

    const amount = Number.parseInt(stockAmount, 10);
    const productId = getProductId(activeProduct);
    const payload =
      stockMode === "SET"
        ? { mode: "SET" as const, quantity: amount, reason: stockReason.trim() }
        : { mode: "DELTA" as const, delta: amount, reason: stockReason.trim() };

    try {
      const { product: updated } = await adjustProductStock(productId, payload, token);
      setProducts((current) =>
        current.map((entry) => (getProductId(entry) === productId ? updated : entry)),
      );
      closeStockModal();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) expireSession(token);
      setStockError(errorMessage(error));
    } finally {
      setSavingStock(false);
    }
  };

  const handleStockFilterChange = (next: StockFilter) => {
    const nextParams = new URLSearchParams(searchParams);
    if (next === "all") {
      nextParams.delete("stock");
    } else {
      nextParams.set("stock", next);
    }
    setSearchParams(nextParams, { replace: true });
  };

  if (loading) return <Loading />;

  if (listError) {
    return (
      <div className="space-y-2">
        <p role="alert" className="text-app-error">
          {listError}
        </p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            setListError("");
            setAttempt((value) => value + 1);
          }}
          className="font-semibold text-app-green underline"
        >
          Try again
        </button>
      </div>
    );
  }

  let outOfStockCount = 0;
  let lowStockCount = 0;
  for (const product of products) {
    const level = getActiveStockWarningLevel(product);
    if (level === "OUT_OF_STOCK") outOfStockCount += 1;
    else if (level === "LOW_STOCK") lowStockCount += 1;
  }
  const warningCount = outOfStockCount + lowStockCount;

  const filteredProducts = products
    .filter((product) => {
      if (stockFilter === "all") return true;
      const level = getActiveStockWarningLevel(product);
      if (stockFilter === "warnings") return level !== null;
      if (stockFilter === "out") return level === "OUT_OF_STOCK";
      return level === "LOW_STOCK";
    })
    .sort((a, b) => {
      if (stockFilter === "all") return 0;
      const portionsDiff = getAvailablePortions(a) - getAvailablePortions(b);
      if (portionsDiff !== 0) return portionsDiff;
      return a.name.localeCompare(b.name);
    });

  const stockFilterOptions: { key: StockFilter; label: string; count: number }[] = [
    { key: "all", label: "All Products", count: products.length },
    { key: "warnings", label: "Stock Warnings", count: warningCount },
    { key: "out", label: "Out of Stock", count: outOfStockCount },
    { key: "low", label: "Low Stock", count: lowStockCount },
  ];

  return (
    <>
      <div className="bg-white rounded-2xl shadow-sm border border-app-border overflow-hidden">
        <div className="px-6 py-5 border-b border-app-border flex items-center justify-between gap-4 flex-wrap">
          <h2 className="text-xl font-semibold text-zinc-900">Products</h2>
          <Link
            to="/admin/products/new"
            className="flex items-center gap-2 px-4 py-2 bg-app-green text-white rounded-xl hover:bg-green-950 transition-colors font-medium text-sm"
          >
            <PlusIcon className="size-4" /> Add Product
          </Link>
        </div>
        <div
          className="px-6 py-3 border-b border-app-border bg-app-cream/30 flex items-center gap-2 flex-wrap"
          role="group"
          aria-label="Filter products by stock warning"
        >
          {stockFilterOptions.map((option) => {
            const activeOption = stockFilter === option.key;
            return (
              <button
                key={option.key}
                type="button"
                aria-pressed={activeOption}
                onClick={() => handleStockFilterChange(option.key)}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors ${
                  activeOption
                    ? "bg-app-green text-white"
                    : "bg-white text-zinc-700 border border-app-border hover:bg-zinc-50"
                }`}
              >
                {option.label} ({option.count})
              </button>
            );
          })}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="bg-app-cream/50 text-zinc-500 uppercase text-xs font-semibold">
              <tr>
                <th className="px-6 py-4">Product</th>
                <th className="px-6 py-4">Portion Price</th>
                <th className="px-6 py-4">Available Stock</th>
                <th className="px-6 py-4">Status</th>
                <th className="px-6 py-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {filteredProducts.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-8 text-center text-zinc-500">
                    {stockFilter === "all"
                      ? "No products found."
                      : "No active products match this stock filter."}
                  </td>
                </tr>
              ) : (
                filteredProducts.map((product) => {
                  const productId = getProductId(product);
                  const summary = calculatePortionSummary(product, 1);
                  const active = product.isActive ?? true;
                  const availablePortions = getAvailablePortions(product);
                  const warningLevel = getActiveStockWarningLevel(product);

                  const rowClass =
                    warningLevel === "OUT_OF_STOCK"
                      ? "bg-red-50/40 hover:bg-red-50/70 transition-colors"
                      : warningLevel === "LOW_STOCK"
                        ? "bg-amber-50/40 hover:bg-amber-50/70 transition-colors"
                        : "hover:bg-zinc-50/50 transition-colors";

                  return (
                    <tr
                      key={productId}
                      data-warning-level={warningLevel ?? "NONE"}
                      className={rowClass}
                    >
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          {product.image ? (
                            <img
                              src={product.image}
                              alt={product.name}
                              className="size-12 rounded-lg object-cover"
                            />
                          ) : (
                            <div className="size-12 rounded-lg bg-app-cream flex items-center justify-center text-app-green font-semibold">
                              {product.name.charAt(0).toUpperCase()}
                            </div>
                          )}
                          <div>
                            <Link
                              to={`/products/${productId}`}
                              className="font-semibold text-zinc-900 hover:text-app-green"
                            >
                              {product.name}
                            </Link>
                            <p className="text-xs text-zinc-500">
                              {product.category || "Uncategorized"} ·{" "}
                              {product.inventoryMode === "BULK" ? "Bulk" : "Prepacked"}
                              {product.isFlashDeal ? " · Flash Deal" : ""}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 font-medium">
                        {summary.formattedUnitPrice} / {summary.basePortionLabel}
                      </td>
                      <td className="px-6 py-4">
                        {!active ? (
                          <div>
                            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-zinc-100 text-zinc-600">
                              {formatAvailableStock(product)}
                            </span>
                            <p className="text-[11px] text-zinc-400 mt-1">
                              Excluded from warnings
                            </p>
                          </div>
                        ) : warningLevel === "OUT_OF_STOCK" ? (
                          <div>
                            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-red-100 text-red-700">
                              Out of stock
                            </span>
                            <p className="text-[11px] text-red-600 mt-1">
                              0 portions available
                            </p>
                          </div>
                        ) : warningLevel === "LOW_STOCK" ? (
                          <div>
                            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800">
                              Low stock
                            </span>
                            <p className="text-[11px] text-amber-700 mt-1">
                              {availablePortions}{" "}
                              {availablePortions === 1 ? "portion" : "portions"} (
                              {formatAvailableStock(product)})
                            </p>
                          </div>
                        ) : (
                          <div>
                            <span className="px-2.5 py-1 rounded-full text-xs font-semibold bg-green-100 text-green-700">
                              {formatAvailableStock(product)} in stock
                            </span>
                            <p className="text-[11px] text-zinc-500 mt-1">
                              {availablePortions} portions available
                            </p>
                          </div>
                        )}
                      </td>
                      <td className="px-6 py-4">
                        <span
                          className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                            active
                              ? "bg-green-100 text-green-700"
                              : "bg-zinc-200 text-zinc-700"
                          }`}
                        >
                          {active ? "Active" : "Inactive"}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <div className="inline-flex items-center gap-2">
                          <Link
                            to={`/admin/products/${productId}/edit`}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-zinc-700 bg-zinc-100 hover:bg-zinc-200 rounded-lg transition-colors"
                          >
                            <PencilIcon className="size-3.5" />
                            Edit
                          </Link>
                          <button
                            type="button"
                            onClick={() => openStockModal(product)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-app-green bg-app-cream hover:bg-green-100 rounded-lg transition-colors"
                          >
                            <PackagePlusIcon className="size-3.5" />
                            Adjust Stock
                          </button>
                          <button
                            type="button"
                            disabled={togglingId === productId}
                            onClick={() => handleToggleActive(product)}
                            className="px-3 py-1.5 text-xs font-semibold text-zinc-700 bg-zinc-100 hover:bg-zinc-200 rounded-lg transition-colors disabled:opacity-50"
                          >
                            {active ? "Deactivate" : "Activate"}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {activeProduct && (
        <>
          <div className="fixed inset-0 bg-app-cream/80 backdrop-blur z-50" />
          <div className="fixed inset-0 z-50 flex-center p-4">
            <form
              onSubmit={handleStockSubmit}
              role="dialog"
              aria-modal="true"
              aria-labelledby="stock-modal-title"
              className="bg-white rounded-2xl p-6 w-full max-w-md shadow-xl space-y-4"
            >
              <div className="flex items-center justify-between">
                <h3
                  id="stock-modal-title"
                  className="text-lg font-semibold text-app-green"
                >
                  Adjust Stock — {activeProduct.name}
                </h3>
                <button
                  type="button"
                  aria-label="Close"
                  disabled={savingStock}
                  onClick={closeStockModal}
                  className="p-2 hover:bg-app-cream rounded-lg"
                >
                  <XIcon className="size-5" />
                </button>
              </div>

              <p className="text-xs text-zinc-600">
                Current available: {formatAvailableStock(activeProduct)}
              </p>

              <div>
                <label
                  htmlFor="stock-mode"
                  className="block text-sm font-medium text-app-green mb-1.5"
                >
                  Adjustment Mode
                </label>
                <select
                  id="stock-mode"
                  value={stockMode}
                  onChange={(e) =>
                    setStockMode(e.target.value as "SET" | "DELTA")
                  }
                  className="w-full px-4 py-2.5 text-sm rounded-xl border border-app-border focus:border-app-green outline-none bg-white"
                >
                  <option value="SET">Set exact stock (SET)</option>
                  <option value="DELTA">Add / subtract stock (DELTA)</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="stock-amount"
                  className="block text-sm font-medium text-app-green mb-1.5"
                >
                  {stockMode === "SET" ? "Quantity" : "Delta"} (
                  {activeProduct.inventoryMode === "BULK"
                    ? activeProduct.portionUnit ?? "g"
                    : "packs"}
                  )
                </label>
                <input
                  id="stock-amount"
                  type="number"
                  step="1"
                  required
                  value={stockAmount}
                  onChange={(e) => setStockAmount(e.target.value)}
                  className="w-full px-4 py-2.5 text-sm rounded-xl border border-app-border focus:border-app-green outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="stock-reason"
                  className="block text-sm font-medium text-app-green mb-1.5"
                >
                  Reason
                </label>
                <input
                  id="stock-reason"
                  type="text"
                  required
                  maxLength={300}
                  placeholder="e.g., Morning restock"
                  value={stockReason}
                  onChange={(e) => setStockReason(e.target.value)}
                  className="w-full px-4 py-2.5 text-sm rounded-xl border border-app-border focus:border-app-green outline-none"
                />
              </div>

              {stockError && (
                <p role="alert" className="text-sm text-app-error">
                  {stockError}
                </p>
              )}

              <button
                type="submit"
                disabled={savingStock}
                className="w-full py-3 bg-app-green text-white font-semibold rounded-xl hover:bg-app-green-light transition-colors disabled:opacity-60"
              >
                {savingStock ? "Saving..." : "Save Stock"}
              </button>
            </form>
          </div>
        </>
      )}
    </>
  );
}
