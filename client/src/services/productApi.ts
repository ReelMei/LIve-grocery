import { apiRequest } from "../api";
import type { InventoryMode, Product, StockAdjustment } from "../Types";

export interface CreateProductInput {
  name: string;
  description?: string;
  sku?: string | null;
  category: string;
  image?: string;
  inventoryMode: InventoryMode;
  basePortionSize: number;
  portionUnit: string;
  priceKobo: number;
  originalPrice?: number;
  initialStock?: number;
  isOrganic?: boolean;
}

export type StockAdjustmentInput =
  | { mode: "SET"; quantity: number; reason: string }
  | { mode: "DELTA"; delta: number; reason: string };

type RawProduct = Partial<Product> & { id: string };

function normalizeProduct(raw: RawProduct): Product {
  const available = raw.inventory?.available ?? raw.stock ?? 0;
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
    rating: raw.rating ?? 0,
    reviewCount: raw.reviewCount ?? 0,
    discount: raw.discount ?? 0,
    createdAt: raw.createdAt ?? new Date().toISOString(),
  };
}

export async function getProducts(
  params?: { category?: string; search?: string; sort?: string },
  signal?: AbortSignal,
): Promise<Product[]> {
  const query = new URLSearchParams();
  if (params?.category) query.set("category", params.category);
  if (params?.search) query.set("search", params.search);
  if (params?.sort) query.set("sort", params.sort);
  const qs = query.toString();
  const { products } = await apiRequest<{ products: RawProduct[] }>(
    `/products${qs ? `?${qs}` : ""}`,
    { signal },
  );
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
