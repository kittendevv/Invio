// IBAN/BIC checks for the GiroCode settings. The backend repeats these when
// it renders the code; this only gives early feedback in the form.

export function normalizeIban(raw?: string): string {
  return String(raw ?? "").replace(/\s+/g, "").toUpperCase();
}

// ISO 13616 structure plus the mod-97 check digits.
export function isValidIban(raw?: string): boolean {
  const iban = normalizeIban(raw);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const digits = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of digits) {
      remainder = (remainder * 10 + Number(d)) % 97;
    }
  }
  return remainder === 1;
}

export function isValidBic(raw?: string): boolean {
  const bic = String(raw ?? "").replace(/\s+/g, "").toUpperCase();
  return /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic);
}
