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

const customer = createCustomer({ name: "Nano Customer" });
const business: BusinessSettings = {
  companyName: "Test Company",
  currency: "XNO",
  nanoAddress:
    "nano_3i1aq1cchnmbn9x5rsbap8b15akfh7wj7pwskuzi7ahz8oq6cobd99d4r3b7",
};
const TEMPLATES = ["minimalist-clean", "professional-modern", "nova", "slate"];
const QR = 'alt="Nano (XNO)"';

const invoice: InvoiceWithDetails = createInvoice({
  customerId: customer.id,
  currency: "XNO",
  items: [{ description: "Consulting", quantity: 2, unitPrice: 15 }],
});

Deno.test("every built-in template shows the Nano QR code", () => {
  for (const id of TEMPLATES) {
    const html = buildInvoiceHTML(invoice, business, id);
    assert(html.includes(QR), `${id} should contain the Nano QR code`);
    assert(
      /class="pay-qr" src="data:image\/svg\+xml;base64,[^"]+" alt="Nano \(XNO\)"/
        .test(html),
      `${id} should render the code as an image`,
    );
  }
});

Deno.test("Nano QR code is left out when it does not apply", () => {
  const cases: Array<[string, InvoiceWithDetails, BusinessSettings]> = [
    ["no address", invoice, { ...business, nanoAddress: "" }],
    ["invalid address", invoice, { ...business, nanoAddress: "nano_123" }],
    ["non-XNO", { ...invoice, currency: "EUR" }, business],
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
    }
  }
});
