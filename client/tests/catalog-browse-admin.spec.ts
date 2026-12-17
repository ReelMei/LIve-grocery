import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { expect, test } from "@playwright/test";

const tsxCli = path.resolve("../server/node_modules/tsx/dist/cli.mjs");

const adminEmail = (process.env.ADMIN_EMAILS ?? "playwright-admin@example.com")
  .split(",")[0]
  .trim()
  .toLowerCase();
const adminPassword = "admin-browser-password";
const runId = randomUUID().slice(0, 8);
const categoryName = `Tubers ${runId}`;
const categorySlug = `tubers-${runId}`;
const productName = `Sweet Yam ${runId}`;
const updatedProductName = `Puna Yam ${runId}`;
const productSku = `YAM-${runId}`;
const zeroStockName = `SoldOut Yam ${runId}`;
const zeroStockSku = `YAM-ZERO-${runId}`;

// 1x1 PNG bytes
const pngBuffer = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

test.beforeAll(() => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl) throw new Error("Set TEST_DATABASE_URL");
  execFileSync(
    process.execPath,
    [
      tsxCli,
      "-e",
      `import bcrypt from "bcrypt";
       import { prisma } from "./config/prisma.ts";
       (async () => {
         const hash = await bcrypt.hash(${JSON.stringify(adminPassword)}, 10);
         await prisma.user.upsert({
           where: { email: ${JSON.stringify(adminEmail)} },
           update: { password: hash },
           create: { name: "Playwright Admin", email: ${JSON.stringify(adminEmail)}, password: hash },
         });
         await prisma.$disconnect();
       })();`,
    ],
    {
      cwd: "../server",
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: "inherit",
    },
  );
});

test.afterAll(() => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl) return;
  execFileSync(
    process.execPath,
    [
      tsxCli,
      "-e",
      `import fs from "node:fs/promises";
       import path from "node:path";
       import { prisma } from "./config/prisma.ts";
       (async () => {
         const products = await prisma.product.findMany({
           where: { sku: { in: [${JSON.stringify(productSku)}, ${JSON.stringify(zeroStockSku)}] } },
           select: { id: true, image: true },
         });
         for (const p of products) {
           if (p.image && p.image.startsWith("/uploads/")) {
             await fs.rm(path.resolve("uploads", path.basename(p.image)), { force: true });
           }
         }
         await prisma.product.deleteMany({
           where: { sku: { in: [${JSON.stringify(productSku)}, ${JSON.stringify(zeroStockSku)}] } },
         });
         await prisma.category.deleteMany({ where: { slug: ${JSON.stringify(categorySlug)} } });
         await prisma.$disconnect();
       })();`,
    ],
    {
      cwd: "../server",
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: "inherit",
    },
  );
});

test("admin maintains categories/products with image upload, shoppers browse/search/deals/404, and unavailable items are blocked from cart", async ({
  browser,
}) => {
  // 1. Admin signs in
  const adminContext = await browser.newContext();
  const adminPage = await adminContext.newPage();
  await adminPage.goto("/login");
  await adminPage.getByLabel("Email").fill(adminEmail);
  await adminPage.getByLabel("Password").fill(adminPassword);
  await adminPage.getByRole("button", { name: "Login", exact: true }).click();
  await expect(adminPage).toHaveURL(/\/$/);

  // 2. Admin creates a real persisted category
  await adminPage.goto("/admin/categories");
  await adminPage.getByRole("button", { name: "Add Category" }).click();
  const catDialog = adminPage.getByRole("dialog");
  await expect(catDialog).toBeVisible();
  await catDialog.getByLabel("Category Name").fill(categoryName);
  await catDialog.getByLabel("Slug (Optional)").fill(categorySlug);
  await catDialog.getByLabel("Description").fill("Fresh farm tubers");
  await catDialog.getByRole("button", { name: "Save Category" }).click();
  await expect(catDialog).toBeHidden();
  await expect(adminPage.locator("tr", { hasText: categoryName })).toBeVisible();

  // 3. Admin creates a flash-deal product in that category with an uploaded image
  await adminPage.goto("/admin/products/new");
  await adminPage.getByLabel("Name").fill(productName);
  await adminPage.getByLabel("SKU (Optional)").fill(productSku);
  await adminPage.getByLabel("Category").selectOption(categorySlug);
  await adminPage.getByLabel("Inventory Mode").selectOption("PREPACKED");
  await adminPage.getByLabel("Base Portion Size").fill("1");
  await adminPage.getByLabel("Portion Unit").fill("tuber");
  await adminPage.getByLabel("Price per Portion (₦)").fill("1500");
  await adminPage.getByLabel(/^Initial Stock/).fill("8");
  await adminPage.getByLabel("Description").fill("Sweet Benue yam");
  await adminPage.getByLabel("Flash Deal").check();

  // Upload image file via multipart POST /api/upload
  await adminPage.locator("#product-image-file").setInputFiles({
    name: "yam.png",
    mimeType: "image/png",
    buffer: pngBuffer,
  });
  await expect(adminPage.getByLabel("Image URL (Optional)")).toHaveValue(/^\/uploads\/.+\.png$/);

  await adminPage.getByRole("button", { name: "Save Product" }).click();
  await expect(adminPage).toHaveURL(/\/admin\/products$/);

  // 4. Admin edits the product name and price
  const productRow = adminPage.locator("tr", { hasText: productName });
  await expect(productRow).toBeVisible();
  await productRow.getByRole("link", { name: "Edit" }).click();
  await expect(adminPage).toHaveURL(/\/admin\/products\/[0-9a-f-]+\/edit$/i);
  await adminPage.getByLabel("Name").fill(updatedProductName);
  await adminPage.getByLabel("Price per Portion (₦)").fill("1800");
  await adminPage.getByRole("button", { name: "Save Product" }).click();
  await expect(adminPage).toHaveURL(/\/admin\/products$/);

  const updatedRow = adminPage.locator("tr", { hasText: updatedProductName });
  await expect(updatedRow).toBeVisible();
  await expect(updatedRow).toContainText("₦1,800 / 1 tuber");
  const productHref = await updatedRow.getByRole("link", { name: updatedProductName }).getAttribute("href");
  expect(productHref).toMatch(/^\/products\/[0-9a-f-]+$/i);

  // Also create a zero-stock product in the same category to verify out-of-stock guard
  await adminPage.goto("/admin/products/new");
  await adminPage.getByLabel("Name").fill(zeroStockName);
  await adminPage.getByLabel("SKU (Optional)").fill(zeroStockSku);
  await adminPage.getByLabel("Category").selectOption(categorySlug);
  await adminPage.getByLabel("Inventory Mode").selectOption("PREPACKED");
  await adminPage.getByLabel("Base Portion Size").fill("1");
  await adminPage.getByLabel("Portion Unit").fill("tuber");
  await adminPage.getByLabel("Price per Portion (₦)").fill("1200");
  await adminPage.getByLabel(/^Initial Stock/).fill("0");
  await adminPage.getByRole("button", { name: "Save Product" }).click();
  await expect(adminPage).toHaveURL(/\/admin\/products$/);
  const zeroRow = adminPage.locator("tr", { hasText: zeroStockName });
  const zeroHref = await zeroRow.getByRole("link", { name: zeroStockName }).getAttribute("href");

  // 5. Shopper browses category, search, flash deals, product detail, and 404
  const shopperContext = await browser.newContext();
  const shopperPage = await shopperContext.newPage();

  // Category filter
  await shopperPage.goto(`/products?category=${categorySlug}`);
  await expect(shopperPage.getByRole("heading", { name: categoryName })).toBeVisible();
  await expect(shopperPage.getByText(updatedProductName)).toBeVisible();
  await expect(shopperPage.getByText(zeroStockName)).toBeVisible();
  await expect(
    shopperPage.getByRole("button", { name: `${zeroStockName} Out of Stock` }),
  ).toBeDisabled();

  // Search results page
  await shopperPage.goto(`/search?q=${encodeURIComponent(updatedProductName)}`);
  await expect(shopperPage.getByText(updatedProductName)).toBeVisible();

  // Flash deals page includes active stocked deal, excludes zero-stock
  await shopperPage.goto("/deals");
  await expect(shopperPage.getByText(updatedProductName)).toBeVisible();
  await expect(shopperPage.getByText(zeroStockName)).toHaveCount(0);

  // Product detail page renders uploaded image and portion pricing
  await shopperPage.goto(productHref!);
  await expect(shopperPage.getByRole("heading", { name: updatedProductName })).toBeVisible();
  await expect(shopperPage.getByText("₦1,800", { exact: true })).toBeVisible();
  await expect(shopperPage.getByText("In Stock (8 packs available)")).toBeVisible();

  // Zero-stock detail page disables add-to-cart
  await shopperPage.goto(zeroHref!);
  await expect(shopperPage.getByText("Out Of Stock", { exact: true })).toBeVisible();
  await expect(shopperPage.getByRole("button", { name: "Out of Stock" })).toBeDisabled();

  // Missing product ID -> 404 not-found view without dummy fallback
  await shopperPage.goto(`/products/${randomUUID()}`);
  await expect(shopperPage.getByRole("heading", { name: "Product not found" })).toBeVisible();

  // 6. Admin deactivates product -> hidden from category/deals and blocked on direct detail
  await adminPage.goto("/admin/products");
  const rowToDeactivate = adminPage.locator("tr", { hasText: updatedProductName });
  await rowToDeactivate.getByRole("button", { name: "Deactivate" }).click();
  await expect(rowToDeactivate).toContainText("Inactive");

  await shopperPage.goto(productHref!);
  await expect(shopperPage.getByText("Currently Unavailable")).toBeVisible();
  await expect(shopperPage.getByRole("button", { name: "Unavailable" })).toBeDisabled();

  await shopperPage.goto("/deals");
  await expect(shopperPage.getByText(updatedProductName)).toHaveCount(0);

  await shopperContext.close();
  await adminContext.close();
});
