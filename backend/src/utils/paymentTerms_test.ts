import { closeDatabase, initDatabase } from "../database/init.ts";
import { createCustomer } from "../controllers/customers.ts";
import { createInvoice, getInvoiceById } from "../controllers/invoices.ts";
import type { BusinessSettings, InvoiceWithDetails } from "../types/index.ts";
import { generateFacturX22XML } from "./facturx.ts";
import { renderPaymentTerms } from "./paymentTerms.ts";
import { buildInvoiceHTML } from "./pdf.ts";
import { generateUBLInvoiceXML } from "./ubl.ts";

function assertEquals(actual: unknown, expected: unknown, label = ""): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, received ${a}`);
}

const issue = new Date("2026-11-30T00:00:00.000Z");
const due = new Date("2026-12-10T00:00:00.000Z");

Deno.test("renderPaymentTerms fills in the due date and the days", () => {
  assertEquals(
    renderPaymentTerms("Bitte bis zum {DUE_DATE} überweisen.", issue, due, "DD.MM.YYYY"),
    "Bitte bis zum 10.12.2026 überweisen.",
  );
  assertEquals(
    renderPaymentTerms("Net {DAYS} days, due {DUE_DATE}", issue, due),
    "Net 10 days, due 2026-12-10",
  );
  // Case-insensitive, every occurrence
  assertEquals(
    renderPaymentTerms("{due_date} / {Days} / {DUE_DATE}", issue, due),
    "2026-12-10 / 10 / 2026-12-10",
  );
  // Dates as stored strings
  assertEquals(
    renderPaymentTerms("{DAYS}", "2026-11-30T00:00:00.000Z", "2026-12-30T00:00:00.000Z"),
    "30",
  );
});

Deno.test("renderPaymentTerms keeps plain texts and drops placeholders without a due date", () => {
  assertEquals(renderPaymentTerms("Due in 30 days", issue, undefined), "Due in 30 days");
  assertEquals(renderPaymentTerms("Due in 30 days", issue, due), "Due in 30 days");
  assertEquals(renderPaymentTerms("Pay by {DUE_DATE}", issue, undefined), undefined);
  assertEquals(renderPaymentTerms("", issue, due), undefined);
  assertEquals(renderPaymentTerms(undefined, issue, due), undefined);
  // Unknown placeholders are left alone
  assertEquals(renderPaymentTerms("{SEQ}", issue, undefined), "{SEQ}");
});

const dir = Deno.makeTempDirSync({ prefix: "invio-test-" });
Deno.env.set("DATABASE_PATH", `${dir}/invio.db`);
await initDatabase();
globalThis.addEventListener("unload", () => {
  closeDatabase();
  Deno.removeSync(dir, { recursive: true });
});
const customer = createCustomer({ name: "Terms Customer" });
const business: BusinessSettings = {
  companyName: "Test Company",
  currency: "EUR",
  paymentTerms: "Default terms",
  dateFormat: "DD.MM.YYYY",
};
const terms = "Bitte überweisen Sie den Betrag bis zum {DUE_DATE} ({DAYS} Tage).";
const rendered = "Bitte überweisen Sie den Betrag bis zum 10.12.2026 (10 Tage).";

function stored(id: string): InvoiceWithDetails {
  const invoice = getInvoiceById(id);
  if (!invoice) throw new Error("getInvoiceById returned null");
  return invoice;
}

function invoiceWith(paymentTerms: string, dueDate?: string): InvoiceWithDetails {
  return stored(createInvoice({
    customerId: customer.id,
    issueDate: "2026-11-30",
    dueDate,
    paymentTerms,
    items: [{ description: "A", quantity: 1, unitPrice: 100 }],
  }).id);
}

Deno.test("templates get the filled-in payment terms", () => {
  const html = buildInvoiceHTML(
    invoiceWith(terms, "2026-12-10"),
    business,
    undefined,
    undefined,
    "DD.MM.YYYY",
  );
  assertEquals(html.includes(rendered), true, "rendered terms in HTML");
  assertEquals(html.includes("{DUE_DATE}"), false, "no placeholder in HTML");
});

Deno.test("XML exports use the invoice's filled-in payment terms", () => {
  const invoice = invoiceWith(terms, "2026-12-10");
  const facturx = generateFacturX22XML(invoice, business);
  assertEquals(
    [...facturx.matchAll(/<ram:SpecifiedTradePaymentTerms><ram:Description>([^<]*)</g)]
      .map((m) => m[1]),
    [rendered],
  );
  const ubl = generateUBLInvoiceXML(invoice, business);
  assertEquals(
    [...ubl.matchAll(/<cac:PaymentTerms>\s*<cbc:Note>([^<]*)</g)].map((m) => m[1]),
    [rendered],
  );
  // Without a due date the sentence is left out
  const noDue = invoiceWith(terms, "");
  assertEquals(generateFacturX22XML(noDue, business).includes("SpecifiedTradePaymentTerms"), false);
  assertEquals(generateUBLInvoiceXML(noDue, business).includes("<cac:PaymentTerms>"), false);
});
