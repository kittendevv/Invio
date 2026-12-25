import { describe, expect, test } from "bun:test";
import {
  discountFields,
  documentTotals,
  savedDiscount,
} from "./documentTotals";

// The totals of more cases are compared with the backend in
// backend/src/controllers/editor_totals_test.ts.

const options = {
  taxMode: "invoice",
  taxRate: 19,
  pricesIncludeTax: false,
  roundingMode: "line",
  discountPercentage: 0,
  discountAmount: 0,
};

describe("documentTotals", () => {
  const items = [{ quantity: 1, unitPrice: 1000, taxPercent: 0 }];

  test("takes the discount off before tax", () => {
    expect(
      documentTotals(items, { ...options, discountPercentage: 10 }),
    ).toEqual({
      subtotal: 1000,
      discountAmount: 100,
      taxAmount: 171,
      total: 1071,
    });
    expect(
      documentTotals(items, { ...options, discountAmount: 50 }).total,
    ).toBe(1130.5);
  });

  test("a percentage wins over an amount", () => {
    expect(
      documentTotals(items, {
        ...options,
        discountPercentage: 10,
        discountAmount: 50,
      }).discountAmount,
    ).toBe(100);
  });

  test("empty number fields count as 0", () => {
    expect(
      documentTotals([...items, { quantity: null, unitPrice: null }], {
        ...options,
        taxRate: null,
      }).total,
    ).toBe(1000);
  });
});

describe("savedDiscount", () => {
  test("a new document has no discount", () => {
    expect(savedDiscount(null)).toEqual({ type: "percentage", value: 0 });
  });

  test("a percentage is shown as such, not as its amount", () => {
    expect(
      savedDiscount({ discountPercentage: 10, discountAmount: 100 }),
    ).toEqual({ type: "percentage", value: 10 });
  });

  test("otherwise the fixed amount", () => {
    expect(
      savedDiscount({ discountPercentage: 0, discountAmount: 50 }),
    ).toEqual({ type: "amount", value: 50 });
  });
});

describe("discountFields", () => {
  test("always sends both fields, so the other one is cleared", () => {
    expect(discountFields("percentage", 10)).toEqual({
      discountPercentage: 10,
      discountAmount: 0,
    });
    expect(discountFields("amount", "50")).toEqual({
      discountPercentage: 0,
      discountAmount: 50,
    });
    expect(discountFields("amount", null)).toEqual({
      discountPercentage: 0,
      discountAmount: 0,
    });
  });

  test("keeps values the save shortcut lets through within range", () => {
    expect(discountFields("percentage", 150).discountPercentage).toBe(100);
    expect(discountFields("percentage", -5).discountPercentage).toBe(0);
    expect(discountFields("amount", -5).discountAmount).toBe(0);
    expect(discountFields("amount", 10.006).discountAmount).toBe(10.01);
  });
});
