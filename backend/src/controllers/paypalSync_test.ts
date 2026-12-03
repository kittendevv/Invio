// PayPal sync against an in-memory fake of the PayPal Invoicing API.
import { closeDatabase, initDatabase } from "../database/init.ts";
import { createCustomer } from "./customers.ts";
import {
  createInvoice,
  getInvoiceById,
  getStatusHistory,
  publishInvoice,
  unpublishInvoice,
  updateInvoice,
  voidInvoice,
} from "./invoices.ts";
import { setSetting } from "./settings.ts";
import {
  handlePaypalWebhook,
  paypalPaymentMethod,
  pollPaypalInvoices,
  reconcilePaypalInvoice,
} from "./paypalSync.ts";
import { getPaypalLink } from "./paypalLinks.ts";
import { buildInvoiceHTML } from "../utils/pdf.ts";

function assertEquals(actual: unknown, expected: unknown, label = ""): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label} expected ${e}, got ${a}`);
}

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

// ---- Fake PayPal ----------------------------------------------------------

interface FakeInvoice {
  id: string;
  status: string;
  number: string;
  amount: string;
  currency: string;
  payments: Array<{ method: string; amount: string }>;
}

const paypal = {
  invoices: new Map<string, FakeInvoice>(),
  usedNumbers: new Set<string>(),
  failCreate: false,
  webhookValid: true,
  nextId: 1,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function view(inv: FakeInvoice) {
  return {
    id: inv.id,
    status: inv.status,
    detail: {
      invoice_number: inv.number,
      metadata: {
        recipient_view_url: `https://www.sandbox.paypal.com/invoice/p/#${inv.id}`,
      },
    },
    amount: { currency_code: inv.currency, value: inv.amount },
  };
}

function fakePaypal(url: string, init?: RequestInit): Response {
  const { pathname } = new URL(url);
  const method = init?.method || "GET";
  if (pathname === "/v1/oauth2/token") {
    return json({ access_token: "token", expires_in: 3600 });
  }
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  if (pathname === "/v1/notifications/verify-webhook-signature") {
    return json({
      verification_status: paypal.webhookValid ? "SUCCESS" : "FAILURE",
    });
  }
  if (pathname === "/v2/invoicing/invoices" && method === "POST") {
    if (paypal.failCreate) {
      return json({ name: "NOT_AUTHORIZED", message: "No invoicing" }, 403);
    }
    const number = body.detail.invoice_number;
    if (paypal.usedNumbers.has(number)) {
      return json({
        name: "UNPROCESSABLE_ENTITY",
        details: [{ issue: "DUPLICATE_INVOICE_NUMBER" }],
      }, 422);
    }
    paypal.usedNumbers.add(number);
    const inv: FakeInvoice = {
      id: `INV2-${paypal.nextId++}`,
      status: "DRAFT",
      number,
      amount: body.items[0].unit_amount.value,
      currency: body.detail.currency_code,
      payments: [],
    };
    paypal.invoices.set(inv.id, inv);
    return json(view(inv), 201);
  }
  const m = pathname.match(/^\/v2\/invoicing\/invoices\/([^/]+)(?:\/(\w+))?$/);
  const inv = m ? paypal.invoices.get(m[1]) : undefined;
  if (!m || !inv) return json({ name: "RESOURCE_NOT_FOUND" }, 404);
  const action = m[2];
  if (!action && method === "GET") return json(view(inv));
  if (!action && method === "DELETE") {
    paypal.invoices.delete(inv.id);
    return new Response(null, { status: 204 });
  }
  if (action === "send") {
    inv.status = "UNPAID";
    return json({});
  }
  if (action === "cancel") {
    inv.status = "CANCELLED";
    return new Response(null, { status: 204 });
  }
  if (action === "payments") {
    inv.payments.push({ method: body.method, amount: body.amount.value });
    inv.status = "MARKED_AS_PAID";
    return json({ payment_id: "PAY-1" });
  }
  return json({ name: "UNSUPPORTED" }, 400);
}

globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) =>
  Promise.resolve(fakePaypal(String(input), init))) as typeof fetch;

// ---- Setup ----------------------------------------------------------------

const dir = Deno.makeTempDirSync({ prefix: "invio-test-" });
Deno.env.set("DATABASE_PATH", `${dir}/invio.db`);
Deno.env.set("PAYPAL_CLIENT_ID", "client");
Deno.env.set("PAYPAL_SECRET", "secret");
Deno.env.set("PAYPAL_WEBHOOK_ID", "WH-1");
await initDatabase();
globalThis.addEventListener("unload", () => {
  closeDatabase();
  Deno.removeSync(dir, { recursive: true });
});
setSetting("invoiceNumberingEnabled", "true");
setSetting("invoiceNumberPattern", "INV-{SEQ}");
setSetting("paypalInvoiceEnabled", "true");

const customer = createCustomer({ name: "PayPal Customer", email: "c@example.com" });

async function sentInvoice(unitPrice = 100): Promise<string> {
  const inv = createInvoice({
    customerId: customer.id,
    currency: "EUR",
    items: [{ description: "Work", quantity: 1, unitPrice }],
  });
  await publishInvoice(inv.id);
  await reconcilePaypalInvoice(inv.id);
  return inv.id;
}

function paypalOf(invoiceId: string): FakeInvoice {
  const link = getPaypalLink(invoiceId);
  assert(link?.paypalId, "invoice has no PayPal invoice");
  return paypal.invoices.get(link!.paypalId)!;
}

// ---- Tests ----------------------------------------------------------------

Deno.test("sending an invoice creates an open PayPal invoice", async () => {
  const id = await sentInvoice(123.45);
  const pp = paypalOf(id);
  assertEquals(pp.status, "UNPAID");
  assertEquals(pp.amount, "123.45");
  assertEquals(pp.number, getInvoiceById(id)!.invoiceNumber);
  const html = buildInvoiceHTML(getInvoiceById(id)!, {
    companyName: "Test",
    currency: "EUR",
  }, "nova");
  assert(html.includes("sandbox.paypal.com/invoice/p/"), "pay link in HTML");
  assert(html.includes("Scan to pay with PayPal"), "PayPal label in HTML");
});

Deno.test("drafts get no PayPal invoice", async () => {
  const inv = createInvoice({
    customerId: customer.id,
    currency: "EUR",
    items: [{ description: "Draft", quantity: 1, unitPrice: 10 }],
  });
  await reconcilePaypalInvoice(inv.id);
  assertEquals(getPaypalLink(inv.id), undefined);
});

Deno.test("paying via GiroCode marks the PayPal invoice as paid", async () => {
  const id = await sentInvoice();
  await updateInvoice(id, { status: "paid", paymentMethod: "Bank Transfer" });
  await reconcilePaypalInvoice(id);
  const pp = paypalOf(id);
  assertEquals(pp.status, "MARKED_AS_PAID");
  assertEquals(pp.payments, [{ method: "BANK_TRANSFER", amount: "100.00" }]);
  assertEquals(getPaypalLink(id)!.status, "MARKED_AS_PAID");
  const html = buildInvoiceHTML(getInvoiceById(id)!, {
    companyName: "Test",
    currency: "EUR",
  }, "nova");
  assert(!html.includes("paypal.com"), "no PayPal QR on a paid invoice");
});

Deno.test("a PayPal payment marks the Invio invoice paid (webhook)", async () => {
  const id = await sentInvoice();
  const pp = paypalOf(id);
  pp.status = "PAID";
  const ok = await handlePaypalWebhook(new Headers(), {
    event_type: "INVOICING.INVOICE.PAID",
    resource: { invoice: { id: pp.id } },
  });
  assert(ok, "webhook accepted");
  assertEquals(getInvoiceById(id)!.status, "paid");
  const paid = getStatusHistory(id).filter((h) => h.status === "paid").at(-1);
  assertEquals(paid?.paymentMethod, "PayPal");
  // Reconciling afterwards must not record a second payment.
  await reconcilePaypalInvoice(id);
  assertEquals(pp.payments.length, 0);
});

Deno.test("unverified webhooks are rejected", async () => {
  const id = await sentInvoice();
  const pp = paypalOf(id);
  pp.status = "PAID";
  paypal.webhookValid = false;
  try {
    const ok = await handlePaypalWebhook(new Headers(), {
      event_type: "INVOICING.INVOICE.PAID",
      resource: { invoice: { id: pp.id } },
    });
    assert(!ok, "webhook rejected");
    assertEquals(getInvoiceById(id)!.status, "sent");
  } finally {
    paypal.webhookValid = true;
  }
});

Deno.test("polling picks up PayPal payments without a webhook", async () => {
  const id = await sentInvoice();
  paypalOf(id).status = "PAID";
  await pollPaypalInvoices();
  assertEquals(getInvoiceById(id)!.status, "paid");
});

Deno.test("paying twice is flagged", async () => {
  const id = await sentInvoice();
  const pp = paypalOf(id);
  // Marked paid in Invio, but the PayPal sync has not run yet when the
  // customer also pays on PayPal.
  await updateInvoice(id, { status: "paid", paymentMethod: "Bank Transfer" });
  pp.status = "PAID";
  await pollPaypalInvoices();
  const link = getPaypalLink(id)!;
  assertEquals(link.status, "PAID");
  assert(/Paid twice/.test(link.lastError ?? ""), "double payment flagged");
});

Deno.test("voiding cancels the PayPal invoice", async () => {
  const id = await sentInvoice();
  const pp = paypalOf(id);
  await voidInvoice(id);
  await reconcilePaypalInvoice(id);
  assertEquals(pp.status, "CANCELLED");
  assertEquals(getPaypalLink(id), undefined);
});

Deno.test("unpublish cancels, re-publishing creates a new PayPal invoice", async () => {
  const id = await sentInvoice();
  const first = paypalOf(id);
  await unpublishInvoice(id);
  await reconcilePaypalInvoice(id);
  assertEquals(first.status, "CANCELLED");
  await publishInvoice(id);
  await reconcilePaypalInvoice(id);
  const second = paypalOf(id);
  assert(second.id !== first.id, "new PayPal invoice");
  assertEquals(second.number, `${getInvoiceById(id)!.invoiceNumber}-2`);
  assertEquals(second.status, "UNPAID");
});

Deno.test("a failed creation is stored and retried", async () => {
  paypal.failCreate = true;
  let id: string;
  try {
    id = await sentInvoice();
  } finally {
    paypal.failCreate = false;
  }
  const link = getPaypalLink(id)!;
  assertEquals(link.status, "ERROR");
  assert(/NOT_AUTHORIZED/.test(link.lastError ?? ""), "error stored");
  await reconcilePaypalInvoice(id);
  assertEquals(paypalOf(id).status, "UNPAID");
  assertEquals(getPaypalLink(id)!.lastError, undefined);
});

Deno.test("nothing is created while the setting is off", async () => {
  setSetting("paypalInvoiceEnabled", "false");
  try {
    const id = await sentInvoice();
    assertEquals(getPaypalLink(id), undefined);
  } finally {
    setSetting("paypalInvoiceEnabled", "true");
  }
});

Deno.test("payment methods map to PayPal's methods", () => {
  assertEquals(paypalPaymentMethod("Bank Transfer"), "BANK_TRANSFER");
  assertEquals(paypalPaymentMethod("Überweisung"), "BANK_TRANSFER");
  assertEquals(paypalPaymentMethod("GiroCode"), "BANK_TRANSFER");
  assertEquals(paypalPaymentMethod("Cash"), "CASH");
  assertEquals(paypalPaymentMethod("PayPal"), "PAYPAL");
  assertEquals(paypalPaymentMethod("Stripe"), "OTHER");
  assertEquals(paypalPaymentMethod(undefined), "OTHER");
});
