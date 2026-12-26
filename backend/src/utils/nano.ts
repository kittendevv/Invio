// Nano (XNO) payment QR code. Nano wallets scan a `nano:` URI and prefill a
// transfer to the address with the amount, given in raw (1 XNO = 10^30 raw):
// https://docs.nano.org/integration-guides/the-basics/#uri-and-qr-code-standards
import { qrDataUrl } from "./qrcode.ts";

// nano_ (or the legacy xrb_) prefix, then 60 characters of Nano's base32
// alphabet: 52 for the public key, 8 for the checksum. The first public-key
// character can only be 1 or 3.
const ADDRESS = /^(nano|xrb)_[13][13456789abcdefghijkmnopqrstuwxyz]{59}$/;
const RAW_DIGITS = 30;

export function normalizeNanoAddress(raw?: string): string {
  return String(raw ?? "").trim().toLowerCase();
}

// Checks the address shape (prefix, alphabet, length). The checksum needs
// BLAKE2b with a 5-byte output, which wallets verify when they scan the code.
export function isValidNanoAddress(raw?: string): boolean {
  return ADDRESS.test(normalizeNanoAddress(raw));
}

// XNO amount to raw as an exact integer string, without floating point:
// 12.5 -> "12500000000000000000000000000000". Undefined if not positive.
export function xnoToRaw(amount: number): string | undefined {
  if (!Number.isFinite(amount) || amount <= 0) return undefined;
  // Invoice totals are rounded to cents or a few decimals; 12 digits keeps
  // every one of them and drops binary noise such as 0.1 + 0.2.
  const [whole, fraction = ""] = amount.toFixed(12).split(".");
  const digits = (whole + fraction.padEnd(RAW_DIGITS, "0"))
    .replace(/^0+/, "");
  return digits || undefined;
}

export function buildNanoUri(
  address: string,
  amount: number,
): string | undefined {
  const account = normalizeNanoAddress(address);
  if (!isValidNanoAddress(account)) return undefined;
  const raw = xnoToRaw(amount);
  if (!raw) return undefined;
  return `nano:${account}?amount=${raw}`;
}

// Data URL of the Nano payment QR code, or undefined if the data is incomplete.
export function nanoQrDataUrl(
  address: string,
  amount: number,
): string | undefined {
  const uri = buildNanoUri(address, amount);
  return uri ? qrDataUrl(uri) : undefined;
}
