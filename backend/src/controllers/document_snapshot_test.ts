import { closeDatabase, getDatabase, initDatabase } from "../database/init.ts";
import { createCustomer, updateCustomer } from "./customers.ts";
import {
  createCreditNote,
  createInvoice,
  getInvoiceById,
  getInvoiceByShareToken,
  getInvoiceCustomer,
  publishInvoice,
  unpublishInvoice,
  updateInvoice,
} from "./invoices.ts";
import { deleteSetting, setSetting } from "./settings.ts";
import { applyCompanySnapshot } from "../utils/documentSnapshot.ts";
import { publicRoutes } from "../routes/public.ts";
import { buildInvoiceHTML } from "../utils/pdf.ts";

// Issued documents keep the customer and company details they were issued with.

function assertEquals(actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`Expected ${e}, received ${a}`);
}

const dir = Deno.makeTempDirSync({ prefix: "invio-test-" });
Deno.env.set("DATABASE_PATH", `${dir}/invio.db`);
await initDatabase();
globalThis.addEventListener("unload", () => {
  closeDatabase();
  Deno.removeSync(dir, { recursive: true });
});

const items = [{ description: "Work", quantity: 1, unitPrice: 100 }];
const newCustomer = () =>
  createCustomer({
    name: "Old Name",
    contactName: "Old Contact",
    address: "Old Street 1",
    email: "old@example.com",
  });
// Clears the contact, too: that must not bring the frozen one down
const rename = (id: string) =>
  updateCustomer(id, {
    name: "New Name",
    contactName: "",
    address: "New Street 2",
    email: "new@example.com",
  });
const shown = (id: string) => {
  const c = getInvoiceById(id)!.customer;
  return [c.name, c.contactName ?? null, c.address];
};
// The company details used for a document, given the current settings
const company = (id: string) => {
  const map: Record<string, string> = Object.fromEntries(
    getDatabase().query("SELECT key, value FROM settings") as [
      string,
      string,
    ][],
  );
  applyCompanySnapshot(getDatabase(), id, map);
  return map;
};
const OLD = ["Old Name", "Old Contact", "Old Street 1"];
const NEW = ["New Name", null, "New Street 2"];

Deno.test("An invoice created as issued keeps its customer details", () => {
  const c = newCustomer();
  const inv = createInvoice({ customerId: c.id, status: "complete", items });
  rename(c.id);
  assertEquals(shown(inv.id), OLD);
  assertEquals(getInvoiceByShareToken(inv.shareToken)!.customer.name, OLD[0]);
  assertEquals(getInvoiceCustomer(inv)!.name, OLD[0]);
  const html = buildInvoiceHTML(getInvoiceById(inv.id)!, {
    companyName: "Test Company",
    currency: "EUR",
  });
  assertEquals([html.includes("Old Name"), html.includes("New Name")], [
    true,
    false,
  ]);
});

Deno.test("Mails still go to the customer's current address", () => {
  const c = newCustomer();
  const inv = createInvoice({ customerId: c.id, status: "sent", items });
  rename(c.id);
  const stored = getInvoiceById(inv.id)!;
  assertEquals([stored.customer.email, stored.currentCustomerEmail], [
    "old@example.com",
    "new@example.com",
  ]);
});

Deno.test("Drafts follow the customer until they are published", async () => {
  const c = newCustomer();
  const inv = createInvoice({ customerId: c.id, items });
  rename(c.id);
  assertEquals(shown(inv.id), NEW);
  await publishInvoice(inv.id);
  updateCustomer(c.id, { name: "Third Name" });
  assertEquals(shown(inv.id), NEW);
  await unpublishInvoice(inv.id);
  assertEquals(shown(inv.id)[0], "Third Name");
});

Deno.test("Setting a draft to sent stores the details, paying keeps them", async () => {
  const c = newCustomer();
  const inv = createInvoice({ customerId: c.id, items });
  await updateInvoice(inv.id, { status: "sent" });
  rename(c.id);
  await updateInvoice(inv.id, { status: "paid" });
  assertEquals(shown(inv.id), OLD);
});

Deno.test("A sent quote moved to another customer shows that customer", async () => {
  const quote = createInvoice(
    { customerId: newCustomer().id, status: "sent", items },
    "quote",
  );
  const other = createCustomer({ name: "Other", address: "Elsewhere 3" });
  await updateInvoice(quote.id, { customerId: other.id });
  assertEquals(shown(quote.id), ["Other", null, "Elsewhere 3"]);
});

Deno.test("A credit note takes the customer's current details", async () => {
  setSetting("invoiceNumberPattern", "INV-{SEQ}");
  const c = newCustomer();
  const inv = createInvoice({ customerId: c.id, status: "sent", items });
  rename(c.id);
  const note = await createCreditNote(inv.id);
  assertEquals(shown(note.id), NEW);
});

Deno.test("Existing issued invoices are frozen on startup, drafts are not", async () => {
  const c = newCustomer();
  const issued = createInvoice({ customerId: c.id, status: "sent", items });
  const draft = createInvoice({ customerId: c.id, items });
  getDatabase().query(
    "UPDATE invoices SET customer_snapshot = NULL, company_snapshot = NULL",
  );
  setSetting("companyName", "Company A");
  closeDatabase();
  await initDatabase();
  rename(c.id);
  setSetting("companyName", "Company B");
  assertEquals([shown(issued.id), shown(draft.id)], [OLD, NEW]);
  assertEquals([company(issued.id).companyName, company(draft.id).companyName], [
    "Company A",
    "Company B",
  ]);
});

Deno.test("Issued documents keep the company details, drafts don't", async () => {
  setSetting("companyName", "Company A");
  setSetting("bankIban", "DE_OLD");
  setSetting("highlight", "#000000");
  deleteSetting("companyPhone");
  const c = newCustomer();
  const issued = createInvoice({ customerId: c.id, status: "sent", items });
  const draft = createInvoice({ customerId: c.id, items });
  setSetting("companyName", "Company B");
  setSetting("bankIban", "DE_NEW");
  setSetting("companyPhone", "123");
  setSetting("highlight", "#ffffff");

  const of = (id: string) => {
    const s = company(id);
    return [s.companyName, s.bankIban, s.companyPhone ?? null, s.highlight];
  };
  const current = ["Company B", "DE_NEW", "123", "#ffffff"];
  // The phone number wasn't set when issued; appearance isn't frozen
  assertEquals(of(issued.id), ["Company A", "DE_OLD", null, "#ffffff"]);
  assertEquals(of(draft.id), current);
  await updateInvoice(issued.id, { status: "paid" });
  assertEquals(of(issued.id)[0], "Company A");

  await publishInvoice(draft.id);
  setSetting("companyName", "Company C");
  assertEquals(of(draft.id), current);
  await unpublishInvoice(draft.id);
  assertEquals(of(draft.id)[0], "Company C");
});

Deno.test("The public page and XML show the details as issued", async () => {
  setSetting("companyName", "Company A");
  const c = newCustomer();
  const inv = createInvoice({ customerId: c.id, status: "sent", items });
  setSetting("companyName", "Company B");
  rename(c.id);
  for (const path of ["html", "ubl.xml", "xml"]) {
    const res = await publicRoutes.request(
      `/public/invoices/${inv.shareToken}/${path}`,
    );
    const text = await res.text();
    assertEquals(
      [
        path,
        res.status,
        ...["Company A", "Company B", "Old Name", "New Name"].map((s) =>
          text.includes(s)
        ),
      ],
      [path, 200, true, false, true, false],
    );
  }
});
