import { closeDatabase, initDatabase } from "../database/init.ts";
import { createCustomer } from "./customers.ts";
import {
  createCreditNote,
  createInvoice,
  createInvoiceFromQuote,
  defaultInvoiceDueDate,
  duplicateInvoice,
  publishInvoice,
} from "./invoices.ts";
import { setSetting } from "./settings.ts";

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
const customer = createCustomer({ name: "Due Date Customer" });
const items = [{ description: "A", quantity: 1, unitPrice: 100 }];

// Due date as YYYY-MM-DD, or null without one
function due(inv: { dueDate?: Date | string | null } | null | undefined) {
  return inv?.dueDate ? new Date(inv.dueDate).toISOString().slice(0, 10) : null;
}

function isoInDays(days: number): string {
  const now = new Date();
  return new Date(Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + days,
  )).toISOString().slice(0, 10);
}

Deno.test("defaultInvoiceDueDate adds the configured days", () => {
  const issue = new Date("2026-11-25T00:00:00.000Z");
  assertEquals(due({ dueDate: defaultInvoiceDueDate(issue, { paymentDueDays: "10" }) }), "2026-12-05");
  assertEquals(due({ dueDate: defaultInvoiceDueDate(issue, { paymentDueDays: "0" }) }), "2026-11-25");
  assertEquals(due({ dueDate: defaultInvoiceDueDate(issue, { paymentDueDays: " 14 " }) }), "2026-12-09");
  for (const v of ["", "abc", "-5", "1.5"]) {
    assertEquals(defaultInvoiceDueDate(issue, { paymentDueDays: v }), undefined, v);
  }
  assertEquals(defaultInvoiceDueDate(issue, {}), undefined);
});

Deno.test("without the setting nothing changes", () => {
  setSetting("paymentDueDays", "");
  const inv = createInvoice({ customerId: customer.id, issueDate: "2026-11-30", items });
  assertEquals(due(inv), null);
});

Deno.test("a new invoice without a due date gets issue date + days", () => {
  setSetting("paymentDueDays", "10");
  assertEquals(
    due(createInvoice({ customerId: customer.id, issueDate: "2026-11-30", items })),
    "2026-12-10",
  );
  // No issue date: today + days
  assertEquals(due(createInvoice({ customerId: customer.id, items })), isoInDays(10));
  // An explicit due date wins, an empty one means no due date
  assertEquals(
    due(createInvoice({ customerId: customer.id, issueDate: "2026-11-30", dueDate: "2026-12-24", items })),
    "2026-12-24",
  );
  assertEquals(
    due(createInvoice({ customerId: customer.id, issueDate: "2026-11-30", dueDate: "", items })),
    null,
  );
});

Deno.test("quotes keep their own valid-until date", () => {
  setSetting("paymentDueDays", "10");
  const q = createInvoice({ customerId: customer.id, issueDate: "2026-11-30", items }, "quote");
  assertEquals(due(q), null);
});

Deno.test("duplicates and invoices from quotes are due days from today", async () => {
  setSetting("paymentDueDays", "10");
  const original = createInvoice({
    customerId: customer.id,
    issueDate: "2020-01-01",
    dueDate: "2020-01-11",
    items,
  });
  assertEquals(due(await duplicateInvoice(original.id)), isoInDays(10));

  const q = createInvoice(
    { customerId: customer.id, dueDate: "2099-12-31", items },
    "quote",
  );
  await publishInvoice(q.id);
  assertEquals(due(await createInvoiceFromQuote(q.id)), isoInDays(10));

  // Nothing is due on a credit note
  await publishInvoice(original.id);
  assertEquals(due(await createCreditNote(original.id)), null);

  // Without the setting a duplicate keeps the original's due date
  setSetting("paymentDueDays", "");
  assertEquals(due(await duplicateInvoice(original.id)), "2020-01-11");
});
