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
const productName = `Ofada Rice ${runId}`;
const productSku = `RICE-BULK-${runId}`;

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
      `import { prisma } from "./config/prisma.ts";
       (async () => {
         await prisma.product.deleteMany({ where: { sku: ${JSON.stringify(productSku)} } });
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

test("admin creates 500 g bulk rice at ₦800, stocks 5,000 g, and shopper sees 3 portions, 1,500 g, and ₦2,400 in cart", async ({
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

  // 2. Admin creates 500 g bulk product at ₦800 with 0 initial stock
  await adminPage.goto("/admin/products/new");
  await adminPage.getByLabel("Name").fill(productName);
  await adminPage.getByLabel("SKU (Optional)").fill(productSku);
  await adminPage.getByLabel("Inventory Mode").selectOption("BULK");
  await adminPage.getByLabel("Base Portion Size").fill("500");
  await adminPage.getByLabel("Portion Unit").selectOption("g");
  await adminPage.getByLabel("Price per Portion (₦)").fill("800");
  await adminPage.getByLabel(/^Initial Stock/).fill("0");
  await adminPage.getByLabel("Description").fill("Freshly milled local rice");
  await adminPage.getByRole("button", { name: "Save Product" }).click();

  await expect(adminPage).toHaveURL(/\/admin\/products$/);
  const row = adminPage.locator("tr", { hasText: productName });
  await expect(row).toBeVisible();
  await expect(row).toContainText("₦800 / 500 g");
  await expect(row).toContainText("Out of stock");

  // 3. Admin stocks 5,000 g
  await row.getByRole("button", { name: "Adjust Stock" }).click();
  const dialog = adminPage.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Adjustment Mode").selectOption("SET");
  await dialog.getByLabel(/^Quantity/).fill("5000");
  await dialog.getByLabel("Reason").fill("Initial warehouse restock");
  await dialog.getByRole("button", { name: "Save Stock" }).click();
  await expect(dialog).toBeHidden();

  await expect(row).toContainText("5,000 g in stock");

  // Extract the product detail href for the shopper
  const productHref = await row.getByRole("link", { name: productName }).getAttribute("href");
  expect(productHref).toMatch(/^\/products\/[0-9a-f-]+$/i);
  await adminContext.close();

  // 4. Shopper opens product page, adds to cart, and sets 3 portions
  const shopperContext = await browser.newContext();
  const shopperPage = await shopperContext.newPage();
  await shopperPage.goto(productHref!);

  await expect(shopperPage.getByRole("heading", { name: productName })).toBeVisible();
  await expect(shopperPage.getByText("In Stock (5,000 g available)")).toBeVisible();

  await shopperPage.getByRole("button", { name: "Add to Cart" }).click();

  const cart = shopperPage.getByRole("complementary", { name: "Shopping Cart" });
  await expect(cart).toBeVisible();

  const increaseBtn = cart.getByRole("button", {
    name: `Increase portions for ${productName}`,
  });
  await increaseBtn.click();
  await increaseBtn.click();

  await expect(cart).toContainText("3 portions");
  await expect(cart).toContainText("1,500 g");
  await expect(cart.getByTestId("cart-subtotal")).toHaveText("₦2,400");

  await shopperContext.close();
});
