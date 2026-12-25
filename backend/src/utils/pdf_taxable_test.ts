import { closeDatabase, initDatabase } from "../database/init.ts";
import { createCustomer } from "../controllers/customers.ts";
import { createInvoice, getInvoiceById } from "../controllers/invoices.ts";
import { createTemplate } from "../controllers/templates.ts";
import type { BusinessSettings, InvoiceWithDetails } from "../types/index.ts";
import { generateFacturX22XML } from "./facturx.ts";
import { generateFatturaXML } from "./fatturapa.ts";
import { buildInvoiceHTML } from "./pdf.ts";
import { generateUBLInvoiceXML } from "./ubl.ts";

// The taxable amount on the PDF must be the one in the XML embedded in it.
// The expected amounts were worked out by hand.

function assertEquals(actual: unknown, expected: unknown, name: string): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${name}: expected ${e}, received ${a}`);
}

const dir = Deno.makeTempDirSync({ prefix: "invio-test-" });
Deno.env.set("DATABASE_PATH", `${dir}/invio.db`);
await initDatabase();
globalThis.addEventListener("unload", () => {
  closeDatabase();
  Deno.removeSync(dir, { recursive: true });
});
const customer = createCustomer({ name: "Test Customer" });
const business: BusinessSettings = { companyName: "Test", currency: "EUR" };
const template = createTemplate({
  name: "Taxable test",
  html: "<html><body>{{#taxSummary}}[{{percent}} {{taxable}} {{amount}}]" +
    "{{/taxSummary}} net {{netSubtotal}}</body></html>",
});

type Case = {
  name: string;
  /** [quantity, unit price, tax percent of the line] */
  lines: [number, number, number?][];
  taxRate?: number;
  pricesIncludeTax?: true;
  discountPercentage?: number;
  discountAmount?: number;
  /** Tax summary rows and net subtotal */
  expected: string;
};

const cases: Case[] = [
  {
    name: "prices including tax",
    lines: [[1, 119]],
    taxRate: 19,
    pricesIncludeTax: true,
    expected: "[19 €100.00 €19.00] net €100.00",
  },
  {
    name: "prices including tax, 10% discount",
    lines: [[1, 119]],
    taxRate: 19,
    pricesIncludeTax: true,
    discountPercentage: 10,
    expected: "[19 €90.00 €17.10] net €90.00",
  },
  {
    name: "prices including tax, fixed discount",
    lines: [[1, 119]],
    taxRate: 19,
    pricesIncludeTax: true,
    discountAmount: 23.8,
    expected: "[19 €80.00 €15.20] net €80.00",
  },
  {
    // Three times 5.32 tax; 100 / 1.19 would be 84.03 and not add up to 100
    name: "prices including tax, tax rounded per line",
    lines: [[1, 33.33], [1, 33.33], [1, 33.34]],
    taxRate: 19,
    pricesIncludeTax: true,
    expected: "[19 €84.04 €15.96] net €84.04",
  },
  {
    name: "prices including tax, rate 0",
    lines: [[1, 119]],
    taxRate: 0,
    pricesIncludeTax: true,
    expected: " net €119.00",
  },
  {
    // The rows are stored with the invoice; one line has no tax
    name: "prices including tax, tax per line",
    lines: [[1, 120, 20], [1, 110, 10], [1, 50]],
    pricesIncludeTax: true,
    expected: "[10 €100.00 €10.00][20 €100.00 €20.00] net €250.00",
  },
  {
    name: "prices without tax",
    lines: [[1, 100]],
    taxRate: 19,
    expected: "[19 €100.00 €19.00] net €100.00",
  },
  {
    name: "prices without tax, 10% discount",
    lines: [[1, 100]],
    taxRate: 19,
    discountPercentage: 10,
    expected: "[19 €90.00 €17.10] net €90.00",
  },
  {
    // Total 9.15 and tax 1.47 would give 7.68
    name: "prices without tax, rounded per line",
    lines: [[0.25, 10.25], [0.25, 10.25], [0.25, 10.25]],
    taxRate: 19,
    expected: "[19 €7.69 €1.47] net €7.69",
  },
];

function save(c: Case): InvoiceWithDetails {
  const { id } = createInvoice({
    customerId: customer.id,
    currency: "EUR",
    taxRate: c.taxRate,
    pricesIncludeTax: c.pricesIncludeTax,
    discountPercentage: c.discountPercentage,
    discountAmount: c.discountAmount,
    items: c.lines.map(([quantity, unitPrice, percent]) => ({
      description: "Work",
      quantity,
      unitPrice,
      taxes: percent ? [{ percent }] : undefined,
    })),
  });
  return getInvoiceById(id)!;
}

// Net total in the UBL, Factur-X and FatturaPA (sum of its rates) XML
function xmlNetTotals(invoice: InvoiceWithDetails): string[] {
  const sum = (xml: string, re: RegExp) =>
    [...xml.matchAll(re)].reduce((s, m) => s + Number(m[1]), 0).toFixed(2);
  return [
    sum(
      generateUBLInvoiceXML(invoice, business),
      /<cbc:TaxExclusiveAmount[^>]*>([^<]*)</g,
    ),
    sum(
      generateFacturX22XML(invoice, business),
      /<ram:TaxBasisTotalAmount>([^<]*)</g,
    ),
    sum(
      generateFatturaXML(invoice, business),
      /<ImponibileImporto>([^<]*)</g,
    ),
  ];
}

for (const c of cases) {
  Deno.test(`PDF taxable amount: ${c.name}`, () => {
    const invoice = save(c);
    const text = buildInvoiceHTML(invoice, business, template.id)
      .replace(/<[^>]+>/g, "");
    assertEquals(text, c.expected, "PDF");
    const net = text.split("net €")[1];
    assertEquals(xmlNetTotals(invoice), [net, net, net], "XML");
  });
}

Deno.test("a negative document keeps a net subtotal of 0", () => {
  for (const pricesIncludeTax of [undefined, true] as const) {
    const invoice = save({
      name: "negative",
      lines: [[1, 100], [1, -219]],
      taxRate: 19,
      pricesIncludeTax,
      expected: "",
    });
    const text = buildInvoiceHTML(invoice, business, template.id)
      .replace(/<[^>]+>/g, "");
    assertEquals(text, " net €0.00", "PDF");
  }
});

for (const id of ["minimalist-clean", "professional-modern", "nova", "slate"]) {
  Deno.test(`${id}: taxable amount with prices including tax`, () => {
    const text = buildInvoiceHTML(save(cases[1]), business, id)
      .replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const row = text.match(/Taxable.*?Tax 19% (\S+) (\S+)/)?.slice(1);
    assertEquals(row, ["€90.00", "€17.10"], id);
  });
}
