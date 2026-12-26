import type { DB } from "sqlite";
import type { Customer } from "../types/index.ts";

// An issued document keeps the customer and company details it was issued
// with, so later edits to the customer or the settings don't alter it. They
// are stored as JSON in invoices.customer_snapshot and invoices.company_snapshot;
// NULL (drafts) means "use the current details".

// Settings that identify the company, tell the customer where to pay, or are
// printed as text on the document (defaultNotes, if it has no notes).
// Appearance (logo, template, colours, formats) always follows the settings.
const COMPANY_KEYS = [
  "companyName",
  "companyAddress",
  "companyCity",
  "companyPostalCode",
  "companyCountryCode",
  "companyEmail",
  "companyPhone",
  "companyTaxId",
  "paymentMethods",
  "bankAccount",
  "bankAccountHolder",
  "bankIban",
  "bankBic",
  "nanoAddress",
  "defaultNotes",
];

const COMPANY_SQL = `(
  SELECT json_group_object(key, value) FROM settings
  WHERE key IN (${COMPANY_KEYS.map((k) => `'${k}'`).join(", ")})
)`;

const CUSTOMER_SQL = `(
  SELECT json_object(
    'name', c.name, 'contactName', c.contact_name, 'email', c.email,
    'phone', c.phone, 'address', c.address, 'city', c.city,
    'postalCode', c.postal_code, 'region', c.region,
    'countryCode', c.country_code, 'taxId', c.tax_id
  ) FROM customers c WHERE c.id = invoices.customer_id
)`;

/** Store the current details of the document's customer on the document. */
export function freezeCustomer(db: DB, invoiceId: string): void {
  db.query(
    `UPDATE invoices SET customer_snapshot = ${CUSTOMER_SQL} WHERE id = ?`,
    [invoiceId],
  );
}

/** Store the current customer and company details on a document being issued. */
export function freezeDocument(db: DB, invoiceId: string): void {
  freezeCustomer(db, invoiceId);
  db.query(
    `UPDATE invoices SET company_snapshot = ${COMPANY_SQL} WHERE id = ?`,
    [invoiceId],
  );
}

/** Let the document follow the current details again (back to draft). */
export function unfreezeDocument(db: DB, invoiceId: string): void {
  db.query(
    `UPDATE invoices SET customer_snapshot = NULL, company_snapshot = NULL
     WHERE id = ?`,
    [invoiceId],
  );
}

/**
 * Freeze documents issued before snapshots existed. Their original details
 * are unknown, so they get the current ones.
 */
export function backfillDocumentSnapshots(db: DB): void {
  for (
    const [column, sql] of [
      ["customer_snapshot", CUSTOMER_SQL],
      ["company_snapshot", COMPANY_SQL],
    ]
  ) {
    db.query(
      `UPDATE invoices SET ${column} = ${sql}
       WHERE ${column} IS NULL AND status != 'draft'`,
    );
    if (db.changes > 0) {
      console.log(`  Stored ${column} on ${db.changes} existing document(s).`);
    }
  }
}

/** The customer as it appears on the document. */
export function applyCustomerSnapshot<T extends Customer>(
  db: DB,
  invoiceId: string,
  customer: T,
): T {
  const rows = db.query(
    "SELECT customer_snapshot FROM invoices WHERE id = ?",
    [invoiceId],
  );
  const raw = rows[0]?.[0];
  if (!raw) return customer;
  const snapshot = Object.fromEntries(
    Object.entries(JSON.parse(String(raw))).map((
      [key, value],
    ) => [key, value ?? undefined]),
  );
  return { ...customer, ...snapshot };
}

/**
 * Replace the company details in a settings map with those the document was
 * issued with. A detail that wasn't set back then is removed.
 */
export function applyCompanySnapshot(
  db: DB,
  invoiceId: string,
  settings: Record<string, string>,
): void {
  const rows = db.query(
    "SELECT company_snapshot FROM invoices WHERE id = ?",
    [invoiceId],
  );
  const raw = rows[0]?.[0];
  if (!raw) return;
  for (const key of COMPANY_KEYS) delete settings[key];
  Object.assign(settings, JSON.parse(String(raw)));
}
