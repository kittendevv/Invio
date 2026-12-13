import { formatDate } from "./date";

const PLACEHOLDER = /\{(DUE_DATE|DAYS)\}/gi;

function utcDay(d: Date): number {
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 86_400_000;
}

/**
 * Payment terms as the PDF shows them (same rules as the backend's
 * renderPaymentTerms): {DUE_DATE} becomes the due date in the date format
 * setting, {DAYS} the days from the issue to the due date. A text with a
 * placeholder is left out (undefined) when there is no due date.
 */
export function renderPaymentTerms(
  text: string | null | undefined,
  issueDate: string | Date | null | undefined,
  dueDate: string | Date | null | undefined,
  dateFormat?: string,
): string | undefined {
  if (!text || !text.trim()) return undefined;
  if (!new RegExp(PLACEHOLDER.source, "i").test(text)) return text;
  if (!dueDate) return undefined;
  const due = new Date(dueDate);
  const days = issueDate ? String(utcDay(due) - utcDay(new Date(issueDate))) : "";
  return text.replace(PLACEHOLDER, (_m, key: string) => (key.toUpperCase() === "DUE_DATE" ? formatDate(due, dateFormat) : days));
}
