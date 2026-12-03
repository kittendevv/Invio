import { closeDatabase, initDatabase } from "../database/init.ts";
import { createCustomer } from "./customers.ts";
import { createInvoice, getInvoiceById, updateInvoice } from "./invoices.ts";
import type { BusinessSettings, InvoiceWithDetails } from "../types/index.ts";
import { generateFacturX22XML } from "../utils/facturx.ts";
import { generateUBLInvoiceXML } from "../utils/ubl.ts";
import { buildInvoiceHTML } from "../utils/pdf.ts";

// Negative lines (credits, buy-backs, price reductions) reduce the taxable
// amount and VAT of their rate instead of being counted as 0.

function assertEquals(actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    throw new Error(`Expected ${e}, received ${a}`);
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
const business: BusinessSettings = {
  companyName: "Test Company",
  currency: "EUR",
};

function stored(id: string): InvoiceWithDetails {
  const invoice = getInvoiceById(id);
  if (!invoice) throw new Error("getInvoiceById returned null");
  return invoice;
}

const totalsOf = (i: InvoiceWithDetails) => [
  i.subtotal,
  i.taxAmount,
  i.total,
];

const taxesOf = (i: InvoiceWithDetails) =>
  (i.taxes ?? [])
    .map((t) => [t.percent, t.taxableAmount, t.taxAmount])
    .sort((a, b) => Number(a[0]) - Number(b[0]));

// Work at 19% minus a wood buy-back at 7%, as it was invoiced in practice
const workMinusBuyBack = [
  {
    description: "Labour",
    quantity: 19,
    unitPrice: 35,
    taxes: [{ percent: 19 }],
  },
  {
    description: "Unimog",
    quantity: 4.5,
    unitPrice: 50,
    taxes: [{ percent: 19 }],
  },
  {
    description: "Tractor & winch",
    quantity: 8,
    unitPrice: 42,
    taxes: [{ percent: 19 }],
  },
  {
    description: "Small machines",
    quantity: 1,
    unitPrice: 30,
    taxes: [{ percent: 19 }],
  },
  {
    description: "Wood buy-back",
    quantity: 1,
    unitPrice: -200,
    taxes: [{ percent: 7 }],
  },
];

Deno.test("per-line tax: a negative line reduces net and VAT of its rate", () => {
  const invoice = stored(
    createInvoice({ customerId: customer.id, items: workMinusBuyBack }).id,
  );
  // 19%: 1256.00 + 238.64, 7%: -200.00 - 14.00
  assertEquals(totalsOf(invoice), [1056, 224.64, 1280.64]);
  assertEquals(taxesOf(invoice), [[7, -200, -14], [19, 1256, 238.64]]);
});

Deno.test("invoice-level tax: a negative line reduces the total", () => {
  const invoice = stored(
    createInvoice({
      customerId: customer.id,
      taxRate: 19,
      items: [
        { description: "Work", quantity: 1, unitPrice: 100 },
        { description: "Price reduction", quantity: 1, unitPrice: -30 },
      ],
    }).id,
  );
  assertEquals(totalsOf(invoice), [70, 13.3, 83.3]);
});

Deno.test("a document may have a negative total", () => {
  const invoice = stored(
    createInvoice({
      customerId: customer.id,
      items: [
        {
          description: "Work",
          quantity: 1,
          unitPrice: 100,
          taxes: [{ percent: 19 }],
        },
        {
          description: "Wood buy-back",
          quantity: 1,
          unitPrice: -300,
          taxes: [{ percent: 19 }],
        },
      ],
    }).id,
  );
  assertEquals(totalsOf(invoice), [-200, -38, -238]);
});

Deno.test("a credit line exactly cancels the matching charge", () => {
  for (const unitPrice of [2.5, 0.05, 10.25, 1234.57]) {
    const invoice = stored(
      createInvoice({
        customerId: customer.id,
        items: [
          {
            description: "Charge",
            quantity: 1,
            unitPrice,
            taxes: [{ percent: 19 }],
          },
          {
            description: "Credit",
            quantity: 1,
            unitPrice: -unitPrice,
            taxes: [{ percent: 19 }],
          },
        ],
      }).id,
    );
    assertEquals([invoice.taxAmount, invoice.total], [0, 0]);
  }
});

Deno.test("an invoice discount is spread over positive and negative lines", () => {
  const invoice = stored(
    createInvoice({
      customerId: customer.id,
      discountPercentage: 10,
      items: [
        {
          description: "Work",
          quantity: 1,
          unitPrice: 1000,
          taxes: [{ percent: 19 }],
        },
        {
          description: "Credit",
          quantity: 1,
          unitPrice: -200,
          taxes: [{ percent: 19 }],
        },
      ],
    }).id,
  );
  // 800 - 10% = 720 net, 136.80 VAT
  assertEquals(
    [
      invoice.subtotal,
      invoice.discountAmount,
      invoice.taxAmount,
      invoice.total,
    ],
    [800, 80, 136.8, 856.8],
  );
});

Deno.test("updating the items recalculates with negative lines", async () => {
  const created = createInvoice({
    customerId: customer.id,
    items: [{
      description: "Work",
      quantity: 1,
      unitPrice: 100,
      taxes: [{ percent: 19 }],
    }],
  });
  await updateInvoice(created.id, { items: workMinusBuyBack });
  assertEquals(totalsOf(stored(created.id)), [1056, 224.64, 1280.64]);
});

function all(xml: string, re: RegExp): string[][] {
  return [...xml.matchAll(re)].map((m) => m.slice(1));
}

Deno.test("e-invoices write a negative line as negative quantity at a positive price", () => {
  const invoice = stored(
    createInvoice({ customerId: customer.id, items: workMinusBuyBack }).id,
  );

  const cii = generateFacturX22XML(invoice, business);
  const ciiLine = all(
    cii,
    /<ram:ChargeAmount>([^<]*)<\/ram:ChargeAmount>[\s\S]*?<ram:BilledQuantity[^>]*>([^<]*)<\/ram:BilledQuantity>[\s\S]*?<ram:LineTotalAmount>([^<]*)<\/ram:LineTotalAmount>/g,
  ).at(-1);
  assertEquals(ciiLine, ["200.00", "-1.00", "-200.00"]);
  // The stored breakdown matches the lines: no allowance or charge is needed
  assertEquals(cii.includes("<ram:SpecifiedTradeAllowanceCharge>"), false);

  const ubl = generateUBLInvoiceXML(invoice, business);
  const ublLine = all(
    ubl,
    /<cbc:InvoicedQuantity[^>]*>([^<]*)<\/cbc:InvoicedQuantity>\s*<cbc:LineExtensionAmount[^>]*>([^<]*)<\/cbc:LineExtensionAmount>[\s\S]*?<cbc:PriceAmount[^>]*>([^<]*)<\/cbc:PriceAmount>/g,
  ).at(-1);
  assertEquals(ublLine, ["-1.00", "-200.00", "200.00"]);
  assertEquals(ubl.includes("<cac:AllowanceCharge>"), false);
  assertEquals(
    all(ubl, /<cbc:PayableAmount[^>]*>([^<]*)</g)[0],
    ["1280.64"],
  );
});

// Text of the totals block, tags removed
function totalsText(html: string): string {
  const start = html.lastIndexOf("Subtotal");
  return html.slice(start, start + 4000).replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/g, " ").replace(/\s+/g, " ");
}

for (
  const template of ["minimalist-clean", "professional-modern", "nova", "slate"]
) {
  Deno.test(`${template}: tax row with per-line tax and negative tax`, () => {
    const perLine = stored(
      createInvoice({ customerId: customer.id, items: workMinusBuyBack }).id,
    );
    const text = totalsText(buildInvoiceHTML(perLine, business, template));
    // No empty "(%)" from the unused invoice-level rate
    assertEquals(/\(\s*%\)/.test(text), false);
    assertEquals(text.includes("224.64"), true);

    const negative = stored(
      createInvoice({
        customerId: customer.id,
        items: [
          {
            description: "Work",
            quantity: 1,
            unitPrice: 100,
            taxes: [{ percent: 19 }],
          },
          {
            description: "Buy-back",
            quantity: 1,
            unitPrice: -500,
            taxes: [{ percent: 7 }],
          },
        ],
      }).id,
    );
    // VAT of -16.00 is still shown between subtotal and total
    assertEquals(
      totalsText(buildInvoiceHTML(negative, business, template)).includes(
        "16.00",
      ),
      true,
    );

    const invoiceRate = stored(
      createInvoice({
        customerId: customer.id,
        taxRate: 19,
        items: [{ description: "Work", quantity: 1, unitPrice: 100 }],
      }).id,
    );
    assertEquals(
      totalsText(buildInvoiceHTML(invoiceRate, business, template)).includes(
        "(19%)",
      ),
      true,
    );
  });
}
