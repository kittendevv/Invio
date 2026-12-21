// Keeps the PayPal invoice for each Invio invoice in step with Invio.
//
// reconcilePaypalInvoice() runs after every invoice change and compares the
// Invio invoice with its linked PayPal invoice:
//   - issued (sent/overdue) and no PayPal invoice yet -> create and send one
//   - amount, currency or number changed while open  -> replace it
//   - paid in Invio by other means (GiroCode, bank)  -> record the payment
//   - unpublished, voided or deleted                 -> cancel it
// refreshFromPaypal() goes the other way: when PayPal reports the invoice as
// paid (webhook or polling), the Invio invoice is marked paid.
//
// PayPal problems never block the Invio action; they are stored on the link
// (last_error) and shown on the invoice page.

import { getInvoiceById, getStatusHistory, updateInvoice } from "./invoices.ts";
import { getSetting } from "./settings.ts";
import {
  deletePaypalLink,
  getPaypalLink,
  getPaypalLinkByPaypalId,
  listPaypalLinksByStatus,
  type PaypalLink,
  savePaypalLink,
  setPaypalLinkError,
  updatePaypalLinkStatus,
} from "./paypalLinks.ts";
import {
  getPaypalClient,
  PAYPAL_OPEN_STATUSES,
  type PaypalClient,
  PaypalError,
  type PaypalInvoice,
} from "../utils/paypal.ts";
import { getInvoiceLabels } from "../i18n/translations.ts";
import type { InvoiceWithDetails } from "../types/index.ts";

// Link status used when creating the PayPal invoice failed; retried on the
// next reconcile.
const ERROR_STATUS = "ERROR";
const MAX_NUMBER_ATTEMPTS = 5;

export function isPaypalInvoicingEnabled(): boolean {
  return String(getSetting("paypalInvoiceEnabled") ?? "").toLowerCase() ===
      "true" && Boolean(getPaypalClient());
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

function isoDate(value: Date | string | undefined): string | undefined {
  if (!value) return undefined;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString().slice(0, 10);
}

function money(value: number): string {
  return (Math.round(value * 100) / 100).toFixed(2);
}

// Maps the payment method chosen in Invio to PayPal's payment methods.
export function paypalPaymentMethod(method?: string): string {
  const m = (method || "").toLowerCase();
  if (m.includes("paypal")) return "PAYPAL";
  if (/(bank|transfer|überweisung|ueberweisung|giro|sepa|wire)/.test(m)) {
    return "BANK_TRANSFER";
  }
  if (/(cash|bar)/.test(m)) return "CASH";
  if (/(credit|kredit)/.test(m)) return "CREDIT_CARD";
  if (/(debit|ec-karte|girocard)/.test(m)) return "DEBIT_CARD";
  if (/(check|cheque|scheck)/.test(m)) return "CHECK";
  return "OTHER";
}

// One line with the invoice total, so the PayPal amount always matches the
// Invio total exactly (no second tax/discount calculation on PayPal's side).
export function buildPaypalInvoicePayload(
  invoice: InvoiceWithDetails,
  paypalNumber: string,
): Record<string, unknown> {
  const { labels } = getInvoiceLabels(
    invoice.locale ?? (getSetting("locale") as string | null) ?? undefined,
  );
  const currency = invoice.currency || "EUR";
  const dueDate = isoDate(invoice.dueDate);
  const customer = invoice.customer;
  const billingInfo: Record<string, unknown> = {};
  if (customer?.name) billingInfo.business_name = customer.name.slice(0, 300);
  const email = invoice.currentCustomerEmail ?? customer?.email;
  if (email) billingInfo.email_address = email;
  return {
    detail: {
      invoice_number: paypalNumber,
      reference: invoice.invoiceNumber,
      currency_code: currency,
      invoice_date: isoDate(invoice.issueDate),
      ...(dueDate ? { payment_term: { due_date: dueDate } } : {}),
    },
    ...(Object.keys(billingInfo).length
      ? { primary_recipients: [{ billing_info: billingInfo }] }
      : {}),
    items: [
      {
        name: `${labels.invoiceTitle} ${invoice.invoiceNumber}`.slice(0, 200),
        quantity: "1",
        unit_amount: { currency_code: currency, value: money(invoice.total) },
      },
    ],
    configuration: {
      allow_tip: false,
      partial_payment: { allow_partial_payment: false },
    },
  };
}

async function createPaypalInvoice(
  client: PaypalClient,
  invoice: InvoiceWithDetails,
): Promise<void> {
  let created: PaypalInvoice | undefined;
  let paypalNumber = invoice.invoiceNumber;
  // PayPal invoice numbers must be unique, also against cancelled ones. A
  // replaced or re-published invoice gets a suffix.
  for (let attempt = 1; attempt <= MAX_NUMBER_ATTEMPTS; attempt++) {
    paypalNumber = attempt === 1
      ? invoice.invoiceNumber
      : `${invoice.invoiceNumber}-${attempt}`;
    try {
      created = await client.createInvoice(
        buildPaypalInvoicePayload(invoice, paypalNumber),
      );
      break;
    } catch (e) {
      const duplicate = e instanceof PaypalError &&
        /DUPLICATE_INVOICE_NUMBER/i.test(`${e.issue} ${e.message}`);
      if (!duplicate || attempt === MAX_NUMBER_ATTEMPTS) throw e;
    }
  }
  if (!created?.id) throw new Error("PayPal returned no invoice id");

  try {
    await client.sendInvoice(created.id);
  } catch (e) {
    await client.deleteDraft(created.id).catch(() => {});
    throw e;
  }
  const sent = await client.getInvoice(created.id);
  savePaypalLink({
    invoiceId: invoice.id,
    paypalId: created.id,
    payerUrl: sent.detail?.metadata?.recipient_view_url,
    status: sent.status || "UNPAID",
    amount: money(invoice.total),
    currency: invoice.currency || "EUR",
    paypalNumber,
  });
}

async function cancelPaypalInvoice(
  client: PaypalClient,
  link: PaypalLink,
): Promise<void> {
  if (!link.paypalId) return;
  const current = await client.getInvoice(link.paypalId);
  if (current.status === "DRAFT") {
    await client.deleteDraft(link.paypalId);
  } else if (PAYPAL_OPEN_STATUSES.has(current.status)) {
    await client.cancelInvoice(link.paypalId);
  }
}

function latestPaidEntry(invoiceId: string) {
  return getStatusHistory(invoiceId)
    .filter((h) => h.status === "paid")
    .at(-1);
}

async function recordPaymentFromInvio(
  client: PaypalClient,
  invoice: InvoiceWithDetails,
  link: PaypalLink,
): Promise<void> {
  const current = await client.getInvoice(link.paypalId);
  if (!PAYPAL_OPEN_STATUSES.has(current.status)) {
    // Already paid, cancelled or refunded on PayPal's side.
    updatePaypalLinkStatus(invoice.id, current.status);
    return;
  }
  const paid = latestPaidEntry(invoice.id);
  await client.recordExternalPayment(link.paypalId, {
    method: paypalPaymentMethod(paid?.paymentMethod),
    date: isoDate(paid?.changedAt) ?? isoDate(new Date())!,
    amount: link.amount,
    currency: link.currency,
    note: paid?.paymentMethod
      ? `Paid via ${paid.paymentMethod} (recorded by Invio)`
      : "Recorded by Invio",
  });
  const after = await client.getInvoice(link.paypalId);
  updatePaypalLinkStatus(invoice.id, after.status || "MARKED_AS_PAID");
}

// Brings the PayPal invoice in line with the Invio invoice. Never throws.
export async function reconcilePaypalInvoice(invoiceId: string): Promise<void> {
  const client = getPaypalClient();
  if (!client) return;
  const link = getPaypalLink(invoiceId);
  const hasPaypalInvoice = Boolean(link?.paypalId) &&
    link?.status !== ERROR_STATUS;
  try {
    const invoice = getInvoiceById(invoiceId);

    if (!invoice) {
      // Invoice deleted in Invio
      if (link && hasPaypalInvoice) await cancelPaypalInvoice(client, link);
      if (link) deletePaypalLink(invoiceId);
      return;
    }
    if (invoice.documentType && invoice.documentType !== "invoice") return;

    const status = invoice.status;
    const open = status === "sent" || status === "overdue";
    const paidInInvio = status === "paid" || status === "complete";

    if (!link || !hasPaypalInvoice) {
      if (open && invoice.total > 0 && isPaypalInvoicingEnabled()) {
        await createPaypalInvoice(client, invoice);
      } else if (link && !open) {
        deletePaypalLink(invoiceId); // stale error entry
      }
      return;
    }

    if (status === "draft" || status === "voided") {
      await cancelPaypalInvoice(client, link);
      deletePaypalLink(invoiceId);
      return;
    }

    if (open) {
      const changed = link.amount !== money(invoice.total) ||
        link.currency !== (invoice.currency || "EUR") ||
        !link.paypalNumber.startsWith(invoice.invoiceNumber);
      if (changed && PAYPAL_OPEN_STATUSES.has(link.status)) {
        await cancelPaypalInvoice(client, link);
        deletePaypalLink(invoiceId);
        if (invoice.total > 0) await createPaypalInvoice(client, invoice);
      } else if (link.lastError) {
        setPaypalLinkError(invoiceId, undefined);
      }
      return;
    }

    if (paidInInvio && PAYPAL_OPEN_STATUSES.has(link.status)) {
      await recordPaymentFromInvio(client, invoice, link);
    }
  } catch (e) {
    const msg = errorMessage(e);
    console.error(`PayPal sync for invoice ${invoiceId} failed: ${msg}`);
    if (link) {
      setPaypalLinkError(invoiceId, msg);
    } else if (getInvoiceById(invoiceId)) {
      savePaypalLink({
        invoiceId,
        paypalId: "",
        status: ERROR_STATUS,
        amount: "0.00",
        currency: "",
        paypalNumber: "",
        lastError: msg,
      });
    }
  }
}

// Pulls the PayPal invoice's current status. A payment made on PayPal marks
// the Invio invoice paid. Never throws.
export async function refreshFromPaypal(paypalId: string): Promise<void> {
  const client = getPaypalClient();
  const link = getPaypalLinkByPaypalId(paypalId);
  if (!client || !link) return;
  try {
    const current = await client.getInvoice(paypalId);
    const invoice = getInvoiceById(link.invoiceId);
    let lastError: string | undefined;
    if (invoice && current.status === "PAID") {
      if (invoice.status === "sent" || invoice.status === "overdue") {
        await updateInvoice(invoice.id, {
          status: "paid",
          paymentMethod: "PayPal",
        });
      } else if (invoice.status === "paid" || invoice.status === "complete") {
        const method = latestPaidEntry(invoice.id)?.paymentMethod;
        if (method && paypalPaymentMethod(method) !== "PAYPAL") {
          lastError =
            `Paid twice: the invoice was already marked paid via ${method}, and the customer also paid on PayPal. A refund may be needed.`;
        }
      }
    }
    updatePaypalLinkStatus(link.invoiceId, current.status, lastError);
  } catch (e) {
    const msg = errorMessage(e);
    console.error(`PayPal refresh for ${paypalId} failed: ${msg}`);
    setPaypalLinkError(link.invoiceId, msg);
  }
}

// Checks every open PayPal invoice; fallback for missed webhooks.
export async function pollPaypalInvoices(): Promise<void> {
  if (!getPaypalClient()) return;
  for (const link of listPaypalLinksByStatus([...PAYPAL_OPEN_STATUSES])) {
    await refreshFromPaypal(link.paypalId);
  }
}

// Handles a webhook call. The event is only used as a hint: the invoice's
// real status is always fetched from PayPal. Returns false if the call could
// not be verified as coming from PayPal.
export async function handlePaypalWebhook(
  headers: Headers,
  event: { event_type?: string; resource?: Record<string, unknown> },
): Promise<boolean> {
  const client = getPaypalClient();
  if (!client) return false;
  if (!(await client.verifyWebhook(headers, event))) return false;
  if (!String(event.event_type || "").startsWith("INVOICING.INVOICE.")) {
    return true;
  }
  const resource = event.resource || {};
  const invoice = (resource.invoice as Record<string, unknown> | undefined) ??
    resource;
  const id = typeof invoice.id === "string" ? invoice.id : undefined;
  if (id) await refreshFromPaypal(id);
  return true;
}

// For the invoice page: the PayPal side of an invoice, if any.
export function paypalInfo(invoiceId: string) {
  const link = getPaypalLink(invoiceId);
  if (!link) return undefined;
  return {
    status: link.status,
    payerUrl: link.payerUrl,
    paypalNumber: link.paypalNumber || undefined,
    lastError: link.lastError,
    updatedAt: link.updatedAt,
  };
}
