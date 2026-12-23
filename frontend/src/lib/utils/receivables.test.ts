import { describe, expect, test } from "bun:test";
import { dashboardByCurrency } from "./dashboardCurrency";
import {
  localDate,
  receivablesByCurrency,
  type ReceivableInvoice,
} from "./receivables";

const TODAY = "2026-12-16";

let id = 0;
function doc(
  status: string,
  total: number,
  dueDate?: string,
  extra: Partial<ReceivableInvoice> = {},
): ReceivableInvoice {
  return {
    id: `doc-${++id}`,
    currency: "EUR",
    status,
    total,
    // The API sends due dates as UTC midnight
    dueDate: dueDate && `${dueDate}T00:00:00.000Z`,
    ...extra,
  };
}
const creditNote = (
  status: string,
  total: number,
  creditedInvoiceId?: string,
  extra: Partial<ReceivableInvoice> = {},
) =>
  doc(status, total, undefined, {
    documentType: "credit_note",
    creditedInvoiceId,
    ...extra,
  });

const ages = (invoices: ReceivableInvoice[]) =>
  receivablesByCurrency(invoices, TODAY);

describe("receivablesByCurrency", () => {
  test("puts each open invoice in the band of its days late", () => {
    const [eur, ...rest] = ages([
      doc("sent", 1, "2026-12-17"), // due tomorrow
      doc("sent", 2, "2026-12-16"), // due today
      doc("overdue", 4, "2026-12-15"), // 1 day
      doc("overdue", 8, "2026-11-16"), // 30 days
      doc("overdue", 16, "2026-11-15"), // 31 days
      doc("overdue", 32, "2026-10-17"), // 60 days
      doc("overdue", 64, "2026-10-16"), // 61 days
      doc("overdue", 128, "2026-09-17"), // 90 days
      doc("overdue", 256, "2026-09-16"), // 91 days
      doc("sent", 512), // no due date
    ]);
    expect(rest).toEqual([]);
    expect(eur).toMatchObject({
      currency: "EUR",
      notDue: 3,
      late: [12, 48, 192, 256],
      noDueDate: 512,
      unappliedCredit: 0,
      outstanding: 1023,
    });
  });

  test("the backend decides whether an invoice is late", () => {
    const [eur] = ages([
      doc("sent", 10, "2026-12-15"),
      doc("overdue", 20, "2026-12-16"),
    ]);
    expect(eur.notDue).toBe(10);
    expect(eur.late).toEqual([20, 0, 0, 0]);
  });

  test("an invoice without a due date is never late", () => {
    const [eur] = ages([doc("overdue", 10)]);
    expect(eur.noDueDate).toBe(10);
    expect(eur.late).toEqual([0, 0, 0, 0]);
    expect(eur.customers).toEqual([]);
  });

  test("only issued, unpaid documents count", () => {
    const due = "2026-11-01";
    expect(
      ages([
        doc("draft", 1, due),
        doc("paid", 2, due),
        doc("complete", 4, due),
        doc("voided", 8, due),
        creditNote("draft", 16),
        creditNote("paid", 32),
      ]),
    ).toEqual([]);
  });

  test("currencies are kept apart, the one with the most invoices first", () => {
    const rows = ages([
      doc("overdue", 5000, "2026-12-01", { currency: "JPY" }),
      doc("overdue", 100, "2026-12-01"),
      doc("sent", 50, "2026-12-31", { currency: "eur" }),
    ]);
    expect(rows.map((r) => [r.currency, r.notDue, r.late[0]])).toEqual([
      ["EUR", 50, 100],
      ["JPY", 0, 5000],
    ]);
  });
});

describe("credit notes", () => {
  test("lower the open invoice they credit", () => {
    const late = doc("overdue", 300, "2026-11-01"); // 45 days
    const [eur] = ages([late, creditNote("sent", 120, late.id)]);
    expect(eur.late).toEqual([0, 180, 0, 0]);
    expect(eur.unappliedCredit).toBe(0);
    expect(eur.outstanding).toBe(180);
  });

  test("the part above the invoice is unapplied credit", () => {
    const late = doc("overdue", 100, "2026-12-01");
    const other = doc("sent", 500, "2026-12-31");
    const [eur] = ages([
      creditNote("sent", 80, late.id),
      creditNote("sent", 50, late.id),
      late,
      other,
    ]);
    expect(eur.late).toEqual([0, 0, 0, 0]);
    expect(eur.notDue).toBe(500);
    expect(eur.unappliedCredit).toBe(-30);
    expect(eur.outstanding).toBe(470);
  });

  test("for a paid invoice or without a link are unapplied credit", () => {
    const paid = doc("paid", 100, "2026-12-01");
    const [eur] = ages([
      paid,
      doc("sent", 200, "2026-12-31"),
      creditNote("sent", 40, paid.id),
      creditNote("sent", 5),
    ]);
    expect(eur.notDue).toBe(200);
    expect(eur.unappliedCredit).toBe(-45);
    expect(eur.outstanding).toBe(155);
  });

  test("never lower an invoice in another currency", () => {
    const eur = doc("sent", 100, "2026-12-31");
    const rows = ages([
      eur,
      creditNote("sent", 30, eur.id, { currency: "USD" }),
    ]);
    expect(rows.map((r) => [r.currency, r.notDue, r.unappliedCredit])).toEqual([
      ["EUR", 100, 0],
      ["USD", 0, -30],
    ]);
  });

  test("a fully credited invoice leaves nothing to show", () => {
    const late = doc("overdue", 0.3, "2026-12-01");
    expect(
      ages([
        late,
        creditNote("sent", 0.1, late.id),
        creditNote("sent", 0.2, late.id),
      ]),
    ).toEqual([]);
  });
});

describe("overdue customers", () => {
  const of = (name: string) => ({ customerId: name, customer: { name } });

  test("are listed per currency, the largest overdue amount first", () => {
    const b = doc("overdue", 100, "2026-12-01", of("B"));
    const rows = ages([
      doc("overdue", 30, "2026-12-01", of("A")),
      doc("overdue", 40, "2026-08-01", of("A")),
      doc("sent", 900, "2026-12-31", of("A")),
      b,
      creditNote("sent", 45, b.id, of("B")),
      doc("overdue", 7000, "2026-12-01", { ...of("B"), currency: "JPY" }),
    ]);
    expect(rows.map((r) => [r.currency, r.customers])).toEqual([
      [
        "EUR",
        [
          { id: "A", name: "A", total: 70 },
          { id: "B", name: "B", total: 55 },
        ],
      ],
      ["JPY", [{ id: "B", name: "B", total: 7000 }]],
    ]);
  });

  test("are at most five", () => {
    const [eur] = ages(
      [1, 2, 3, 4, 5, 6].map((n) =>
        doc("overdue", n, "2026-12-01", of(`C${n}`)),
      ),
    );
    expect(eur.customers.map((c) => c.total)).toEqual([6, 5, 4, 3, 2]);
  });
});

test("adds up to the dashboard's Outstanding for all time, per currency", () => {
  const late = doc("overdue", 1190.5, "2026-10-01");
  const paid = doc("paid", 800, "2026-10-01");
  const dong = doc("overdue", 90000, "2026-05-01", { currency: "JPY" });
  const invoices = [
    late,
    paid,
    dong,
    doc("sent", 250.25, "2026-12-31"),
    doc("sent", 99.99),
    doc("draft", 5000, "2026-10-01"),
    doc("voided", 700, "2026-10-01"),
    creditNote("sent", 190.5, late.id),
    creditNote("sent", 60, paid.id),
    creditNote("paid", 25, late.id),
    creditNote("sent", 100000, dong.id, { currency: "JPY" }),
  ];
  // EUR 1190.50 + 250.25 + 99.99 - 190.50 - 60; JPY 90000 - 100000
  const expected = { EUR: 1290.24, JPY: -10000 };

  const rows = ages(invoices);
  const { money } = dashboardByCurrency(invoices, null, null, "EUR");
  expect(rows.length).toBe(2);
  for (const r of rows) {
    const want = expected[r.currency as keyof typeof expected];
    const sum =
      r.notDue +
      r.late.reduce((s, n) => s + n, 0) +
      r.noDueDate +
      r.unappliedCredit;
    expect(sum).toBeCloseTo(want, 6);
    expect(r.outstanding).toBeCloseTo(want, 6);
    expect(
      money.find((m) => m.currency === r.currency)?.outstanding,
    ).toBeCloseTo(want, 6);
  }
});

test("localDate gives the calendar date", () => {
  expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  expect(localDate(new Date(2026, 11, 16, 0, 0))).toBe("2026-12-16");
});
