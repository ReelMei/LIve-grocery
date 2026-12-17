import { useEffect, useState } from "react";
import { PencilIcon, PlusIcon, UploadIcon, XIcon } from "lucide-react";
import type { Category } from "../../Types";
import Loading from "../../Components/Loading";
import { ApiError } from "../../api";
import { useAuth } from "../../Context/AuthContext";
import {
  createCategory,
  getCategories,
  updateCategory,
} from "../../services/categoryApi";
import { uploadProductImage } from "../../services/productApi";

function errorMessage(error: unknown) {
  if (error instanceof ApiError) {
    const details = Object.values(error.fieldErrors).flat().filter(Boolean).join(" ");
    return details || error.message;
  }
  return "The request failed. Please try again.";
}

export default function AdminCategories() {
  const { state, expireSession } = useAuth();
  const token = state.status === "authenticated" ? state.session.token : undefined;

  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [listError, setListError] = useState("");
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [description, setDescription] = useState("");
  const [image, setImage] = useState("");
  const [sortOrder, setSortOrder] = useState("0");
  const [isActive, setIsActive] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    getCategories({ includeInactive: true, token, signal: controller.signal })
      .then((list) => {
        if (!controller.signal.aborted) setCategories(list);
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

  const openCreateModal = () => {
    setEditingCategory(null);
    setName("");
    setSlug("");
    setDescription("");
    setImage("");
    setSortOrder("0");
    setIsActive(true);
    setFormError("");
    setModalOpen(true);
  };

  const openEditModal = (category: Category) => {
    setEditingCategory(category);
    setName(category.name);
    setSlug(category.slug);
    setDescription(category.description ?? "");
    setImage(category.image ?? "");
    setSortOrder(String(category.sortOrder ?? 0));
    setIsActive(category.isActive ?? true);
    setFormError("");
    setModalOpen(true);
  };

  const closeModal = () => {
    setModalOpen(false);
    setEditingCategory(null);
    setFormError("");
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !token) return;
    setUploading(true);
    setFormError("");
    try {
      const url = await uploadProductImage(file, token);
      setImage(url);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) expireSession(token);
      setFormError(errorMessage(error));
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!token || saving) return;
    setSaving(true);
    setFormError("");

    const parsedSort = Number.parseInt(sortOrder || "0", 10);
    const payload = {
      name: name.trim(),
      ...(slug.trim() ? { slug: slug.trim().toLowerCase() } : {}),
      description: description.trim(),
      image: image.trim(),
      sortOrder: Number.isNaN(parsedSort) ? 0 : parsedSort,
      isActive,
    };

    try {
      if (editingCategory?.id) {
        const updated = await updateCategory(editingCategory.id, payload, token);
        setCategories((current) =>
          current.map((entry) => (entry.id === updated.id ? updated : entry)),
        );
      } else {
        const created = await createCategory(payload, token);
        setCategories((current) => [...current, created]);
      }
      closeModal();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) expireSession(token);
      setFormError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (category: Category) => {
    if (!token || !category.id || togglingId) return;
    setTogglingId(category.id);
    try {
      const updated = await updateCategory(
        category.id,
        { isActive: !(category.isActive ?? true) },
        token,
      );
      setCategories((current) =>
        current.map((entry) => (entry.id === updated.id ? updated : entry)),
      );
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) expireSession(token);
      setListError(errorMessage(error));
    } finally {
      setTogglingId(null);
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
          <h2 className="text-xl font-semibold text-zinc-900">Categories</h2>
          <button
            type="button"
            onClick={openCreateModal}
            className="flex items-center gap-2 px-4 py-2 bg-app-green text-white rounded-xl hover:bg-green-950 transition-colors font-medium text-sm"
          >
            <PlusIcon className="size-4" /> Add Category
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm whitespace-nowrap">
            <thead className="bg-app-cream/50 text-zinc-500 uppercase text-xs font-semibold">
              <tr>
                <th className="px-6 py-4">Category</th>
                <th className="px-6 py-4">Slug</th>
                <th className="px-6 py-4">Order</th>
                <th className="px-6 py-4">Status</th>
                <th className="px-6 py-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-app-border">
              {categories.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-6 py-8 text-center text-zinc-500">
                    No categories yet. Add one to organize your catalog.
                  </td>
                </tr>
              ) : (
                categories.map((category) => {
                  const active = category.isActive ?? true;
                  return (
                    <tr
                      key={category.id ?? category.slug}
                      className="hover:bg-zinc-50/50 transition-colors"
                    >
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-3">
                          {category.image ? (
                            <img
                              src={category.image}
                              alt={category.name}
                              className="size-10 rounded-lg object-cover"
                            />
                          ) : (
                            <div className="size-10 rounded-lg bg-app-cream flex items-center justify-center text-app-green font-semibold">
                              {category.name.charAt(0).toUpperCase()}
                            </div>
                          )}
                          <div>
                            <p className="font-semibold text-zinc-900">{category.name}</p>
                            {category.description && (
                              <p className="text-xs text-zinc-500 max-w-xs truncate">
                                {category.description}
                              </p>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-6 py-4 font-mono text-xs text-zinc-600">
                        {category.slug}
                      </td>
                      <td className="px-6 py-4 text-zinc-600">{category.sortOrder ?? 0}</td>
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
                          <button
                            type="button"
                            onClick={() => openEditModal(category)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-app-green bg-app-cream hover:bg-green-100 rounded-lg transition-colors"
                          >
                            <PencilIcon className="size-3.5" /> Edit
                          </button>
                          <button
                            type="button"
                            disabled={togglingId === category.id}
                            onClick={() => handleToggleActive(category)}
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

      {modalOpen && (
        <>
          <div className="fixed inset-0 bg-app-cream/80 backdrop-blur z-50" />
          <div className="fixed inset-0 z-50 flex-center p-4">
            <form
              onSubmit={handleSubmit}
              role="dialog"
              aria-modal="true"
              aria-labelledby="category-modal-title"
              className="bg-white rounded-2xl p-6 w-full max-w-md shadow-xl space-y-4 max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between">
                <h3
                  id="category-modal-title"
                  className="text-lg font-semibold text-app-green"
                >
                  {editingCategory ? "Edit Category" : "Add Category"}
                </h3>
                <button
                  type="button"
                  aria-label="Close"
                  disabled={saving}
                  onClick={closeModal}
                  className="p-2 hover:bg-app-cream rounded-lg"
                >
                  <XIcon className="size-5" />
                </button>
              </div>

              <div>
                <label
                  htmlFor="category-name"
                  className="block text-sm font-medium text-app-green mb-1.5"
                >
                  Category Name
                </label>
                <input
                  id="category-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full px-4 py-2.5 text-sm rounded-xl border border-app-border focus:border-app-green outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="category-slug"
                  className="block text-sm font-medium text-app-green mb-1.5"
                >
                  Slug (Optional)
                </label>
                <input
                  id="category-slug"
                  type="text"
                  placeholder="e.g., fresh-produce"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  className="w-full px-4 py-2.5 text-sm rounded-xl border border-app-border focus:border-app-green outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="category-description"
                  className="block text-sm font-medium text-app-green mb-1.5"
                >
                  Description
                </label>
                <textarea
                  id="category-description"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full px-4 py-2.5 text-sm rounded-xl border border-app-border focus:border-app-green outline-none resize-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="category-sort-order"
                    className="block text-sm font-medium text-app-green mb-1.5"
                  >
                    Sort Order
                  </label>
                  <input
                    id="category-sort-order"
                    type="number"
                    step="1"
                    value={sortOrder}
                    onChange={(e) => setSortOrder(e.target.value)}
                    className="w-full px-4 py-2.5 text-sm rounded-xl border border-app-border focus:border-app-green outline-none"
                  />
                </div>
                <div className="flex items-end pb-2.5">
                  <label className="flex items-center gap-2 text-sm font-medium text-app-green cursor-pointer">
                    <input
                      id="category-active"
                      type="checkbox"
                      checked={isActive}
                      onChange={(e) => setIsActive(e.target.checked)}
                      className="size-4 rounded border-zinc-300"
                    />
                    Active
                  </label>
                </div>
              </div>

              <div>
                <label
                  htmlFor="category-image"
                  className="block text-sm font-medium text-app-green mb-1.5"
                >
                  Image URL (Optional)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="category-image"
                    type="text"
                    placeholder="https://... or /uploads/..."
                    value={image}
                    onChange={(e) => setImage(e.target.value)}
                    className="flex-1 px-4 py-2.5 text-sm rounded-xl border border-app-border focus:border-app-green outline-none"
                  />
                  <label className="inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold bg-app-cream text-app-green rounded-xl cursor-pointer hover:bg-green-100">
                    <UploadIcon className="size-4" />
                    {uploading ? "..." : "Upload"}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleImageUpload}
                      className="hidden"
                    />
                  </label>
                </div>
              </div>

              {formError && (
                <p role="alert" className="text-sm text-app-error">
                  {formError}
                </p>
              )}

              <button
                type="submit"
                disabled={saving || uploading}
                className="w-full py-3 bg-app-green text-white font-semibold rounded-xl hover:bg-app-green-light transition-colors disabled:opacity-60"
              >
                {saving ? "Saving..." : "Save Category"}
              </button>
            </form>
          </div>
        </>
      )}
    </>
  );
}
