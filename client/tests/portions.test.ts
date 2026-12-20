import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calculatePortionSummary,
  formatAvailableStock,
  formatNairaFromKobo,
  getActiveStockWarningLevel,
  getAvailablePortions,
  koboToNairaInput,
  parseNairaInputToKobo,
} from "../src/utils/portions.ts";
import { formatExceptionReason } from "../src/utils/orderStatus.ts";

test("formatNairaFromKobo formats integer kobo amounts into NGN strings", () => {
  assert.equal(formatNairaFromKobo(0), "₦0");
  assert.equal(formatNairaFromKobo(80000), "₦800");
  assert.equal(formatNairaFromKobo(240000), "₦2,400");
  assert.equal(formatNairaFromKobo(80050), "₦800.50");
  assert.equal(formatNairaFromKobo(1250000), "₦12,500");
});

test("parseNairaInputToKobo and koboToNairaInput convert without float drift", () => {
  assert.equal(parseNairaInputToKobo("0"), 0);
  assert.equal(parseNairaInputToKobo("1500"), 150000);
  assert.equal(parseNairaInputToKobo("19.99"), 1999);
  assert.equal(parseNairaInputToKobo("1500.5"), 150050);
  assert.equal(parseNairaInputToKobo("1500.05"), 150005);
  assert.equal(parseNairaInputToKobo("-100"), null);
  assert.equal(parseNairaInputToKobo("19.999"), null);
  assert.equal(parseNairaInputToKobo("abc"), null);
  assert.equal(parseNairaInputToKobo(""), null);

  assert.equal(koboToNairaInput(0), "0");
  assert.equal(koboToNairaInput(150000), "1500");
  assert.equal(koboToNairaInput(1999), "19.99");
  assert.equal(koboToNairaInput(150050), "1500.50");
});

test("E02-REQ-04: calculates bulk portion summary for 3 portions of 500 g rice at ₦800", () => {
  const summary = calculatePortionSummary(
    {
      inventoryMode: "BULK",
      basePortionSize: 500,
      portionUnit: "g",
      priceKobo: 80000,
      price: 800,
    },
    3,
  );

  assert.equal(summary.portions, 3);
  assert.equal(summary.portionsLabel, "3 portions");
  assert.equal(summary.quantityLabel, "1,500 g");
  assert.equal(summary.totalUnits, 1500);
  assert.equal(summary.subtotalKobo, 240000);
  assert.equal(summary.formattedUnitPrice, "₦800");
  assert.equal(summary.formattedSubtotal, "₦2,400");
  assert.equal(summary.basePortionLabel, "500 g");
});

test("E02-REQ-04: calculates prepacked portion summary for 3 portions of 500 g rice at ₦800", () => {
  const summary = calculatePortionSummary(
    {
      inventoryMode: "PREPACKED",
      basePortionSize: 500,
      portionUnit: "g",
      priceKobo: 80000,
      price: 800,
    },
    3,
  );

  assert.equal(summary.portions, 3);
  assert.equal(summary.portionsLabel, "3 portions");
  assert.equal(summary.quantityLabel, "3 packs (500 g each)");
  assert.equal(summary.totalUnits, 3);
  assert.equal(summary.subtotalKobo, 240000);
  assert.equal(summary.formattedUnitPrice, "₦800");
  assert.equal(summary.formattedSubtotal, "₦2,400");
});

test("handles singular portions and available stock labels", () => {
  const singlePack = calculatePortionSummary(
    {
      inventoryMode: "PREPACKED",
      basePortionSize: 500,
      portionUnit: "g",
      priceKobo: 80000,
      price: 800,
    },
    1,
  );
  assert.equal(singlePack.portionsLabel, "1 portion");
  assert.equal(singlePack.quantityLabel, "1 pack (500 g each)");

  assert.equal(
    formatAvailableStock({
      stock: 5000,
      inventoryMode: "BULK",
      portionUnit: "g",
      inventory: { onHand: 5000, reserved: 0, available: 5000, mode: "BULK", unit: "g" },
    }),
    "5,000 g",
  );
  assert.equal(
    formatAvailableStock({
      stock: 10,
      inventoryMode: "PREPACKED",
      portionUnit: "g",
      inventory: { onHand: 10, reserved: 0, available: 10, mode: "PREPACKED", unit: "pack" },
    }),
    "10 packs",
  );
  assert.equal(
    formatAvailableStock({
      stock: 1,
      inventoryMode: "PREPACKED",
      portionUnit: "g",
    }),
    "1 pack",
  );
});

test("E05-REQ-06 & E05-REQ-07: getAvailablePortions and getActiveStockWarningLevel classify BULK, PREPACKED, and inactive products", () => {
  // BULK partial portion (< 1 portion) floors to 0 -> OUT_OF_STOCK
  const bulkPartialOos = {
    isActive: true,
    inventoryMode: "BULK" as const,
    basePortionSize: 500,
    stock: 400,
    inventory: { onHand: 400, reserved: 0, available: 400, mode: "BULK" as const, unit: "g" },
  };
  assert.equal(getAvailablePortions(bulkPartialOos), 0);
  assert.equal(getActiveStockWarningLevel(bulkPartialOos), "OUT_OF_STOCK");

  // BULK exact boundary 5 portions -> LOW_STOCK
  const bulkLow5 = {
    isActive: true,
    inventoryMode: "BULK" as const,
    basePortionSize: 500,
    stock: 2500,
    inventory: { onHand: 2700, reserved: 200, available: 2500, mode: "BULK" as const, unit: "g" },
  };
  assert.equal(getAvailablePortions(bulkLow5), 5);
  assert.equal(getActiveStockWarningLevel(bulkLow5), "LOW_STOCK");

  // BULK 6 portions -> healthy (null)
  const bulkHealthy6 = {
    isActive: true,
    inventoryMode: "BULK" as const,
    basePortionSize: 500,
    stock: 3000,
    inventory: { onHand: 3000, reserved: 0, available: 3000, mode: "BULK" as const, unit: "g" },
  };
  assert.equal(getAvailablePortions(bulkHealthy6), 6);
  assert.equal(getActiveStockWarningLevel(bulkHealthy6), null);

  // PREPACKED with basePortionSize > 1 uses pack count directly
  const prepackedLow = {
    isActive: true,
    inventoryMode: "PREPACKED" as const,
    basePortionSize: 500,
    stock: 5,
    inventory: { onHand: 5, reserved: 0, available: 5, mode: "PREPACKED" as const, unit: "pack" },
  };
  assert.equal(getAvailablePortions(prepackedLow), 5);
  assert.equal(getActiveStockWarningLevel(prepackedLow), "LOW_STOCK");

  // Inactive product is always excluded from warnings
  assert.equal(
    getActiveStockWarningLevel({
      ...bulkPartialOos,
      isActive: false,
    }),
    null,
  );
  assert.equal(
    getActiveStockWarningLevel({
      ...bulkLow5,
      isActive: false,
    }),
    null,
  );
});

test("formatExceptionReason handles known codes, whitespace, prototype keys, and underscore-only strings", () => {
  assert.equal(
    formatExceptionReason("PAID_AFTER_CANCELLATION_REFUND_REVIEW"),
    "Paid After Cancellation (Refund Review)",
  );
  assert.equal(formatExceptionReason("CUSTOM_REVIEW_CODE"), "Custom Review Code");
  assert.equal(formatExceptionReason(null), "Payment Exception");
  assert.equal(formatExceptionReason("   "), "Payment Exception");
  assert.equal(formatExceptionReason("___"), "Payment Exception");
  assert.equal(formatExceptionReason("toString"), "Tostring");
});
