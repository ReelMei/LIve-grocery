import { Request, Response } from "express";
import { z } from "zod";
import { prisma } from "../config/prisma.js";
import { invalidFields } from "../middleware/validation.js";
import { isRequestAdmin } from "../utils/requestAuth.js";

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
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

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const createCategorySchema = z
  .object({
    name: z.string().trim().min(1, "Category name is required.").max(120),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .max(120)
      .optional(),
    image: z
      .string()
      .trim()
      .max(2000)
      .refine(isSafeImageUrl, "Image must be an http(s) URL or relative path.")
      .optional()
      .default(""),
    description: z.string().trim().max(1000).optional().default(""),
    isActive: z.boolean().optional().default(true),
    sortOrder: z
      .number()
      .int("Sort order must be a whole number.")
      .min(PG_INT4_MIN, `Sort order cannot be less than ${PG_INT4_MIN}.`)
      .max(PG_INT4_MAX, `Sort order cannot exceed ${PG_INT4_MAX}.`)
      .optional()
      .default(0),
  })
  .strict()
  .superRefine((data, ctx) => {
    const resolvedSlug = data.slug && data.slug.length > 0 ? data.slug : slugify(data.name);
    if (!resolvedSlug || !SLUG_REGEX.test(resolvedSlug)) {
      ctx.addIssue({
        code: "custom",
        path: ["slug"],
        message: "Slug must contain lowercase letters, numbers, and hyphens only.",
      });
    }
  });

const updateCategorySchema = z
  .object({
    name: z.string().trim().min(1, "Category name is required.").max(120).optional(),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(1, "Slug is required.")
      .max(120)
      .regex(SLUG_REGEX, "Slug must contain lowercase letters, numbers, and hyphens only.")
      .optional(),
    image: z
      .string()
      .trim()
      .max(2000)
      .refine(isSafeImageUrl, "Image must be an http(s) URL or relative path.")
      .optional(),
    description: z.string().trim().max(1000).optional(),
    isActive: z.boolean().optional(),
    sortOrder: z
      .number()
      .int("Sort order must be a whole number.")
      .min(PG_INT4_MIN, `Sort order cannot be less than ${PG_INT4_MIN}.`)
      .max(PG_INT4_MAX, `Sort order cannot exceed ${PG_INT4_MAX}.`)
      .optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "Provide at least one field to update.",
  });

function isPrismaError(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

// GET /api/categories
export const getCategories = async (req: Request, res: Response) => {
  const wantsInactive = req.query.includeInactive === "true";
  const includeInactive = wantsInactive && (await isRequestAdmin(req));

  const categories = await prisma.category.findMany({
    where: includeInactive ? undefined : { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });

  res.json({ categories });
};

// POST /api/categories
export const createCategory = async (req: Request, res: Response) => {
  const parsed = createCategorySchema.safeParse(req.body);
  if (!parsed.success) {
    invalidFields(res, parsed.error);
    return;
  }

  const data = parsed.data;
  const slug = data.slug && data.slug.length > 0 ? data.slug : slugify(data.name);

  try {
    const category = await prisma.category.create({
      data: {
        name: data.name,
        slug,
        image: data.image,
        description: data.description,
        isActive: data.isActive,
        sortOrder: data.sortOrder,
      },
    });

    res.status(201).json({ category });
  } catch (error) {
    if (isPrismaError(error, "P2002")) {
      res.status(409).json({
        message: "A category with this slug already exists.",
        fieldErrors: { slug: ["Slug is already in use."] },
      });
      return;
    }
    throw error;
  }
};

// PUT /api/categories/:id
export const updateCategory = async (req: Request, res: Response) => {
  const parsed = updateCategorySchema.safeParse(req.body);
  if (!parsed.success) {
    invalidFields(res, parsed.error);
    return;
  }

  const id = req.params.id as string;
  const data = parsed.data;

  try {
    const category = await prisma.$transaction(async (tx) => {
      const updated = await tx.category.update({
        where: { id },
        data,
      });

      if (data.slug !== undefined) {
        await tx.product.updateMany({
          where: { categoryId: id },
          data: { category: updated.slug },
        });
      }

      return updated;
    });

    res.json({ category });
  } catch (error) {
    if (isPrismaError(error, "P2025")) {
      res.status(404).json({ message: "Category Not Found" });
      return;
    }
    if (isPrismaError(error, "P2002")) {
      res.status(409).json({
        message: "A category with this slug already exists.",
        fieldErrors: { slug: ["Slug is already in use."] },
      });
      return;
    }
    throw error;
  }
};
