import { Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { invalidFields } from "../middleware/validation.js";
import type { InventoryBalance, Product } from "../generated/prisma/client.js";

const BULK_UNITS = new Set(["g", "ml"]);

const createProductSchema = z
  .object({
    name: z.string().trim().min(1, "Product name is required.").max(200),
    description: z.string().trim().max(2000).optional().default(""),
    sku: z
      .string()
      .trim()
      .max(80)
      .optional()
      .nullable()
      .transform((value) => (value ? value : null)),
    category: z.string().trim().min(1, "Category is required.").max(100),
    image: z.string().trim().max(2000).optional().default(""),
    inventoryMode: z.enum(["PREPACKED", "BULK"]).default("PREPACKED"),
    basePortionSize: z
      .number()
      .int("Base portion size must be a whole number.")
      .positive("Base portion size must be greater than 0."),
    portionUnit: z.string().trim().min(1, "Portion unit is required.").max(32),
    priceKobo: z
      .number()
      .int("Price in kobo must be a whole number.")
      .positive("Price must be greater than 0."),
    originalPrice: z.number().min(0).optional().default(0),
    initialStock: z
      .number()
      .int("Initial stock must be a whole number.")
      .min(0, "Initial stock cannot be negative.")
      .optional()
      .default(0),
    isOrganic: z.boolean().optional().default(false),
  })
  .strict()
  .superRefine((data, ctx) => {
    const normalizedUnit = data.portionUnit.toLowerCase();
    if (data.inventoryMode === "BULK" && !BULK_UNITS.has(normalizedUnit)) {
      ctx.addIssue({
        code: "custom",
        path: ["portionUnit"],
        message: "Bulk products must use 'g' or 'ml' as the portion unit.",
      });
    }
  });

const stockAdjustmentSchema = z.discriminatedUnion("mode", [
  z
    .object({
      mode: z.literal("SET"),
      quantity: z
        .number()
        .int("Stock quantity must be a whole number.")
        .min(0, "Stock quantity cannot be negative."),
      reason: z.string().trim().min(1, "Reason is required.").max(300),
    })
    .strict(),
  z
    .object({
      mode: z.literal("DELTA"),
      delta: z.number().int("Stock delta must be a whole number."),
      reason: z.string().trim().min(1, "Reason is required.").max(300),
    })
    .strict(),
]);

type ProductWithBalance = Product & { inventoryBalance?: InventoryBalance | null };

function serializeProduct(product: ProductWithBalance) {
  const { inventoryBalance, ...rest } = product;
  const onHand = inventoryBalance?.onHand ?? Math.max(0, product.stock ?? 0);
  const reserved = inventoryBalance?.reserved ?? 0;
  const available = Math.max(0, onHand - reserved);
  const discount =
    product.originalPrice && product.price && product.originalPrice > product.price
      ? Math.round(((product.originalPrice - product.price) / product.originalPrice) * 100)
      : 0;

  return {
    ...rest,
    stock: available,
    discount,
    inventory: {
      onHand,
      reserved,
      available,
      mode: product.inventoryMode,
      unit: product.inventoryMode === "BULK" ? product.portionUnit : "pack",
    },
  };
}

function isPrismaError(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

class StockAdjustmentError extends Error {
  readonly status: number;
  readonly fieldErrors?: Record<string, string[]>;

  constructor(status: number, message: string, fieldErrors?: Record<string, string[]>) {
    super(message);
    this.status = status;
    this.fieldErrors = fieldErrors;
  }
}

// GET /api/products/flash-deals
export const getFlashDeals = async (_req: Request, res: Response) => {
  const products = await prisma.product.findMany({
    where: { stock: { gt: 0 } },
    include: { inventoryBalance: true },
    orderBy: { originalPrice: "desc" },
  });

  res.json({ products: products.map(serializeProduct).slice(0, 8) });
};

// GET /api/products
export const getProducts = async (req: Request, res: Response) => {
  const { category, search, minPrice, maxPrice, sort } = req.query;

  const where: Record<string, unknown> = {};
  if (category && category !== "all") where.category = category as string;
  if (search) where.name = { contains: search as string, mode: "insensitive" };
  if (minPrice || maxPrice) {
    const priceFilter: Record<string, number> = {};
    if (minPrice) priceFilter.gte = Number(minPrice);
    if (maxPrice) priceFilter.lte = Number(maxPrice);
    where.price = priceFilter;
  }

  const orderBy: Record<string, "asc" | "desc"> = {};
  if (sort === "low-price") orderBy.price = "asc";
  else if (sort === "high-price") orderBy.price = "desc";
  else orderBy.createdAt = "desc";

  const products = await prisma.product.findMany({
    where,
    orderBy,
    include: { inventoryBalance: true },
  });

  res.json({ products: products.map(serializeProduct) });
};

// GET /api/products/:id
export const getProduct = async (req: Request, res: Response) => {
  const product = await prisma.product.findUnique({
    where: { id: req.params.id as string },
    include: { inventoryBalance: true },
  });

  if (!product) {
    res.status(404).json({ message: "Product Not Found" });
    return;
  }

  res.json({ product: serializeProduct(product) });
};

// POST /api/products
export const createProduct = async (req: Request, res: Response) => {
  const parsed = createProductSchema.safeParse(req.body);
  if (!parsed.success) {
    invalidFields(res, parsed.error);
    return;
  }

  const data = parsed.data;
  const portionUnit =
    data.inventoryMode === "BULK" ? data.portionUnit.toLowerCase() : data.portionUnit;
  const price = data.priceKobo / 100;
  const unit = `${data.basePortionSize} ${portionUnit}`;

  try {
    const product = await prisma.product.create({
      data: {
        name: data.name,
        description: data.description,
        sku: data.sku,
        category: data.category,
        image: data.image,
        inventoryMode: data.inventoryMode,
        basePortionSize: data.basePortionSize,
        portionUnit,
        priceKobo: data.priceKobo,
        price,
        originalPrice: data.originalPrice,
        unit,
        stock: data.initialStock,
        isOrganic: data.isOrganic,
        inventoryBalance: {
          create: {
            onHand: data.initialStock,
            reserved: 0,
          },
        },
      },
      include: { inventoryBalance: true },
    });

    res.status(201).json({ product: serializeProduct(product) });
  } catch (error) {
    if (isPrismaError(error, "P2002")) {
      res.status(409).json({
        message: "A product with this SKU already exists.",
        fieldErrors: { sku: ["SKU is already in use."] },
      });
      return;
    }
    throw error;
  }
};

// POST /api/products/:id/stock-adjustments
export const adjustProductStock = async (req: Request, res: Response) => {
  const parsed = stockAdjustmentSchema.safeParse(req.body);
  if (!parsed.success) {
    invalidFields(res, parsed.error);
    return;
  }

  const productId = req.params.id as string;
  const adminUserId = req.user?.id;
  if (!adminUserId) {
    res.status(401).json({ message: "Unauthorized" });
    return;
  }

  const input = parsed.data;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        Array<{ id: string; onHand: number; reserved: number }>
      >`SELECT "id", "onHand", "reserved" FROM "InventoryBalance" WHERE "productId" = ${productId} FOR UPDATE`;

      let balance = rows[0];

      if (!balance) {
        const existingProduct = await tx.product.findUnique({
          where: { id: productId },
          select: { id: true, stock: true },
        });
        if (!existingProduct) {
          throw new StockAdjustmentError(404, "Product Not Found");
        }
        const createdBalance = await tx.inventoryBalance.create({
          data: {
            productId,
            onHand: Math.max(0, existingProduct.stock ?? 0),
            reserved: 0,
          },
        });
        balance = {
          id: createdBalance.id,
          onHand: createdBalance.onHand,
          reserved: createdBalance.reserved,
        };
      }

      const previousOnHand = balance.onHand;
      const reserved = balance.reserved;
      const newOnHand =
        input.mode === "SET" ? input.quantity : previousOnHand + input.delta;
      const delta = newOnHand - previousOnHand;

      if (newOnHand < 0 || newOnHand < reserved) {
        const field = input.mode === "SET" ? "quantity" : "delta";
        const message =
          newOnHand < 0
            ? "Resulting stock cannot be negative."
            : `Resulting stock (${newOnHand}) cannot be less than reserved stock (${reserved}).`;
        throw new StockAdjustmentError(400, message, { [field]: [message] });
      }

      const available = newOnHand - reserved;

      await tx.inventoryBalance.update({
        where: { id: balance.id },
        data: { onHand: newOnHand },
      });

      const updatedProduct = await tx.product.update({
        where: { id: productId },
        data: { stock: available },
        include: { inventoryBalance: true },
      });

      const adjustment = await tx.stockAdjustment.create({
        data: {
          productId,
          adminUserId,
          mode: input.mode,
          previousOnHand,
          delta,
          newOnHand,
          reason: input.reason,
        },
      });

      return { updatedProduct, adjustment };
    });

    res.status(200).json({
      product: serializeProduct(result.updatedProduct),
      adjustment: result.adjustment,
    });
  } catch (error) {
    if (error instanceof StockAdjustmentError) {
      res.status(error.status).json({
        message: error.message,
        ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}),
      });
      return;
    }
    throw error;
  }
};

// PUT /api/products/:id
export const updateProduct = async (req: Request, res: Response) => {
  try {
    const product = await prisma.product.update({
      where: { id: req.params.id as string },
      data: req.body,
      include: { inventoryBalance: true },
    });
    res.json({ product: serializeProduct(product) });
  } catch (error) {
    if (isPrismaError(error, "P2025")) {
      res.status(404).json({ message: "Product Not Found" });
      return;
    }
    if (isPrismaError(error, "P2002")) {
      res.status(409).json({
        message: "A product with this SKU already exists.",
        fieldErrors: { sku: ["SKU is already in use."] },
      });
      return;
    }
    throw error;
  }
};

// DELETE /api/products/:id
export const deleteProduct = async (req: Request, res: Response) => {
  try {
    await prisma.product.delete({ where: { id: req.params.id as string } });
    res.json({ message: "Deleted Sucessfully" });
  } catch (error) {
    if (isPrismaError(error, "P2025")) {
      res.status(404).json({ message: "Product Not Found" });
      return;
    }
    throw error;
  }
};
