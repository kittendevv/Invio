// Turns the free-text "tax ID" and "bank account" settings into the
// structured identifiers that e-invoice formats expect.

/**
 * A party's tax registration as e-invoices know it:
 * - "VA": VAT identifier with its country prefix (EN 16931 BT-31 / BT-48)
 * - "FC": national tax number, e.g. a German Steuernummer (BT-32, seller only)
 */
export type TaxRegistration = { scheme: "VA" | "FC"; id: string };

/**
 * Classifies a tax ID setting. A VAT ID may be entered with or without its
 * country prefix ("DE123456789" or "123456789"); the prefix is added only when
 * missing. Values that cannot be a VAT ID (e.g. "20123/02819") are national
 * tax numbers.
 */
export function taxRegistration(
  taxId: string | undefined | null,
  countryCode: string | undefined | null,
): TaxRegistration | undefined {
  const raw = (taxId ?? "").trim();
  if (!raw) return undefined;
  const country = (countryCode || "DE").trim().toUpperCase();
  // VAT IDs are written with spaces, dots or dashes for readability
  const compact = raw.replace(/[\s.\-]/g, "").toUpperCase();

  let vat: string | undefined;
  if (/^[A-Z]{2}[0-9A-Z+*]{2,13}$/.test(compact)) {
    vat = compact; // already has a country prefix
  } else if (/^[0-9][0-9A-Z+*]{1,12}$/.test(compact)) {
    vat = (country === "GR" ? "EL" : country) + compact;
  }
  // German VAT IDs are DE + 9 digits; anything else is a Steuernummer
  if (vat?.startsWith("DE") && !/^DE\d{9}$/.test(vat)) vat = undefined;

  return vat ? { scheme: "VA", id: vat } : { scheme: "FC", id: raw };
}

/** IBAN checksum (ISO 13616 mod 97) */
export function isValidIban(iban: string): boolean {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const digits = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of digits) remainder = (remainder * 10 + Number(d)) % 97;
  }
  return remainder === 1;
}

/**
 * Finds the IBAN and BIC in the free-text bank account setting, which is
 * often written for people, e.g. "Bank\nIBAN: DE89 3704 ...\nBIC: COBADEFFXXX".
 * Only an IBAN with a valid checksum is returned.
 */
export function parseBankAccount(
  text: string | undefined | null,
): { iban?: string; bic?: string } {
  const s = (text ?? "").toUpperCase();
  if (!s.trim()) return {};

  let iban: string | undefined;
  // Groups of up to 4 characters separated by single spaces; the match may
  // run into the following word, so shorten it until the checksum fits
  const candidates = s.matchAll(/(?<![A-Z0-9])[A-Z]{2}\d{2}(?: ?[A-Z0-9]){11,30}/g);
  for (const m of candidates) {
    const compact = m[0].replace(/ /g, "");
    for (let len = Math.min(compact.length, 34); len >= 15; len--) {
      if (isValidIban(compact.slice(0, len))) {
        iban = compact.slice(0, len);
        break;
      }
    }
    if (iban) break;
  }

  const bicMatch = s.match(
    /(?<![A-Z0-9])(?:BIC|SWIFT(?:[- ]?BIC)?|SWIFT[- ]?CODE)\s*[:.]?\s*([A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?)(?![A-Z0-9])/,
  );

  return { iban, bic: bicMatch?.[1] };
}

/** The setting on one line, for formats that take the account as plain text */
export function bankAccountOneLine(text: string): string {
  return text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join(", ");
}
