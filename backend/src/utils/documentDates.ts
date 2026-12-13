/**
 * Formats a document date (issue/due date) with the date format setting.
 * Issue/due dates are stored as UTC midnight; reading the UTC parts keeps the
 * server's timezone from shifting them by a day.
 */
export function formatDocumentDate(
  d?: Date | string | null,
  format: string = "YYYY-MM-DD",
): string | undefined {
  if (!d) return undefined;
  const date = new Date(d);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");

  if (format === "DD.MM.YYYY") {
    return `${day}.${month}.${year}`;
  }
  // Default to YYYY-MM-DD
  return `${year}-${month}-${day}`;
}
