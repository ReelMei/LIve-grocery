import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeftIcon } from "lucide-react";
import { categoriesData } from "../../assets/assets";
import Loading from "../../Components/Loading";
import { ApiError } from "../../api";
import { useAuth } from "../../Context/AuthContext";
import { createProduct, getProduct } from "../../services/productApi";
import type { InventoryMode } from "../../Types";

function errorMessage(error: unknown) {
    if (error instanceof ApiError) {
        const details = Object.values(error.fieldErrors).flat().filter(Boolean).join(" ");
        return details || error.message;
    }
    return "The request failed. Please try again.";
}

export default function AdminProductForm() {
    const { id } = useParams();
    const isEdit = Boolean(id);
    const navigate = useNavigate();
    const { state, expireSession } = useAuth();
    const token = state.status === "authenticated" ? state.session.token : undefined;

    const [loading, setLoading] = useState(isEdit);
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState("");

    const [formData, setFormData] = useState<{
        name: string;
        sku: string;
        description: string;
        priceNaira: string;
        category: string;
        inventoryMode: InventoryMode;
        basePortionSize: string;
        portionUnit: string;
        initialStock: string;
        image: string;
        isOrganic: boolean;
    }>({
        name: "",
        sku: "",
        description: "",
        priceNaira: "",
        category: categoriesData[0]?.slug ?? "grains",
        inventoryMode: "PREPACKED",
        basePortionSize: "1",
        portionUnit: "pack",
        initialStock: "0",
        image: "",
        isOrganic: false,
    });

    useEffect(() => {
        if (!isEdit || !id) return;
        const controller = new AbortController();
        getProduct(id, controller.signal)
            .then((product) => {
                if (controller.signal.aborted) return;
                const priceKobo = product.priceKobo ?? Math.round(product.price * 100);
                setFormData({
                    name: product.name,
                    sku: product.sku ?? "",
                    description: product.description,
                    priceNaira: String(priceKobo / 100),
                    category: product.category,
                    inventoryMode: product.inventoryMode ?? "PREPACKED",
                    basePortionSize: String(product.basePortionSize ?? 1),
                    portionUnit: product.portionUnit ?? product.unit ?? "piece",
                    initialStock: String(product.inventory?.onHand ?? product.stock ?? 0),
                    image: product.image,
                    isOrganic: product.isOrganic,
                });
            })
            .catch((error: unknown) => {
                if (!controller.signal.aborted) {
                    setFormError(errorMessage(error));
                }
            })
            .finally(() => {
                if (!controller.signal.aborted) setLoading(false);
            });
        return () => controller.abort();
    }, [id, isEdit]);

    const handleModeChange = (mode: InventoryMode) => {
        setFormData((current) => ({
            ...current,
            inventoryMode: mode,
            portionUnit:
                mode === "BULK" && current.portionUnit !== "g" && current.portionUnit !== "ml"
                    ? "g"
                    : current.portionUnit,
        }));
    };

    const handleSubmit = async (e: React.SubmitEvent) => {
        e.preventDefault();
        if (isEdit || !token || saving) return;
        setSaving(true);
        setFormError("");

        const priceKobo = Math.round(Number(formData.priceNaira) * 100);
        const basePortionSize = Number.parseInt(formData.basePortionSize, 10);
        const initialStock = Number.parseInt(formData.initialStock || "0", 10);

        try {
            await createProduct(
                {
                    name: formData.name.trim(),
                    sku: formData.sku.trim() || null,
                    description: formData.description.trim(),
                    category: formData.category,
                    inventoryMode: formData.inventoryMode,
                    basePortionSize,
                    portionUnit: formData.portionUnit.trim(),
                    priceKobo,
                    initialStock,
                    image: formData.image.trim(),
                    isOrganic: formData.isOrganic,
                },
                token,
            );
            navigate("/admin/products");
        } catch (error) {
            if (error instanceof ApiError && error.status === 401) expireSession(token);
            setFormError(errorMessage(error));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="bg-white rounded-2xl shadow-sm border border-app-border overflow-hidden">
            <div className="px-6 py-5 border-b border-app-border flex items-center gap-4">
                <Link
                    to="/admin/products"
                    className="p-2 bg-zinc-100 hover:bg-zinc-200 text-zinc-500 rounded-lg transition-colors"
                >
                    <ArrowLeftIcon className="size-5" />
                </Link>
                <h2 className="text-xl font-semibold text-zinc-900">
                    {isEdit ? "Edit Product" : "New Product"}
                </h2>
            </div>
            {loading ? (
                <Loading />
            ) : (
                <form onSubmit={handleSubmit} className="p-6 space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div>
                            <label htmlFor="product-name" className="block text-sm font-medium text-zinc-700 mb-2">
                                Name
                            </label>
                            <input
                                id="product-name"
                                required
                                type="text"
                                value={formData.name}
                                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                className="w-full px-4 py-2.5 rounded-lg border border-zinc-200 focus:border-app-green focus:ring-1 focus:ring-app-green outline-none transition-all"
                            />
                        </div>
                        <div>
                            <label htmlFor="product-sku" className="block text-sm font-medium text-zinc-700 mb-2">
                                SKU (Optional)
                            </label>
                            <input
                                id="product-sku"
                                type="text"
                                value={formData.sku}
                                onChange={(e) => setFormData({ ...formData, sku: e.target.value })}
                                placeholder="e.g., RICE-BULK-500G"
                                className="w-full px-4 py-2.5 rounded-lg border border-zinc-200 focus:border-app-green focus:ring-1 focus:ring-app-green outline-none transition-all"
                            />
                        </div>
                        <div>
                            <label htmlFor="product-category" className="block text-sm font-medium text-zinc-700 mb-2">
                                Category
                            </label>
                            <select
                                id="product-category"
                                required
                                value={formData.category}
                                onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                                className="w-full px-4 py-2.5 rounded-lg border border-zinc-200 focus:border-app-green focus:ring-1 focus:ring-app-green outline-none transition-all bg-white"
                            >
                                <option value="">Select a category</option>
                                {categoriesData.map((c) => (
                                    <option key={c.slug} value={c.slug}>
                                        {c.name}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div>
                            <label htmlFor="product-inventory-mode" className="block text-sm font-medium text-zinc-700 mb-2">
                                Inventory Mode
                            </label>
                            <select
                                id="product-inventory-mode"
                                value={formData.inventoryMode}
                                onChange={(e) => handleModeChange(e.target.value as InventoryMode)}
                                className="w-full px-4 py-2.5 rounded-lg border border-zinc-200 focus:border-app-green focus:ring-1 focus:ring-app-green outline-none transition-all bg-white"
                            >
                                <option value="PREPACKED">Prepacked</option>
                                <option value="BULK">Bulk</option>
                            </select>
                        </div>
                        <div>
                            <label htmlFor="product-portion-size" className="block text-sm font-medium text-zinc-700 mb-2">
                                Base Portion Size
                            </label>
                            <input
                                id="product-portion-size"
                                required
                                type="number"
                                step="1"
                                min="1"
                                value={formData.basePortionSize}
                                onChange={(e) =>
                                    setFormData({ ...formData, basePortionSize: e.target.value })
                                }
                                className="w-full px-4 py-2.5 rounded-lg border border-zinc-200 focus:border-app-green focus:ring-1 focus:ring-app-green outline-none transition-all"
                            />
                        </div>
                        <div>
                            <label htmlFor="product-portion-unit" className="block text-sm font-medium text-zinc-700 mb-2">
                                Portion Unit
                            </label>
                            {formData.inventoryMode === "BULK" ? (
                                <select
                                    id="product-portion-unit"
                                    value={formData.portionUnit}
                                    onChange={(e) =>
                                        setFormData({ ...formData, portionUnit: e.target.value })
                                    }
                                    className="w-full px-4 py-2.5 rounded-lg border border-zinc-200 focus:border-app-green focus:ring-1 focus:ring-app-green outline-none transition-all bg-white"
                                >
                                    <option value="g">g</option>
                                    <option value="ml">ml</option>
                                </select>
                            ) : (
                                <input
                                    id="product-portion-unit"
                                    required
                                    type="text"
                                    placeholder="e.g., g, ml, pack, piece"
                                    value={formData.portionUnit}
                                    onChange={(e) =>
                                        setFormData({ ...formData, portionUnit: e.target.value })
                                    }
                                    className="w-full px-4 py-2.5 rounded-lg border border-zinc-200 focus:border-app-green focus:ring-1 focus:ring-app-green outline-none transition-all"
                                />
                            )}
                        </div>
                        <div>
                            <label htmlFor="product-price" className="block text-sm font-medium text-zinc-700 mb-2">
                                Price per Portion (₦)
                            </label>
                            <input
                                id="product-price"
                                required
                                type="number"
                                step="0.01"
                                min="0.01"
                                value={formData.priceNaira}
                                onChange={(e) =>
                                    setFormData({ ...formData, priceNaira: e.target.value })
                                }
                                className="w-full px-4 py-2.5 rounded-lg border border-zinc-200 focus:border-app-green focus:ring-1 focus:ring-app-green outline-none transition-all"
                            />
                        </div>
                        <div>
                            <label htmlFor="product-initial-stock" className="block text-sm font-medium text-zinc-700 mb-2">
                                Initial Stock ({formData.inventoryMode === "BULK" ? formData.portionUnit : "packs"})
                            </label>
                            <input
                                id="product-initial-stock"
                                required
                                type="number"
                                step="1"
                                min="0"
                                value={formData.initialStock}
                                onChange={(e) =>
                                    setFormData({ ...formData, initialStock: e.target.value })
                                }
                                className="w-full px-4 py-2.5 rounded-lg border border-zinc-200 focus:border-app-green focus:ring-1 focus:ring-app-green outline-none transition-all"
                            />
                        </div>
                        <div className="md:col-span-2">
                            <label htmlFor="product-image-url" className="block text-sm font-medium text-zinc-700 mb-2">
                                Image URL (Optional)
                            </label>
                            <input
                                id="product-image-url"
                                type="text"
                                placeholder="https://..."
                                value={formData.image}
                                onChange={(e) => setFormData({ ...formData, image: e.target.value })}
                                className="w-full px-4 py-2.5 rounded-lg border border-zinc-200 focus:border-app-green focus:ring-1 focus:ring-app-green outline-none transition-all"
                            />
                        </div>
                        <div className="md:col-span-2">
                            <label htmlFor="product-description" className="block text-sm font-medium text-zinc-700 mb-2">
                                Description
                            </label>
                            <textarea
                                id="product-description"
                                rows={3}
                                value={formData.description}
                                onChange={(e) =>
                                    setFormData({ ...formData, description: e.target.value })
                                }
                                className="w-full px-4 py-2.5 rounded-lg border border-zinc-200 focus:border-app-green focus:ring-1 focus:ring-app-green outline-none transition-all resize-none"
                            />
                        </div>
                        <div className="flex items-center gap-3">
                            <input
                                type="checkbox"
                                id="product-organic"
                                checked={formData.isOrganic}
                                onChange={(e) =>
                                    setFormData({ ...formData, isOrganic: e.target.checked })
                                }
                                className="size-5 text-app-green rounded border-zinc-300 focus:ring-app-green cursor-pointer"
                            />
                            <label
                                htmlFor="product-organic"
                                className="text-sm font-medium text-zinc-700 cursor-pointer"
                            >
                                Organic
                            </label>
                        </div>
                    </div>

                    {isEdit && (
                        <p className="text-sm text-zinc-700 bg-app-cream/60 border border-app-border rounded-lg px-4 py-3">
                            Editing existing products is coming in Story 2.2. To update stock, use Adjust Stock on the Products page.
                        </p>
                    )}

                    {formError && (
                        <p role="alert" className="text-sm text-app-error">
                            {formError}
                        </p>
                    )}

                    <div className="pt-6 border-t border-app-border flex justify-end">
                        <button
                            disabled={saving || isEdit}
                            type="submit"
                            className="px-6 py-2.5 bg-app-orange text-white font-medium rounded-lg hover:bg-orange-600 transition-colors disabled:opacity-50"
                        >
                            {saving ? "Saving..." : "Save Product"}
                        </button>
                    </div>
                </form>
            )}
        </div>
    );
}
