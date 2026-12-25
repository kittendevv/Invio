import { closeDatabase, initDatabase } from "../database/init.ts";
import { createCustomer } from "./customers.ts";
import { createInvoice, getInvoiceById, updateInvoice } from "./invoices.ts";
import {
  discountFields,
  type DiscountType,
  documentTotals,
  savedDiscount,
} from "../../../frontend/src/lib/utils/documentTotals.ts";
import { lineTaxes } from "../../../frontend/src/lib/utils/lineTaxes.ts";

// The editor calculates its live total in the frontend. It must be the total
// that is saved, so both are compared here with amounts worked out by hand.

function assertEquals(actual: unknown, expected: unknown, name: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    throw new Error(`${name}: expected ${e}, received ${a}`);
  }
}

const dir = Deno.makeTempDirSync({ prefix: "invio-test-" });
Deno.env.set("DATABASE_PATH", `${dir}/invio.db`);
await initDatabase();
globalThis.addEventListener("unload", () => {
  closeDatabase();
  Deno.removeSync(dir, { recursive: true });
});
const customer = createCustomer({ name: "Test Customer" });

type Case = {
  name: string;
  /** [quantity, unit price, tax percent of the line] */
  lines: [number, number, number?][];
  discount: [DiscountType, unknown];
  taxRate?: number;
  taxMode?: "line";
  roundingMode?: "total";
  pricesIncludeTax?: true;
  /** Subtotal, discount, tax, total */
  expected: [number, number, number, number];
};

const third: Case["lines"] = [[1, 33.33], [1, 33.33], [1, 33.34]];

const cases: Case[] = [
  {
    name: "percentage",
    lines: [[1, 1000]],
    discount: ["percentage", 10],
    taxRate: 19,
    expected: [1000, 100, 171, 1071],
  },
  {
    name: "fixed amount",
    lines: [[1, 1000]],
    discount: ["amount", 50],
    taxRate: 19,
    expected: [1000, 50, 180.5, 1130.5],
  },
  {
    name: "no tax",
    lines: [[2, 100]],
    discount: ["percentage", 25],
    expected: [200, 50, 0, 150],
  },
  {
    name: "tax per line",
    lines: [[1, 100, 20], [1, 100, 10]],
    discount: ["percentage", 10],
    taxMode: "line",
    expected: [200, 20, 27, 207],
  },
  {
    name: "tax per line, one line without tax",
    lines: [[1, 100, 20], [1, 100, 0]],
    discount: ["amount", 20],
    taxMode: "line",
    expected: [200, 20, 18, 198],
  },
  {
    name: "tax per line, prices including tax",
    lines: [[1, 120, 20], [1, 110, 10]],
    discount: ["percentage", 10],
    taxMode: "line",
    pricesIncludeTax: true,
    expected: [230, 23, 27, 207],
  },
  {
    name: "tax per line without any tax ignores the invoice rate",
    lines: [[1, 100, 0]],
    discount: ["percentage", 10],
    taxRate: 19,
    taxMode: "line",
    expected: [100, 10, 0, 90],
  },
  {
    name: "prices including tax",
    lines: [[1, 119]],
    discount: ["percentage", 10],
    taxRate: 19,
    pricesIncludeTax: true,
    expected: [119, 11.9, 17.1, 107.1],
  },
  {
    name: "rounding per line",
    lines: third,
    discount: ["percentage", 15],
    taxRate: 19,
    expected: [100, 15, 16.14, 101.14],
  },
  {
    name: "rounding on the total",
    lines: third,
    discount: ["percentage", 15],
    taxRate: 19,
    roundingMode: "total",
    expected: [100, 15, 16.15, 101.15],
  },
  {
    name: "rounding on the total, prices including tax",
    lines: [[1, 119]],
    discount: ["percentage", 10],
    taxRate: 19,
    roundingMode: "total",
    pricesIncludeTax: true,
    expected: [119, 11.9, 17.1, 107.1],
  },
  {
    name: "the last line takes the rest of the discount",
    lines: third,
    discount: ["amount", 10],
    expected: [100, 10, 0, 90],
  },
  {
    name: "a rate left on a line is not used with an invoice rate",
    lines: [[1, 100, 7]],
    discount: ["percentage", 10],
    taxRate: 19,
    expected: [100, 10, 17.1, 107.1],
  },
  {
    name: "negative line",
    lines: [[1, 100], [1, -30]],
    discount: ["percentage", 10],
    taxRate: 19,
    expected: [70, 7, 11.97, 74.97],
  },
  {
    name: "negative subtotal takes no discount",
    lines: [[1, 100], [1, -300]],
    discount: ["amount", 50],
    taxRate: 19,
    expected: [-200, 0, -38, -238],
  },
  {
    name: "fixed amount above the subtotal",
    lines: [[3, 100]],
    discount: ["amount", 500],
    taxRate: 19,
    expected: [300, 300, 0, 0],
  },
  {
    name: "percentage above 100",
    lines: [[1, 100]],
    discount: ["percentage", 150],
    taxRate: 19,
    expected: [100, 100, 0, 0],
  },
  {
    name: "zero",
    lines: [[1, 100]],
    discount: ["amount", 0],
    taxRate: 19,
    expected: [100, 0, 19, 119],
  },
  {
    name: "empty",
    lines: [[1, 100]],
    discount: ["percentage", null],
    taxRate: 19,
    expected: [100, 0, 19, 119],
  },
];

/** The amounts shown and the fields sent, as in InvoiceEditor.svelte. */
function editor(c: Case, [type, value]: [DiscountType, unknown]) {
  const taxMode = c.taxMode ?? "invoice";
  const options = {
    taxRate: c.taxRate ?? 0,
    pricesIncludeTax: c.pricesIncludeTax ?? false,
    roundingMode: c.roundingMode ?? ("line" as const),
    ...discountFields(type, value),
  };
  return {
    shown: documentTotals(
      c.lines.map(([quantity, unitPrice, taxPercent]) => ({
        quantity,
        unitPrice,
        taxPercent,
      })),
      { ...options, taxMode },
    ),
    payload: {
      ...options,
      customerId: customer.id,
      taxRate: taxMode === "line" ? 0 : options.taxRate,
      items: c.lines.map(([quantity, unitPrice, taxPercent]) => ({
        description: "Line",
        quantity,
        unitPrice,
        taxes: lineTaxes(taxMode, taxPercent),
      })),
    },
  };
}

function saved(id: string) {
  const invoice = getInvoiceById(id);
  if (!invoice) throw new Error("getInvoiceById returned null");
  const { subtotal, discountAmount, taxAmount, total } = invoice;
  return {
    invoice,
    totals: { subtotal, discountAmount, taxAmount, total },
  };
}

for (const c of cases) {
  Deno.test(`the editor shows the total that is saved: ${c.name}`, async () => {
    const { shown, payload } = editor(c, c.discount);
    assertEquals(Object.values(shown), c.expected, "shown");

    const { id } = createInvoice(payload);
    assertEquals(saved(id).totals, shown, "saved");

    // Opened in the editor and saved again without a change
    const { type, value } = savedDiscount(saved(id).invoice);
    const reopened = editor(c, [type, value]);
    assertEquals(reopened.shown, shown, "shown when reopened");
    await updateInvoice(id, reopened.payload);
    assertEquals(saved(id).totals, shown, "saved again");
  });
}

Deno.test("a saved discount can be switched and removed", async () => {
  const c = cases[0];
  const { id } = createInvoice(editor(c, ["percentage", 10]).payload);
  const fields = () => {
    const { discountPercentage, discountAmount, total } = saved(id).invoice;
    return [discountPercentage, discountAmount, total];
  };
  assertEquals(fields(), [10, 100, 1071], "10%");
  await updateInvoice(id, editor(c, ["amount", 50]).payload);
  assertEquals(fields(), [0, 50, 1130.5], "50");
  await updateInvoice(id, editor(c, ["percentage", 20]).payload);
  assertEquals(fields(), [20, 200, 952], "20%");
  await updateInvoice(id, editor(c, ["percentage", null]).payload);
  assertEquals(fields(), [0, 0, 1190], "none");
});
