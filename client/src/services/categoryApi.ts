import { apiRequest } from "../api";
import type { Category } from "../Types";

export interface CreateCategoryInput {
  name: string;
  slug?: string;
  image?: string;
  description?: string;
  isActive?: boolean;
  sortOrder?: number;
}

export type UpdateCategoryInput = Partial<CreateCategoryInput>;

export async function getCategories(options?: {
  includeInactive?: boolean;
  token?: string;
  signal?: AbortSignal;
}): Promise<Category[]> {
  const qs = options?.includeInactive ? "?includeInactive=true" : "";
  const { categories } = await apiRequest<{ categories: Category[] }>(
    `/categories${qs}`,
    { signal: options?.signal },
    options?.token,
  );
  return categories;
}

export async function createCategory(
  payload: CreateCategoryInput,
  token: string,
): Promise<Category> {
  const { category } = await apiRequest<{ category: Category }>(
    "/categories",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
    token,
  );
  return category;
}

export async function updateCategory(
  categoryId: string,
  payload: UpdateCategoryInput,
  token: string,
): Promise<Category> {
  const { category } = await apiRequest<{ category: Category }>(
    `/categories/${categoryId}`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
    token,
  );
  return category;
}
