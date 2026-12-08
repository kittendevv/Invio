// GiroCode / EPC QR code (EPC069-12, "SEPA Credit Transfer" QR).
// Banking apps across the SEPA area scan it and prefill a transfer with the
// beneficiary, IBAN, amount and payment reference.
import { qrDataUrl } from "./qrcode.ts";

export interface GirocodeData {
  name: string;
  iban: string;
  bic?: string;
  amount: number;
  reference?: string;
}

const MAX_NAME = 70;
const MAX_REFERENCE = 140;
const MAX_PAYLOAD_BYTES = 331;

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

export function normalizeBic(raw?: string): string {
  return String(raw ?? "").replace(/\s+/g, "").toUpperCase();
}

export function isValidBic(raw?: string): boolean {
  return /^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(normalizeBic(raw));
}

// Builds the EPC payload (version 002, UTF-8). Returns undefined when the
// data cannot form a valid code.
export function buildEpcPayload(data: GirocodeData): string | undefined {
  const name = data.name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME);
  const iban = normalizeIban(data.iban);
  const bic = isValidBic(data.bic) ? normalizeBic(data.bic) : "";
  const amount = Math.round(data.amount * 100) / 100;
  if (!name || !isValidIban(iban)) return undefined;
  if (!(amount >= 0.01 && amount <= 999999999.99)) return undefined;
  const reference = (data.reference ?? "").replace(/\s+/g, " ").trim()
    .slice(0, MAX_REFERENCE);

  const payload = [
    "BCD", // service tag
    "002", // version
    "1", // character set: UTF-8
    "SCT", // SEPA credit transfer
    bic,
    name,
    iban,
    `EUR${amount.toFixed(2)}`,
    "", // purpose code
    "", // structured creditor reference
    reference, // unstructured remittance information
  ].join("\n");

  if (new TextEncoder().encode(payload).length > MAX_PAYLOAD_BYTES) {
    return undefined;
  }
  return payload;
}

// Data URL of the GiroCode image, or undefined if the data is incomplete.
export function girocodeDataUrl(data: GirocodeData): string | undefined {
  const payload = buildEpcPayload(data);
  if (!payload) return undefined;
  return qrDataUrl(payload);
}
