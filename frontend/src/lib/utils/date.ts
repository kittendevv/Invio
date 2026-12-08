/**
 * Format a date using the "Date Format" setting (Settings → Localization).
 *
 * Invoice issue/due dates are stored as UTC midnight, so by default the UTC
 * parts are used; otherwise browsers west of UTC would show the previous day.
 * Pass `utc = false` for real timestamps (e.g. updatedAt) to show local time.
 */
export function formatDate(
  d: string | Date | null | undefined,
  format: string = "YYYY-MM-DD",
  utc = true,
): string {
  if (!d) return "";
  const dt = typeof d === "string" ? new Date(d) : d;
  if (Number.isNaN(dt.getTime())) return "";
  const year = utc ? dt.getUTCFullYear() : dt.getFullYear();
  const month = String((utc ? dt.getUTCMonth() : dt.getMonth()) + 1).padStart(2, "0");
  const day = String(utc ? dt.getUTCDate() : dt.getDate()).padStart(2, "0");
  if (format === "DD.MM.YYYY") {
    return `${day}.${month}.${year}`;
  }
  return `${year}-${month}-${day}`;
}

/**
 * Reads a date typed in the "Date Format" setting and returns it as
 * YYYY-MM-DD (the value the API and <input type="date"> use).
 * - DD.MM.YYYY also accepts single-digit day/month ("1.2.2026"), a two-digit
 *   year (20xx) and "/" or "-" as separators.
 * - YYYY-MM-DD also accepts single-digit month/day.
 * Returns "" for empty text and null for text that is not a real date.
 */
export function parseDateInput(text: string, format: string = "YYYY-MM-DD"): string | null {
  const s = text.trim();
  if (!s) return "";
  let y: number, m: number, d: number;
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const dmy = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/);
  if (format === "DD.MM.YYYY" && dmy) {
    d = Number(dmy[1]);
    m = Number(dmy[2]);
    y = Number(dmy[3]) + (dmy[3].length === 2 ? 2000 : 0);
  } else if (iso) {
    // ISO dates are unambiguous, so they are accepted in either format
    y = Number(iso[1]);
    m = Number(iso[2]);
    d = Number(iso[3]);
  } else {
    return null;
  }
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
