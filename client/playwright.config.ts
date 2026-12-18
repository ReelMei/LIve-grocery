import { randomUUID } from "node:crypto"
import { defineConfig } from "@playwright/test"

const databaseUrl = process.env.TEST_DATABASE_URL
if (!databaseUrl) throw new Error("Set TEST_DATABASE_URL to a disposable migrated PostgreSQL database")

export default defineConfig({
  workers: 1,
  use: { baseURL: "http://127.0.0.1:15173", channel: process.env.PLAYWRIGHT_CHANNEL },
  webServer: [
    {
      command: "npm start",
      cwd: "../server",
      url: "http://127.0.0.1:17000",
      env: {
        DATABASE_URL: databaseUrl,
        JWT_SECRET: randomUUID(),
        PORT: "17000",
        CLIENT_URL: "http://127.0.0.1:15173",
        PAYSTACK_BASE_URL: process.env.PAYSTACK_BASE_URL ?? "http://127.0.0.1:17099",
        PAYSTACK_SECRET_KEY: process.env.PAYSTACK_SECRET_KEY ?? "sk_test_playwright_checkout_secret",
        ADMIN_EMAILS: process.env.ADMIN_EMAILS ?? "playwright-admin@example.com",
      },
    },
    {
      command: "npm run dev -- --host 127.0.0.1 --port 15173 --strictPort --bypass-lock",
      url: "http://127.0.0.1:15173",
      env: { VITE_API_BASE_URL: "http://127.0.0.1:17000/api" },
    },
  ],
})
