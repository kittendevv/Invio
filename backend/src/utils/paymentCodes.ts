// Payment QR codes printed under an invoice, one provider per payment method.
//
// A provider only says what its code encodes and where it sits; the rules
// every code shares (invoices only, never once settled, the currency the
// method can be paid in) and the QR and logo rendering live here. Adding a
// method is one entry in PROVIDERS, and templates show it without changes
// through `paymentCodesLeft` / `paymentCodesRight`.
import type { InvoiceLabels } from "../i18n/translations.ts";
import type { BusinessSettings, InvoiceWithDetails } from "../types/index.ts";
import { getPaypalLink } from "../controllers/paypalLinks.ts";
import { buildEpcPayload } from "./girocode.ts";
import { buildNanoUri } from "./nano.ts";
import { PAYPAL_OPEN_STATUSES } from "./paypal.ts";
import { logoDataUrl, type PaymentLogo, qrDataUrl } from "./qrcode.ts";

export type PaymentCodeSide = "left" | "right";

export interface PaymentCodeInput {
  invoice: InvoiceWithDetails;
  settings: BusinessSettings | undefined;
  currency: string;
  labels: InvoiceLabels;
}

// What a provider encodes: the QR text, and a link when the code can also be
// clicked in a PDF or HTML invoice.
export interface PaymentCodePayload {
  text: string;
  link?: string;
}

export interface PaymentCodeProvider {
  id: string;
  side: PaymentCodeSide;
  // Only on invoices in this currency; any currency when left out.
  currency?: string;
  logo?: PaymentLogo;
  logoClass?: string;
  alt: string;
  caption: (labels: InvoiceLabels) => string;
  // Undefined when the method is not set up or the data cannot form a code.
  payload: (input: PaymentCodeInput) => PaymentCodePayload | undefined;
}

// One code as templates see it. The `pay` prefix keeps these fields from
// shadowing invoice fields inside a `{{#paymentCodesLeft}}` section.
export interface PaymentCode {
  id: string;
  side: PaymentCodeSide;
  payQr: string;
  payLogo?: string;
  payLogoClass?: string;
  payAlt: string;
  payCaption: string;
  payLink?: string;
}

// Settled invoices need no payment code: "complete" ones were paid before.
const SETTLED = new Set(["paid", "complete", "voided"]);

function isPayableInvoice(invoice: InvoiceWithDetails): boolean {
  return (invoice.documentType ?? "invoice") === "invoice" &&
    !SETTLED.has(String(invoice.status));
}

// GiroCode (EPC QR) for SEPA transfers, when enabled with a valid IBAN. The
// invoice number is the reference.
const girocode: PaymentCodeProvider = {
  id: "girocode",
  side: "left",
  currency: "EUR",
  logo: "girocode",
  logoClass: "pay-logo-girocode",
  alt: "GiroCode",
  caption: (labels) => labels.girocodeLabel,
  payload: ({ invoice, settings }) => {
    if (String(settings?.girocodeEnabled ?? "").toLowerCase() !== "true") {
      return undefined;
    }
    const name = (settings?.bankAccountHolder || "").trim() ||
      (settings?.companyName || "").trim();
    const text = buildEpcPayload({
      name,
      iban: settings?.bankIban || "",
      bic: settings?.bankBic || undefined,
      amount: invoice.total,
      reference: invoice.invoiceNumber,
    });
    return text ? { text } : undefined;
  },
};

// Nano (XNO): a `nano:` URI with the address and the total in raw, which
// Nano wallets scan to prefill the transfer.
const nano: PaymentCodeProvider = {
  id: "nano",
  side: "left",
  currency: "XNO",
  alt: "Nano (XNO)",
  caption: () => "Nano (XNO)",
  payload: ({ invoice, settings }) => {
    const address = (settings?.nanoAddress || "").trim();
    if (!address) return undefined;
    const text = buildNanoUri(address, invoice.total);
    return text ? { text } : undefined;
  },
};

// Payment link of the linked PayPal invoice while it can still be paid.
function paypalPayUrl(invoice: InvoiceWithDetails): string | undefined {
  if (!invoice.id) return undefined;
  if (invoice.status !== "sent" && invoice.status !== "overdue") {
    return undefined;
  }
  try {
    const link = getPaypalLink(invoice.id);
    if (!link?.payerUrl || !PAYPAL_OPEN_STATUSES.has(link.status)) {
      return undefined;
    }
    return link.payerUrl;
  } catch {
    return undefined; // e.g. rendering without a database
  }
}

const paypal: PaymentCodeProvider = {
  id: "paypal",
  side: "right",
  logo: "paypal",
  alt: "PayPal",
  caption: (labels) => labels.paypalLabel,
  payload: ({ invoice }) => {
    const url = paypalPayUrl(invoice);
    return url ? { text: url, link: url } : undefined;
  },
};

export const PROVIDERS: readonly PaymentCodeProvider[] = [
  girocode,
  nano,
  paypal,
];

// The codes that apply to this invoice, in PROVIDERS order.
export function buildPaymentCodes(
  input: PaymentCodeInput,
  providers: readonly PaymentCodeProvider[] = PROVIDERS,
): PaymentCode[] {
  if (!isPayableInvoice(input.invoice)) return [];
  const currency = input.currency.toUpperCase();
  const codes: PaymentCode[] = [];
  for (const provider of providers) {
    if (provider.currency && provider.currency !== currency) continue;
    const payload = provider.payload(input);
    if (!payload) continue;
    codes.push({
      id: provider.id,
      side: provider.side,
      payQr: qrDataUrl(payload.text),
      payLogo: provider.logo ? logoDataUrl(provider.logo) : undefined,
      payLogoClass: provider.logoClass,
      payAlt: provider.alt,
      payCaption: provider.caption(input.labels),
      payLink: payload.link,
    });
  }
  return codes;
}
