import { getDatabase } from "../database/init.ts";

// Row of paypal_invoices: the PayPal invoice created for an Invio invoice.
export interface PaypalLink {
  invoiceId: string;
  paypalId: string;
  payerUrl?: string;
  status: string;
  amount: string;
  currency: string;
  paypalNumber: string;
  lastError?: string;
  updatedAt: string;
}

const COLUMNS =
  "invoice_id, paypal_id, payer_url, status, amount, currency, paypal_number, last_error, updated_at";

function toLink(row: unknown[]): PaypalLink {
  return {
    invoiceId: String(row[0]),
    paypalId: String(row[1]),
    payerUrl: row[2] ? String(row[2]) : undefined,
    status: String(row[3]),
    amount: String(row[4]),
    currency: String(row[5]),
    paypalNumber: String(row[6]),
    lastError: row[7] ? String(row[7]) : undefined,
    updatedAt: String(row[8]),
  };
}

export function getPaypalLink(invoiceId: string): PaypalLink | undefined {
  const rows = getDatabase().query(
    `SELECT ${COLUMNS} FROM paypal_invoices WHERE invoice_id = ?`,
    [invoiceId],
  ) as unknown[][];
  return rows.length ? toLink(rows[0]) : undefined;
}

export function getPaypalLinkByPaypalId(
  paypalId: string,
): PaypalLink | undefined {
  const rows = getDatabase().query(
    `SELECT ${COLUMNS} FROM paypal_invoices WHERE paypal_id = ?`,
    [paypalId],
  ) as unknown[][];
  return rows.length ? toLink(rows[0]) : undefined;
}

export function listPaypalLinksByStatus(statuses: string[]): PaypalLink[] {
  if (statuses.length === 0) return [];
  const rows = getDatabase().query(
    `SELECT ${COLUMNS} FROM paypal_invoices WHERE status IN (${
      statuses.map(() => "?").join(", ")
    })`,
    statuses,
  ) as unknown[][];
  return rows.map(toLink);
}

export function savePaypalLink(link: Omit<PaypalLink, "updatedAt">): void {
  getDatabase().query(
    `INSERT INTO paypal_invoices (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(invoice_id) DO UPDATE SET
       paypal_id = excluded.paypal_id, payer_url = excluded.payer_url,
       status = excluded.status, amount = excluded.amount,
       currency = excluded.currency, paypal_number = excluded.paypal_number,
       last_error = excluded.last_error, updated_at = excluded.updated_at`,
    [
      link.invoiceId,
      link.paypalId,
      link.payerUrl ?? null,
      link.status,
      link.amount,
      link.currency,
      link.paypalNumber,
      link.lastError ?? null,
      new Date().toISOString(),
    ],
  );
}

export function updatePaypalLinkStatus(
  invoiceId: string,
  status: string,
  lastError?: string,
): void {
  getDatabase().query(
    "UPDATE paypal_invoices SET status = ?, last_error = ?, updated_at = ? WHERE invoice_id = ?",
    [status, lastError ?? null, new Date().toISOString(), invoiceId],
  );
}

export function setPaypalLinkError(invoiceId: string, error?: string): void {
  getDatabase().query(
    "UPDATE paypal_invoices SET last_error = ?, updated_at = ? WHERE invoice_id = ?",
    [error ?? null, new Date().toISOString(), invoiceId],
  );
}

export function deletePaypalLink(invoiceId: string): void {
  getDatabase().query("DELETE FROM paypal_invoices WHERE invoice_id = ?", [
    invoiceId,
  ]);
}
