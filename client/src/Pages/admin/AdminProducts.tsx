import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { PlusIcon, PackagePlusIcon, XIcon } from "lucide-react";
import type { Product } from "../../Types";
import Loading from "../../Components/Loading";
import { ApiError } from "../../api";
import { useAuth } from "../../Context/AuthContext";
import { adjustProductStock, getProducts } from "../../services/productApi";
import {
    calculatePortionSummary,
    formatAvailableStock,
    getProductId,
} from "../../utils/portions";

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

    const [products, setProducts] = useState<Product[]>([]);
    const [loading, setLoading] = useState(true);
    const [attempt, setAttempt] = useState(0);
    const [listError, setListError] = useState("");

    const [activeProduct, setActiveProduct] = useState<Product | null>(null);
    const [stockMode, setStockMode] = useState<"SET" | "DELTA">("SET");
    const [stockAmount, setStockAmount] = useState("");
    const [stockReason, setStockReason] = useState("");
    const [stockError, setStockError] = useState("");
    const [savingStock, setSavingStock] = useState(false);

    useEffect(() => {
        const controller = new AbortController();
        getProducts(undefined, controller.signal)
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

    const handleStockSubmit = async (e: React.SubmitEvent) => {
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
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm whitespace-nowrap">
                        <thead className="bg-app-cream/50 text-zinc-500 uppercase text-xs font-semibold">
                            <tr>
                                <th className="px-6 py-4">Product</th>
                                <th className="px-6 py-4">Portion Price</th>
                                <th className="px-6 py-4">Available Stock</th>
                                <th className="px-6 py-4 text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-app-border">
                            {products.length === 0 ? (
                                <tr>
                                    <td colSpan={4} className="px-6 py-8 text-center text-zinc-500">
                                        No products found.
                                    </td>
                                </tr>
                            ) : (
                                products.map((product) => {
                                    const productId = getProductId(product);
                                    const summary = calculatePortionSummary(product, 1);
                                    const available = product.inventory?.available ?? product.stock ?? 0;

                                    return (
                                        <tr
                                            key={productId}
                                            className="hover:bg-zinc-50/50 transition-colors"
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
                                                            {product.inventoryMode === "BULK"
                                                                ? "Bulk"
                                                                : "Prepacked"}
                                                        </p>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="px-6 py-4 font-medium">
                                                {summary.formattedUnitPrice} / {summary.basePortionLabel}
                                            </td>
                                            <td className="px-6 py-4">
                                                <span
                                                    className={`px-2.5 py-1 rounded-full text-xs font-semibold ${
                                                        available > 0
                                                            ? "bg-green-100 text-green-700"
                                                            : "bg-red-100 text-red-700"
                                                    }`}
                                                >
                                                    {available > 0
                                                        ? `${formatAvailableStock(product)} in stock`
                                                        : "Out of stock"}
                                                </span>
                                            </td>
                                            <td className="px-6 py-4 text-right">
                                                <button
                                                    type="button"
                                                    onClick={() => openStockModal(product)}
                                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-app-green bg-app-cream hover:bg-green-100 rounded-lg transition-colors"
                                                >
                                                    <PackagePlusIcon className="size-3.5" />
                                                    Adjust Stock
                                                </button>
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
