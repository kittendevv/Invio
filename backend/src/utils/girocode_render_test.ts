import { closeDatabase, initDatabase } from "../database/init.ts";
import { createCustomer } from "../controllers/customers.ts";
import { createInvoice } from "../controllers/invoices.ts";
import { setSetting } from "../controllers/settings.ts";
import { buildInvoiceHTML } from "./pdf.ts";
import type { BusinessSettings, InvoiceWithDetails } from "../types/index.ts";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const dir = Deno.makeTempDirSync({ prefix: "invio-test-" });
Deno.env.set("DATABASE_PATH", `${dir}/invio.db`);
await initDatabase();
globalThis.addEventListener("unload", () => {
  closeDatabase();
  Deno.removeSync(dir, { recursive: true });
});
setSetting("invoiceNumberingEnabled", "true");
setSetting("invoiceNumberPattern", "INV-{SEQ}");

const customer = createCustomer({ name: "GiroCode Customer" });
const business: BusinessSettings = {
  companyName: "Test Company",
  currency: "EUR",
  girocodeEnabled: "true",
  bankIban: "DE89 3704 0044 0532 0130 00",
  bankBic: "COBADEFFXXX",
};
const TEMPLATES = ["minimalist-clean", "professional-modern", "nova", "slate"];
const QR = "data:image/svg+xml;base64,";

const invoice: InvoiceWithDetails = createInvoice({
  customerId: customer.id,
  currency: "EUR",
  items: [{ description: "Consulting", quantity: 2, unitPrice: 150 }],
});

Deno.test("every built-in template shows the GiroCode", () => {
  for (const id of TEMPLATES) {
    const html = buildInvoiceHTML(invoice, business, id);
    assert(html.includes(QR), `${id} should contain the GiroCode`);
    assert(
      html.includes("Scan to pay with your banking app"),
      `${id} should contain the GiroCode label`,
    );
    assert(
      /class="pay-logo[^"]*"[^>]*alt="GiroCode"/.test(html),
      `${id} should show the GiroCode logo above the code`,
    );
  }
});

Deno.test("GiroCode is left out when it does not apply", () => {
  const cases: Array<[string, InvoiceWithDetails, BusinessSettings]> = [
    ["disabled", invoice, { ...business, girocodeEnabled: "false" }],
    ["invalid IBAN", invoice, { ...business, bankIban: "DE00 1234" }],
    ["non-EUR", { ...invoice, currency: "USD" }, business],
    ["paid", { ...invoice, status: "paid" }, business],
    ["complete", { ...invoice, status: "complete" }, business],
    ["voided", { ...invoice, status: "voided" }, business],
    ["quote", { ...invoice, documentType: "quote" }, business],
    ["credit note", { ...invoice, documentType: "credit_note" }, business],
  ];
  for (const [label, inv, settings] of cases) {
    for (const id of TEMPLATES) {
      const html = buildInvoiceHTML(inv, settings, id);
      assert(!html.includes(QR), `${label}: ${id} should not show it`);
      assert(!/class="pay-logo/.test(html), `${label}: ${id} should not show a logo`);
    }
  }
});
