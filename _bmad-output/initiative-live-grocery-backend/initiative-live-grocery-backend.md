---
type: initiative
title: "Connect Live Grocery to a working backend"
risk: high
sources:
  - client/src/App.tsx
  - server/prisma/schema.prisma
  - server/routes/orderRoutes.ts
---

# Live Grocery backend launch

## Outcome

Customers can buy groceries with a card in NGN, staff can manage products and dispatch paid orders, and couriers can complete assigned deliveries.

## Confirmed decisions

These decisions come from the project discussion through December 6, 2026.

| Area | Decision |
| --- | --- |
| Release scope | Card checkout in NGN through Paystack Hosted Checkout. Cash on delivery and additional currencies are deferred. |
| Architecture and stack | One Express and TypeScript backend with one PostgreSQL database, accessed through Prisma. Use Zod DTOs to validate requests and responses at runtime. |
| Access | Fixed Customer, Admin, and Courier roles. Admin-created roles and editable permissions are deferred. |
| Catalog | One product listing can offer multiple purchasable sizes or quantities. Each variant has its own price. |
| Inventory | Support both prepacked stock tracked per variant and bulk stock shared by variants, depending on the product. A bulk sale consumes the amount represented by the selected variant multiplied by the number ordered. |
| Payment | Disable the Pay button during submission. Enforce server-side idempotency and one active payable attempt per order. Verify Paystack payment before releasing the order to fulfillment. |
| Refund approval | A duplicate charge is an exception. An admin must approve any refund before it is submitted. The scope of an in-app refund workflow is deferred. |

## Capabilities

The user approved the epic split and order on December 6, 2026.

| Capability | Epic | Outcome |
| --- | --- | --- |
| CAP-1 | Accounts and saved addresses | Customers sign in and manage their own addresses. Staff and couriers access the actions assigned to their roles. |
| CAP-2 | Catalog and inventory | Admins manage categories, products, images, variants, and stock. Shoppers browse, search, and select real variants. |
| CAP-3 | Checkout and payment | A shopper places a card order in NGN. Retries reuse the checkout, and verified payment moves the order and stock forward once. |
| CAP-4 | Dispatch and delivery | Staff assign paid orders. Couriers update only assigned jobs and verify the handoff. Customers see real order status and tracking. |
| CAP-5 | Admin operations | Staff see real order queues, counts, recent orders, and stock warnings. |

## Done when

- An admin can create a product with variants, and a shopper can purchase the variant they selected at the quoted price.
- Two sizes drawn from a shared bulk balance cannot reserve more than is available. Prepacked variants reserve their own stock.
- A repeated checkout submission or payment confirmation produces one fulfilled order and one stock deduction.
- An admin can assign a paid order, the assigned courier can complete it, and the customer sees the resulting status.
- Customer, admin, and courier actions enforce role and resource ownership.

## Notes

- Open question: Confirm the inventory tables and reservation rules, including bulk measurement units, hold expiry, and how to handle a late successful charge after stock is released.
- Open question: Confirm whether accounts can hold multiple fixed roles and how admin and courier accounts are provisioned.
- Open question: Agree on the full Prisma table and constraint map and the API contracts, including permissions, DTOs, webhook processing, and error responses.
- Open question: Decide the first-release scope for reviews, newsletters, and marketing emails currently visible in the client.
- Unknown: Local server type checking passed during the audit, but database-backed workflows and external integrations were unverified. The client production build failed.
- Decision: Review architecture details, tables, and endpoints together before implementation. Approve the epic split, then refine stories with dependencies and verifiable acceptance criteria.
