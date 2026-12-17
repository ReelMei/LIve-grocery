import { apiRequest } from "../api";
import type { InventoryMode, Product, StockAdjustment } from "../Types";

export interface CreateProductInput {
  name: string;
  description?: string;
  sku?: string | null;
  category?: string;
  categoryId?: string | null;
  image?: string;
  inventoryMode: InventoryMode;
  basePortionSize: number;
  portionUnit: string;
  priceKobo: number;
  originalPrice?: number;
  initialStock?: number;
  isOrganic?: boolean;
  isActive?: boolean;
  isFlashDeal?: boolean;
}

export interface UpdateProductInput {
  name?: string;
  description?: string;
  sku?: string | null;
  category?: string;
  categoryId?: string | null;
  image?: string;
  inventoryMode?: InventoryMode;
  basePortionSize?: number;
  portionUnit?: string;
  priceKobo?: number;
  originalPrice?: number;
  isOrganic?: boolean;
  isActive?: boolean;
  isFlashDeal?: boolean;
}

export type StockAdjustmentInput =
  | { mode: "SET"; quantity: number; reason: string }
  | { mode: "DELTA"; delta: number; reason: string };

type RawProduct = Partial<Product> & { id: string };

function normalizeProduct(raw: RawProduct): Product {
  const available = raw.inventory?.available ?? raw.stock ?? 0;
  const isActive = raw.isActive ?? true;
  const isAvailable = raw.isAvailable ?? (isActive && available > 0);
  return {
    id: raw.id,
    _id: raw.id,
    sku: raw.sku ?? null,
    name: raw.name ?? "",
    description: raw.description ?? "",
    price: raw.price ?? (raw.priceKobo ? raw.priceKobo / 100 : 0),
    priceKobo: raw.priceKobo,
    originalPrice: raw.originalPrice ?? 0,
    image: raw.image ?? "",
    category: raw.category ?? "",
    categoryId: raw.categoryId ?? null,
    unit:
      raw.unit ??
      (raw.basePortionSize && raw.portionUnit
        ? `${raw.basePortionSize} ${raw.portionUnit}`
        : "piece"),
    inventoryMode: raw.inventoryMode ?? "PREPACKED",
    basePortionSize: raw.basePortionSize,
    portionUnit: raw.portionUnit,
    stock: available,
    inventory: raw.inventory,
    isOrganic: Boolean(raw.isOrganic),
    isActive,
    isFlashDeal: Boolean(raw.isFlashDeal),
    isAvailable,
    rating: raw.rating ?? 0,
    reviewCount: raw.reviewCount ?? 0,
    discount: raw.discount ?? 0,
    createdAt: raw.createdAt ?? new Date().toISOString(),
  };
}

export async function getProducts(
  params?: {
    category?: string;
    search?: string;
    sort?: string;
    minPrice?: number;
    maxPrice?: number;
    includeInactive?: boolean;
  },
  signal?: AbortSignal,
  token?: string,
): Promise<Product[]> {
  const query = new URLSearchParams();
  if (params?.category) query.set("category", params.category);
  if (params?.search) query.set("search", params.search);
  if (params?.sort) query.set("sort", params.sort);
  if (params?.minPrice !== undefined) query.set("minPrice", String(params.minPrice));
  if (params?.maxPrice !== undefined) query.set("maxPrice", String(params.maxPrice));
  if (params?.includeInactive) query.set("includeInactive", "true");
  const qs = query.toString();
  const { products } = await apiRequest<{ products: RawProduct[] }>(
    `/products${qs ? `?${qs}` : ""}`,
    { signal },
    token,
  );
  return products.map(normalizeProduct);
}

export async function getFlashDeals(signal?: AbortSignal): Promise<Product[]> {
  const { products } = await apiRequest<{ products: RawProduct[] }>("/products/flash-deals", {
    signal,
  });
  return products.map(normalizeProduct);
}

export async function getProduct(id: string, signal?: AbortSignal): Promise<Product> {
  const { product } = await apiRequest<{ product: RawProduct }>(`/products/${id}`, { signal });
  return normalizeProduct(product);
}

export async function createProduct(
  payload: CreateProductInput,
  token: string,
): Promise<Product> {
  const { product } = await apiRequest<{ product: RawProduct }>(
    "/products",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    token,
  );
  return normalizeProduct(product);
}

export async function updateProduct(
  productId: string,
  payload: UpdateProductInput,
  token: string,
): Promise<Product> {
  const { product } = await apiRequest<{ product: RawProduct }>(
    `/products/${productId}`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
    token,
  );
  return normalizeProduct(product);
}

export async function adjustProductStock(
  productId: string,
  payload: StockAdjustmentInput,
  token: string,
): Promise<{ product: Product; adjustment: StockAdjustment }> {
  const { product, adjustment } = await apiRequest<{
    product: RawProduct;
    adjustment: StockAdjustment;
  }>(
    `/products/${productId}/stock-adjustments`,
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    token,
  );
  return { product: normalizeProduct(product), adjustment };
}

export async function uploadProductImage(file: File, token: string): Promise<string> {
  const formData = new FormData();
  formData.append("image", file);
  const response = await apiRequest<{ imageUrl?: string; url?: string }>(
    "/upload",
    {
      method: "POST",
      body: formData,
    },
    token,
  );
  return response.imageUrl ?? response.url ?? "";
}
