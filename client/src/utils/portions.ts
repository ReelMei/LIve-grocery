import type { InventoryMode, Product } from "../Types";

export interface PortionProductInput {
  inventoryMode?: InventoryMode;
  basePortionSize?: number;
  portionUnit?: string;
  priceKobo?: number;
  price: number;
  unit?: string;
}

export interface PortionSummary {
  portions: number;
  portionsLabel: string;
  quantityLabel: string;
  totalUnits: number;
  unitPriceKobo: number;
  subtotalKobo: number;
  formattedUnitPrice: string;
  formattedSubtotal: string;
  basePortionLabel: string;
}

export function getProductId(product: Pick<Product, "id" | "_id">): string {
  return product.id ?? product._id;
}

export function getProductPriceKobo(product: Pick<PortionProductInput, "priceKobo" | "price">): number {
  if (typeof product.priceKobo === "number" && Number.isFinite(product.priceKobo)) {
    return Math.round(product.priceKobo);
  }
  return Math.round(product.price * 100);
}

export function formatNairaFromKobo(kobo: number): string {
  const safeKobo = Math.round(kobo);
  const sign = safeKobo < 0 ? "-" : "";
  const absKobo = Math.abs(safeKobo);
  const naira = absKobo / 100;
  const hasFractionalKobo = absKobo % 100 !== 0;

  const formatted = naira.toLocaleString("en-US", {
    minimumFractionDigits: hasFractionalKobo ? 2 : 0,
    maximumFractionDigits: hasFractionalKobo ? 2 : 0,
  });

  return `${sign}₦${formatted}`;
}

const MAX_KOBO = 2_147_483_647;

export function parseNairaInputToKobo(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return null;
  const [whole, frac = ""] = trimmed.split(".");
  const kobo = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  if (!Number.isSafeInteger(kobo) || kobo > MAX_KOBO) return null;
  return kobo;
}

export function koboToNairaInput(kobo: number): string {
  const safeKobo = Math.max(0, Math.round(kobo));
  const whole = Math.floor(safeKobo / 100);
  const frac = safeKobo % 100;
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, "0")}`;
}

export function calculatePortionSummary(
  product: PortionProductInput,
  portions: number,
): PortionSummary {
  const safePortions = Math.max(0, Math.trunc(portions));
  const mode: InventoryMode = product.inventoryMode ?? "PREPACKED";
  const unitPriceKobo = getProductPriceKobo(product);
  const subtotalKobo = unitPriceKobo * safePortions;

  const hasStructuredPortion =
    typeof product.basePortionSize === "number" &&
    product.basePortionSize > 0 &&
    Boolean(product.portionUnit);

  const basePortionSize = hasStructuredPortion ? product.basePortionSize! : 1;
  const portionUnit = hasStructuredPortion
    ? product.portionUnit!
    : product.unit || "piece";

  const basePortionLabel = hasStructuredPortion
    ? `${basePortionSize.toLocaleString("en-US")} ${portionUnit}`
    : product.unit || "1 piece";

  const portionsLabel = `${safePortions.toLocaleString("en-US")} ${
    safePortions === 1 ? "portion" : "portions"
  }`;

  const totalUnits = mode === "BULK" ? safePortions * basePortionSize : safePortions;

  const quantityLabel =
    mode === "BULK"
      ? `${totalUnits.toLocaleString("en-US")} ${portionUnit}`
      : `${safePortions.toLocaleString("en-US")} ${
          safePortions === 1 ? "pack" : "packs"
        } (${basePortionLabel} each)`;

  return {
    portions: safePortions,
    portionsLabel,
    quantityLabel,
    totalUnits,
    unitPriceKobo,
    subtotalKobo,
    formattedUnitPrice: formatNairaFromKobo(unitPriceKobo),
    formattedSubtotal: formatNairaFromKobo(subtotalKobo),
    basePortionLabel,
  };
}

export const LOW_STOCK_PORTION_THRESHOLD = 5;

export function getAvailablePortions(
  product: Pick<Product, "inventory" | "stock" | "inventoryMode" | "basePortionSize">,
): number {
  const rawAvailable = product.inventory?.available ?? product.stock ?? 0;
  const availableUnits = Math.max(0, rawAvailable);
  const mode = product.inventory?.mode ?? product.inventoryMode ?? "PREPACKED";

  if (mode === "BULK") {
    const basePortionSize = Math.max(1, product.basePortionSize ?? 1);
    return Math.floor(availableUnits / basePortionSize);
  }

  return availableUnits;
}

export function getActiveStockWarningLevel(
  product: Pick<Product, "isActive" | "inventory" | "stock" | "inventoryMode" | "basePortionSize">,
): "OUT_OF_STOCK" | "LOW_STOCK" | null {
  if (product.isActive === false) return null;
  const availablePortions = getAvailablePortions(product);
  if (availablePortions === 0) return "OUT_OF_STOCK";
  if (availablePortions >= 1 && availablePortions <= LOW_STOCK_PORTION_THRESHOLD) {
    return "LOW_STOCK";
  }
  return null;
}

export function formatAvailableStock(product: Pick<Product, "inventory" | "stock" | "inventoryMode" | "portionUnit">): string {
  const available = product.inventory?.available ?? product.stock ?? 0;
  const mode = product.inventory?.mode ?? product.inventoryMode ?? "PREPACKED";

  if (mode === "BULK") {
    const unit = product.inventory?.unit ?? product.portionUnit ?? "g";
    return `${available.toLocaleString("en-US")} ${unit}`;
  }

  return `${available.toLocaleString("en-US")} ${available === 1 ? "pack" : "packs"}`;
}

export function isProductAvailable(
  product: Pick<Product, "isActive" | "isAvailable" | "inventory" | "stock">,
): boolean {
  if (product.isActive === false) return false;
  if (product.isAvailable === false) return false;
  const available = product.inventory?.available ?? product.stock ?? 0;
  return available > 0;
}
