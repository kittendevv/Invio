import { closeDatabase, initDatabase } from "../database/init.ts";
import { createCustomer } from "../controllers/customers.ts";
import { createInvoice, getInvoiceById } from "../controllers/invoices.ts";
import { createTemplate } from "../controllers/templates.ts";
import type { BusinessSettings } from "../types/index.ts";
import { buildInvoiceHTML } from "./pdf.ts";

function assertEquals(actual: unknown, expected: unknown, label = ""): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, received ${a}`);
}

const dir = Deno.makeTempDirSync({ prefix: "invio-test-" });
Deno.env.set("DATABASE_PATH", `${dir}/invio.db`);
await initDatabase();
globalThis.addEventListener("unload", () => {
  closeDatabase();
  Deno.removeSync(dir, { recursive: true });
});

Deno.test("templates can tell the print version from the digital one", () => {
  const template = createTemplate({
    name: "Print test",
    html:
      "<html><body>{{#isDigital}}<img class=\"letterhead\">{{/isDigital}}" +
      "{{#isPrint}}<p>print</p>{{/isPrint}}{{invoiceNumber}}</body></html>",
  });
  const customer = createCustomer({ name: "Print Customer" });
  const invoice = getInvoiceById(createInvoice({
    customerId: customer.id,
    items: [{ description: "A", quantity: 1, unitPrice: 10 }],
  }).id)!;
  const business: BusinessSettings = { companyName: "Test", currency: "EUR" };

  const digital = buildInvoiceHTML(invoice, business, template.id);
  assertEquals(digital.includes("letterhead"), true, "digital has the image");
  assertEquals(digital.includes("<p>print</p>"), false, "digital: no print part");

  const print = buildInvoiceHTML(
    invoice,
    business,
    template.id,
    undefined,
    undefined,
    undefined,
    undefined,
    false,
    true,
  );
  assertEquals(print.includes("letterhead"), false, "print: no image");
  assertEquals(print.includes("<p>print</p>"), true, "print part");
  assertEquals(print.includes(invoice.invoiceNumber), true, "content");
});

Deno.test("an invoice renders when its currency is not an ISO code", () => {
  const template = createTemplate({
    name: "Currency test",
    html: "<html><body>{{total}}</body></html>",
  });
  const customer = createCustomer({ name: "Currency Customer" });
  const business: BusinessSettings = { companyName: "Test", currency: "EUR" };
  const total = (currency: string, numberFormat: "comma" | "period") => {
    const invoice = getInvoiceById(createInvoice({
      customerId: customer.id,
      currency,
      items: [{ description: "A", quantity: 1, unitPrice: 1234.5 }],
    }).id)!;
    const html = buildInvoiceHTML(
      invoice,
      business,
      template.id,
      undefined,
      undefined,
      numberFormat,
    );
    return html.match(/<body>([^<]*)</)?.[1].replace(/\s/g, " ");
  };

  assertEquals(total("EURO", "comma"), "EURO 1,234.50", "comma");
  assertEquals(total("EURO", "period"), "1.234,50 EURO", "period");
  assertEquals(total("EUR", "comma"), "€1,234.50", "valid code");
});
