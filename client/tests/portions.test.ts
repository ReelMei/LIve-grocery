import assert from "node:assert/strict";
import { test } from "node:test";
import {
  calculatePortionSummary,
  formatAvailableStock,
  formatNairaFromKobo,
  koboToNairaInput,
  parseNairaInputToKobo,
} from "../src/utils/portions.ts";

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
