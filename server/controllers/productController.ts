import { Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { invalidFields } from "../middleware/validation.js";
import { isRequestAdmin } from "../utils/requestAuth.js";
import type { InventoryBalance, Prisma, Product } from "../generated/prisma/client.js";

const BULK_UNITS = new Set(["g", "ml"]);
const PG_INT4_MAX = 2_147_483_647;
const PG_INT4_MIN = -2_147_483_648;

function isSafeImageUrl(value: string): boolean {
  if (value === "") return true;
  if (value.startsWith("/") && !value.startsWith("//")) return true;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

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
    category: z.string().trim().max(100).optional(),
    categoryId: z
      .string()
      .trim()
      .min(1)
      .optional()
      .nullable()
      .transform((value) => (value ? value : null)),
    image: z
      .string()
      .trim()
      .max(2000)
      .refine(isSafeImageUrl, "Image must be an http(s) URL or relative path.")
      .optional()
      .default(""),
    inventoryMode: z.enum(["PREPACKED", "BULK"]).default("PREPACKED"),
    basePortionSize: z
      .number()
      .int("Base portion size must be a whole number.")
      .positive("Base portion size must be greater than 0.")
      .max(PG_INT4_MAX, `Base portion size cannot exceed ${PG_INT4_MAX}.`),
    portionUnit: z.string().trim().min(1, "Portion unit is required.").max(32),
    priceKobo: z
      .number()
      .int("Price in kobo must be a whole number.")
      .positive("Price must be greater than 0.")
      .max(PG_INT4_MAX, `Price in kobo cannot exceed ${PG_INT4_MAX}.`),
    originalPrice: z.number().min(0).optional().default(0),
    initialStock: z
      .number()
      .int("Initial stock must be a whole number.")
      .min(0, "Initial stock cannot be negative.")
      .max(PG_INT4_MAX, `Initial stock cannot exceed ${PG_INT4_MAX}.`)
      .optional()
      .default(0),
    isOrganic: z.boolean().optional().default(false),
    isActive: z.boolean().optional().default(true),
    isFlashDeal: z.boolean().optional().default(false),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (!data.categoryId && (!data.category || data.category.length === 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["category"],
        message: "Category is required.",
      });
    }
    const normalizedUnit = data.portionUnit.toLowerCase();
    if (data.inventoryMode === "BULK" && !BULK_UNITS.has(normalizedUnit)) {
      ctx.addIssue({
        code: "custom",
        path: ["portionUnit"],
        message: "Bulk products must use 'g' or 'ml' as the portion unit.",
      });
    }
  });

const updateProductSchema = z
  .object({
    name: z.string().trim().min(1, "Product name is required.").max(200).optional(),
    description: z.string().trim().max(2000).optional(),
    sku: z
      .string()
      .trim()
      .max(80)
      .optional()
      .nullable()
      .transform((value) => (value === undefined ? undefined : value ? value : null)),
    category: z.string().trim().min(1, "Category is required.").max(100).optional(),
    categoryId: z
      .string()
      .trim()
      .min(1)
      .optional()
      .nullable()
      .transform((value) => (value === undefined ? undefined : value ? value : null)),
    image: z
      .string()
      .trim()
      .max(2000)
      .refine(isSafeImageUrl, "Image must be an http(s) URL or relative path.")
      .optional(),
    inventoryMode: z.enum(["PREPACKED", "BULK"]).optional(),
    basePortionSize: z
      .number()
      .int("Base portion size must be a whole number.")
      .positive("Base portion size must be greater than 0.")
      .max(PG_INT4_MAX, `Base portion size cannot exceed ${PG_INT4_MAX}.`)
      .optional(),
    portionUnit: z.string().trim().min(1, "Portion unit is required.").max(32).optional(),
    priceKobo: z
      .number()
      .int("Price in kobo must be a whole number.")
      .positive("Price must be greater than 0.")
      .max(PG_INT4_MAX, `Price in kobo cannot exceed ${PG_INT4_MAX}.`)
      .optional(),
    originalPrice: z.number().min(0).optional(),
    isOrganic: z.boolean().optional(),
    isActive: z.boolean().optional(),
    isFlashDeal: z.boolean().optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Provide at least one field to update.",
  });

const stockAdjustmentSchema = z.discriminatedUnion("mode", [
  z
    .object({
      mode: z.literal("SET"),
      quantity: z
        .number()
        .int("Stock quantity must be a whole number.")
        .min(0, "Stock quantity cannot be negative.")
        .max(PG_INT4_MAX, `Stock quantity cannot exceed ${PG_INT4_MAX}.`),
      reason: z.string().trim().min(1, "Reason is required.").max(300),
    })
    .strict(),
  z
    .object({
      mode: z.literal("DELTA"),
      delta: z
        .number()
        .int("Stock delta must be a whole number.")
        .min(PG_INT4_MIN, `Stock delta cannot be less than ${PG_INT4_MIN}.`)
        .max(PG_INT4_MAX, `Stock delta cannot exceed ${PG_INT4_MAX}.`)
        .refine((value) => value !== 0, "Stock delta cannot be zero."),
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
  const isAvailable = product.isActive && available > 0;
  const discount =
    product.originalPrice && product.price && product.originalPrice > product.price
      ? Math.round(((product.originalPrice - product.price) / product.originalPrice) * 100)
      : 0;

  return {
    ...rest,
    categoryId: product.categoryId ?? null,
    isActive: product.isActive,
    isFlashDeal: product.isFlashDeal,
    isAvailable,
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
    where: {
      isActive: true,
      isFlashDeal: true,
    },
    include: { inventoryBalance: true },
    orderBy: [{ originalPrice: "desc" }, { createdAt: "desc" }],
  });

  const availableDeals = products
    .map(serializeProduct)
    .filter((product) => product.inventory.available > 0)
    .slice(0, 8);

  res.json({ products: availableDeals });
};

// GET /api/products
export const getProducts = async (req: Request, res: Response) => {
  const { category, search, minPrice, maxPrice, sort, includeInactive } = req.query;

  const wantsInactive = includeInactive === "true";
  const allowInactive = wantsInactive && (await isRequestAdmin(req));

  const andFilters: Prisma.ProductWhereInput[] = [];
  if (!allowInactive) {
    andFilters.push({ isActive: true });
  }

  const trimmedCategory = typeof category === "string" ? category.trim() : "";
  if (trimmedCategory && trimmedCategory !== "all") {
    andFilters.push({
      OR: [{ category: trimmedCategory }, { categoryId: trimmedCategory }],
    });
  }

  if (typeof search === "string" && search.trim()) {
    const trimmedSearch = search.trim();
    andFilters.push({
      OR: [
        { name: { contains: trimmedSearch, mode: "insensitive" } },
        { description: { contains: trimmedSearch, mode: "insensitive" } },
        { category: { contains: trimmedSearch, mode: "insensitive" } },
        { sku: { contains: trimmedSearch, mode: "insensitive" } },
      ],
    });
  }

  if (minPrice !== undefined || maxPrice !== undefined) {
    const priceFilter: Prisma.FloatFilter = {};
    const parsedMin =
      typeof minPrice === "string" && minPrice.trim() !== "" ? Number(minPrice) : NaN;
    const parsedMax =
      typeof maxPrice === "string" && maxPrice.trim() !== "" ? Number(maxPrice) : NaN;
    if (Number.isFinite(parsedMin)) {
      priceFilter.gte = parsedMin;
    }
    if (Number.isFinite(parsedMax)) {
      priceFilter.lte = parsedMax;
    }
    if (priceFilter.gte !== undefined || priceFilter.lte !== undefined) {
      andFilters.push({ price: priceFilter });
    }
  }

  const where: Prisma.ProductWhereInput = andFilters.length > 0 ? { AND: andFilters } : {};

  const orderBy: Prisma.ProductOrderByWithRelationInput = {};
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

  let resolvedCategorySlug = data.category ?? "";
  let resolvedCategoryId: string | null = data.categoryId ?? null;

  if (resolvedCategoryId) {
    const foundCategory = await prisma.category.findUnique({
      where: { id: resolvedCategoryId },
    });
    if (!foundCategory) {
      res.status(400).json({
        message: "Please check the submitted fields.",
        fieldErrors: { categoryId: ["Selected category does not exist."] },
      });
      return;
    }
    resolvedCategorySlug = foundCategory.slug;
  } else if (resolvedCategorySlug) {
    const matchedCategory = await prisma.category.findUnique({
      where: { slug: resolvedCategorySlug },
    });
    resolvedCategoryId = matchedCategory?.id ?? null;
  }

  try {
    const product = await prisma.product.create({
      data: {
        name: data.name,
        description: data.description,
        sku: data.sku,
        category: resolvedCategorySlug,
        categoryId: resolvedCategoryId,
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
        isActive: data.isActive,
        isFlashDeal: data.isFlashDeal,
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
    if (isPrismaError(error, "P2003")) {
      res.status(400).json({
        message: "Please check the submitted fields.",
        fieldErrors: { categoryId: ["Selected category does not exist."] },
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
        const initialOnHand = Math.max(0, existingProduct.stock ?? 0);
        await tx.$executeRaw`
          INSERT INTO "InventoryBalance" ("id", "productId", "onHand", "reserved", "createdAt", "updatedAt")
          VALUES (gen_random_uuid()::text, ${productId}, ${initialOnHand}, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
          ON CONFLICT ("productId") DO NOTHING
        `;
        const lockedRows = await tx.$queryRaw<
          Array<{ id: string; onHand: number; reserved: number }>
        >`SELECT "id", "onHand", "reserved" FROM "InventoryBalance" WHERE "productId" = ${productId} FOR UPDATE`;
        balance = lockedRows[0];
        if (!balance) {
          throw new StockAdjustmentError(404, "Product Not Found");
        }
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

      if (newOnHand > PG_INT4_MAX || delta > PG_INT4_MAX || delta < PG_INT4_MIN) {
        const field = input.mode === "SET" ? "quantity" : "delta";
        const message = `Resulting stock must be between 0 and ${PG_INT4_MAX}.`;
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
  const parsed = updateProductSchema.safeParse(req.body);
  if (!parsed.success) {
    invalidFields(res, parsed.error);
    return;
  }

  const productId = req.params.id as string;
  const existing = await prisma.product.findUnique({
    where: { id: productId },
    include: { inventoryBalance: true },
  });

  if (!existing) {
    res.status(404).json({ message: "Product Not Found" });
    return;
  }

  const data = parsed.data;
  const nextInventoryMode = data.inventoryMode ?? existing.inventoryMode;
  const nextBasePortionSize = data.basePortionSize ?? existing.basePortionSize;
  const rawNextPortionUnit = data.portionUnit ?? existing.portionUnit;
  const normalizedPortionUnit =
    nextInventoryMode === "BULK" ? rawNextPortionUnit.toLowerCase() : rawNextPortionUnit;

  if (nextInventoryMode === "BULK" && !BULK_UNITS.has(normalizedPortionUnit)) {
    res.status(400).json({
      message: "Please check the submitted fields.",
      fieldErrors: {
        portionUnit: ["Bulk products must use 'g' or 'ml' as the portion unit."],
      },
    });
    return;
  }

  const updateData: Prisma.ProductUncheckedUpdateInput = {};

  if (data.name !== undefined) updateData.name = data.name;
  if (data.description !== undefined) updateData.description = data.description;
  if (data.sku !== undefined) updateData.sku = data.sku;
  if (data.image !== undefined) updateData.image = data.image;
  if (data.originalPrice !== undefined) updateData.originalPrice = data.originalPrice;
  if (data.isOrganic !== undefined) updateData.isOrganic = data.isOrganic;
  if (data.isActive !== undefined) updateData.isActive = data.isActive;
  if (data.isFlashDeal !== undefined) updateData.isFlashDeal = data.isFlashDeal;

  if (data.inventoryMode !== undefined) updateData.inventoryMode = nextInventoryMode;
  if (data.basePortionSize !== undefined) updateData.basePortionSize = nextBasePortionSize;
  if (data.portionUnit !== undefined || data.inventoryMode !== undefined) {
    updateData.portionUnit = normalizedPortionUnit;
  }
  if (
    data.basePortionSize !== undefined ||
    data.portionUnit !== undefined ||
    data.inventoryMode !== undefined
  ) {
    updateData.unit = `${nextBasePortionSize} ${normalizedPortionUnit}`;
  }

  if (data.priceKobo !== undefined) {
    updateData.priceKobo = data.priceKobo;
    updateData.price = data.priceKobo / 100;
  }

  if (data.categoryId !== undefined) {
    if (data.categoryId === null) {
      if (data.category === undefined) {
        res.status(400).json({
          message: "Please check the submitted fields.",
          fieldErrors: { category: ["Provide a category when clearing categoryId."] },
        });
        return;
      }
      updateData.categoryId = null;
      updateData.category = data.category;
    } else {
      const foundCategory = await prisma.category.findUnique({
        where: { id: data.categoryId },
      });
      if (!foundCategory) {
        res.status(400).json({
          message: "Please check the submitted fields.",
          fieldErrors: { categoryId: ["Selected category does not exist."] },
        });
        return;
      }
      updateData.categoryId = foundCategory.id;
      updateData.category = foundCategory.slug;
    }
  } else if (data.category !== undefined) {
    const matchedCategory = await prisma.category.findUnique({
      where: { slug: data.category },
    });
    updateData.category = data.category;
    updateData.categoryId = matchedCategory?.id ?? null;
  }

  try {
    const product = await prisma.product.update({
      where: { id: productId },
      data: updateData,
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
    if (isPrismaError(error, "P2003")) {
      res.status(400).json({
        message: "Please check the submitted fields.",
        fieldErrors: { categoryId: ["Selected category does not exist."] },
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
