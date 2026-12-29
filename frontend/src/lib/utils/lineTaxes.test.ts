import { describe, expect, test } from "bun:test";
import {
  defaultLineTaxPercent,
  defaultTaxRate,
  lineTaxes,
  lineTaxPercent,
  newDocumentTaxDefaults,
  productPriceParts,
  taxModeOf,
  taxRatesOf,
} from "./lineTaxes";

describe("lineTaxes", () => {
  test("per-line mode sends the line's percent", () => {
    expect(lineTaxes("line", 20)).toEqual([{ percent: 20 }]);
    expect(lineTaxes("line", "7.5")).toEqual([{ percent: 7.5 }]);
  });

  test("no taxes in invoice mode or for a 0% line", () => {
    expect(lineTaxes("invoice", 20)).toBeUndefined();
    expect(lineTaxes("line", 0)).toBeUndefined();
    expect(lineTaxes("line", "")).toBeUndefined();
  });
});

describe("taxModeOf", () => {
  test("a saved invoice with line taxes opens in per-line mode", () => {
    expect(taxModeOf([{ taxes: [] }, { taxes: [{ percent: 10 }] }])).toBe(
      "line",
    );
  });

  test("otherwise invoice mode", () => {
    expect(taxModeOf([{ taxes: [] }, {}])).toBe("invoice");
    expect(taxModeOf(undefined)).toBe("invoice");
  });
});

describe("taxRatesOf", () => {
  test("returns distinct rates from line taxes", () => {
    expect(
      taxRatesOf(
        [
          { taxes: [{ percent: 20 }] },
          { taxes: [{ percent: "7.5" }, { percent: 20 }] },
        ],
        0,
      ),
    ).toEqual([20, 7.5]);
  });

  test("falls back to the invoice rate when there are no line taxes", () => {
    expect(taxRatesOf([{ taxes: [] }], 19)).toEqual([19]);
    expect(taxRatesOf(undefined, "7.5")).toEqual([7.5]);
    expect(taxRatesOf(undefined, undefined)).toEqual([]);
  });
});

describe("lineTaxPercent", () => {
  test("takes the percent from the saved line taxes", () => {
    expect(lineTaxPercent({ taxes: [{ percent: 20 }] })).toBe(20);
    expect(lineTaxPercent({ taxes: [{ percent: 5 }, { percent: 2.5 }] })).toBe(
      7.5,
    );
  });

  test("keeps the editor's own value for a line without taxes", () => {
    expect(lineTaxPercent({ taxPercent: 0 })).toBe(0);
    expect(lineTaxPercent({ taxPercent: 12 })).toBe(12);
  });
});

describe("newDocumentTaxDefaults", () => {
  test("uses the tax defaults from settings", () => {
    expect(
      newDocumentTaxDefaults({
        defaultTaxMode: "line",
        defaultTaxRate: "19",
        defaultPricesIncludeTax: "true",
        defaultRoundingMode: "total",
      }),
    ).toEqual({
      taxMode: "line" as const,
      taxRate: 19,
      pricesIncludeTax: "true",
      roundingMode: "total",
    });
  });

  test("falls back to invoice mode, 0%, net prices and line rounding", () => {
    const fallback = {
      taxMode: "invoice" as const,
      taxRate: 0,
      pricesIncludeTax: "false",
      roundingMode: "line",
    };
    expect(newDocumentTaxDefaults({})).toEqual(fallback);
    expect(newDocumentTaxDefaults(undefined)).toEqual(fallback);
    expect(
      newDocumentTaxDefaults({
        defaultTaxMode: "bogus",
        defaultTaxRate: "abc",
      }),
    ).toEqual(fallback);
  });
});

describe("defaultTaxRate", () => {
  test("parses the stored setting", () => {
    expect(defaultTaxRate({ defaultTaxRate: "7.5" })).toBe(7.5);
    expect(defaultTaxRate({ defaultTaxRate: "7,5" })).toBe(7.5);
    expect(defaultTaxRate({ defaultTaxRate: "" })).toBe(0);
    expect(defaultTaxRate({ defaultTaxRate: "-3" })).toBe(0);
  });
});

describe("defaultLineTaxPercent", () => {
  const products = [
    { id: "wood", taxDefinitionId: "reduced" },
    { id: "work", taxDefinitionId: null },
  ];
  const taxDefinitions = [{ id: "reduced", percent: 7 }];

  test("uses the product's tax definition", () => {
    expect(
      defaultLineTaxPercent(
        { productId: "wood" },
        products,
        taxDefinitions,
        19,
      ),
    ).toBe(7);
  });

  test("falls back to the default rate", () => {
    expect(
      defaultLineTaxPercent(
        { productId: "work" },
        products,
        taxDefinitions,
        19,
      ),
    ).toBe(19);
    expect(
      defaultLineTaxPercent({ productId: "" }, products, taxDefinitions, 19),
    ).toBe(19);
    expect(defaultLineTaxPercent({}, products, taxDefinitions, 0)).toBe(0);
  });
});

describe("productPriceParts", () => {
  const taxDefinitions = [{ id: "reduced", percent: 7 }];
  const gross = { defaultTaxRate: "19", defaultPricesIncludeTax: "true" };

  test("takes the tax out of a price that includes it", () => {
    const parts = productPriceParts({ id: "a" }, 119, taxDefinitions, gross);
    expect(parts.net).toBeCloseTo(100);
    expect(parts.tax).toBeCloseTo(19);
    expect(parts.rate).toBe(19);
  });

  test("uses the product's tax definition before the default rate", () => {
    const parts = productPriceParts(
      { id: "a", taxDefinitionId: "reduced" },
      107,
      taxDefinitions,
      gross,
    );
    expect(parts.net).toBeCloseTo(100);
    expect(parts.tax).toBeCloseTo(7);
    expect(parts.rate).toBe(7);
  });

  test("keeps a price that does not include tax", () => {
    const parts = productPriceParts({ id: "a" }, 100, taxDefinitions, {
      defaultTaxRate: "19",
      defaultPricesIncludeTax: "false",
    });
    expect(parts.net).toBe(100);
    expect(parts.tax).toBeCloseTo(19);
  });

  test("has no tax without a rate", () => {
    expect(productPriceParts({ id: "a" }, 50, [], {})).toEqual({
      net: 50,
      tax: 0,
      rate: 0,
    });
  });
});
