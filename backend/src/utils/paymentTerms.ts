import { formatDocumentDate } from "./documentDates.ts";

const PLACEHOLDER = /\{(DUE_DATE|DAYS)\}/gi;

function utcDay(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) /
    86_400_000;
}

/**
 * Fills in the placeholders of a payment terms text:
 * - {DUE_DATE}: the due date, in the date format setting
 * - {DAYS}: the number of days from the issue date to the due date
 *
 * A text that uses a placeholder is left out (undefined) when the document
 * has no due date, rather than printing an incomplete sentence.
 */
export function renderPaymentTerms(
  text: string | undefined | null,
  issueDate: Date | string | undefined | null,
  dueDate: Date | string | undefined | null,
  dateFormat?: string,
): string | undefined {
  if (!text || !text.trim()) return undefined;
  if (!new RegExp(PLACEHOLDER.source, "i").test(text)) return text;
  if (!dueDate) return undefined;
  const due = new Date(dueDate);
  const days = issueDate
    ? String(utcDay(due) - utcDay(new Date(issueDate)))
    : "";
  return text.replace(
    PLACEHOLDER,
    (_m, key: string) =>
      key.toUpperCase() === "DUE_DATE"
        ? formatDocumentDate(due, dateFormat) ?? ""
        : days,
  );
}

/**
 * The payment terms of an invoice (its own text, else the settings' default)
 * with the placeholders filled in.
 */
export function invoicePaymentTerms(
  invoice: {
    paymentTerms?: string | null;
    issueDate?: Date | string | null;
    dueDate?: Date | string | null;
  },
  settings: { paymentTerms?: string; dateFormat?: string } | undefined,
  dateFormat?: string,
): string | undefined {
  return renderPaymentTerms(
    invoice.paymentTerms || settings?.paymentTerms,
    invoice.issueDate,
    invoice.dueDate,
    dateFormat ?? settings?.dateFormat,
  );
}
