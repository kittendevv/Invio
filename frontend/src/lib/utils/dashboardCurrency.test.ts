import { describe, expect, test } from "bun:test";
import type { StatsInvoice } from "../dashboardStats";
import { dashboardByCurrency, invoiceCurrency } from "./dashboardCurrency";

let id = 0;
function invoice(
  currency: string | null | undefined,
  status: string,
  total: number,
  extra: Partial<StatsInvoice> = {},
): StatsInvoice {
  return {
    id: String(++id),
    issueDate: "2026-12-01",
    currency,
    status,
    total,
    ...extra,
  };
}

const berlin = {
  customerId: "a",
  customer: { name: "Berlin GmbH", countryCode: "DE" },
};
const tokyo = {
  customerId: "b",
  customer: { name: "Tokyo KK", countryCode: "JP" },
};

const mixed = [
  invoice("EUR", "paid", 1000, {
    ...berlin,
    issueDate: "2026-10-05",
    items: [{ productId: "p1", name: "Audit", quantity: 1, lineTotal: 1000 }],
  }),
  invoice("JPY", "paid", 100000, {
    ...tokyo,
    issueDate: "2026-11-10",
    items: [
      { productId: "p2", name: "Workshop", quantity: 2, lineTotal: 100000 },
    ],
  }),
  invoice("EUR", "sent", 500, {
    ...berlin,
    issueDate: "2026-12-04",
    items: [{ productId: "p1", name: "Audit", quantity: 1, lineTotal: 500 }],
  }),
];

const EUR = { currency: "EUR", billed: 1500, paid: 1000, outstanding: 500 };
const JPY = { currency: "JPY", billed: 100000, paid: 100000, outstanding: 0 };

describe("dashboardByCurrency money", () => {
  const money = (invoices: StatsInvoice[], fallback = "USD") =>
    dashboardByCurrency(invoices, null, null, fallback).money;

  test("amounts in different currencies are not added up", () => {
    expect(money(mixed)).toEqual([EUR, JPY]);
  });

  test("one currency gives one entry", () => {
    expect(money(mixed.filter((i) => i.currency === "EUR"))).toEqual([EUR]);
  });

  test("credit notes lower the amounts of their own currency", () => {
    const creditNote = { documentType: "credit_note" };
    expect(
      money([
        ...mixed,
        invoice("EUR", "sent", 200, creditNote),
        invoice("JPY", "paid", 30000, creditNote),
      ]),
    ).toEqual([
      { currency: "EUR", billed: 1300, paid: 1000, outstanding: 300 },
      { currency: "JPY", billed: 70000, paid: 70000, outstanding: 0 },
    ]);
  });

  test("drafts and voided invoices add neither amounts nor a currency", () => {
    expect(
      money([
        ...mixed,
        invoice("EUR", "draft", 70),
        invoice("JPY", "voided", 80),
        invoice("GBP", "draft", 90),
        invoice("CHF", "voided", 60),
      ]),
    ).toEqual([EUR, JPY]);
  });

  test("invoices without a currency count as USD", () => {
    expect(
      money([
        ...mixed,
        invoice("", "sent", 10),
        invoice(null, "sent", 20),
        invoice(undefined, "paid", 30),
        invoice("USD", "paid", 40),
      ]),
    ).toEqual([
      { currency: "USD", billed: 100, paid: 70, outstanding: 30 },
      EUR,
      JPY,
    ]);
  });

  test("the currency with the most invoices comes first, ties by code", () => {
    const order = (invoices: StatsInvoice[]) =>
      money(invoices).map((m) => m.currency);
    expect(
      order([
        invoice("JPY", "paid", 100000),
        invoice("USD", "paid", 1),
        invoice("USD", "sent", 1),
      ]),
    ).toEqual(["USD", "JPY"]);
    expect(
      order([
        invoice("USD", "paid", 1),
        invoice("EUR", "paid", 1),
        invoice("CHF", "paid", 1),
      ]),
    ).toEqual(["CHF", "EUR", "USD"]);
  });

  test("drafts and credit notes don't change the order", () => {
    const creditNote = { documentType: "credit_note" };
    const invoices = [
      invoice("USD", "paid", 9),
      invoice("USD", "sent", 1, creditNote),
      invoice("USD", "sent", 1, creditNote),
      invoice("USD", "draft", 1),
      invoice("EUR", "paid", 1),
      invoice("EUR", "paid", 1),
    ];
    expect(money(invoices).map((m) => m.currency)).toEqual(["EUR", "USD"]);
  });

  test("nothing issued gives zeros in the fallback currency", () => {
    const zero = [{ currency: "EUR", billed: 0, paid: 0, outstanding: 0 }];
    expect(money([], "EUR")).toEqual(zero);
    expect(money([invoice("EUR", "draft", 50)], "EUR")).toEqual(zero);
  });
});

describe("dashboardByCurrency sales", () => {
  test("starts with the first currency", () => {
    const { currency, sales } = dashboardByCurrency(mixed, 2026, null, "USD");
    expect(currency).toBe("EUR");
    expect(sales.total).toBe(1500);
    expect(sales.monthly.map((m) => m.total)).toEqual([
      0, 0, 0, 0, 0, 0, 0, 0, 0, 1000, 0, 500,
    ]);
    expect(sales.countries).toEqual([{ code: "DE", total: 1500, count: 2 }]);
    expect(sales.customers).toEqual([
      { id: "a", name: "Berlin GmbH", total: 1500, count: 2 },
    ]);
    expect(sales.products).toEqual([
      { id: "p1", name: "Audit", quantity: 2, total: 1500, count: 2 },
    ]);
  });

  test("covers only the selected currency", () => {
    const { currency, sales, money } = dashboardByCurrency(
      mixed,
      2026,
      "JPY",
      "USD",
    );
    expect(currency).toBe("JPY");
    expect(sales.total).toBe(100000);
    expect(sales.monthly.map((m) => m.total)).toEqual([
      0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 100000, 0,
    ]);
    expect(sales.countries).toEqual([{ code: "JP", total: 100000, count: 1 }]);
    expect(sales.customers).toEqual([
      { id: "b", name: "Tokyo KK", total: 100000, count: 1 },
    ]);
    expect(sales.products).toEqual([
      { id: "p2", name: "Workshop", quantity: 2, total: 100000, count: 1 },
    ]);
    expect(sales.weekdays).toEqual([{ day: 1, total: 100000, count: 1 }]);
    expect(money).toEqual([EUR, JPY]);
  });

  test("a currency without issued invoices falls back to the first", () => {
    const { currency, sales } = dashboardByCurrency(mixed, null, "GBP", "USD");
    expect(currency).toBe("EUR");
    expect(sales.total).toBe(1500);
  });
});

describe("invoiceCurrency", () => {
  test("codes are compared without case and spaces", () => {
    expect(invoiceCurrency({ currency: " eur " })).toBe("EUR");
  });

  test("other text is kept as written", () => {
    expect(invoiceCurrency({ currency: "Kč" })).toBe("Kč");
  });

  test("a missing currency is USD, as in the invoice list", () => {
    expect(invoiceCurrency({ currency: " " })).toBe("USD");
    expect(invoiceCurrency(undefined)).toBe("USD");
  });
});
