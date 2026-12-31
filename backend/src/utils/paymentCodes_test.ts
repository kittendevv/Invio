import { getInvoiceLabels } from "../i18n/translations.ts";
import type { BusinessSettings, InvoiceWithDetails } from "../types/index.ts";
import {
  buildPaymentCodes,
  type PaymentCodeProvider,
  PROVIDERS,
} from "./paymentCodes.ts";

function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

const { labels } = getInvoiceLabels("en");
const invoice = {
  id: "inv-1",
  invoiceNumber: "INV-1",
  status: "sent",
  documentType: "invoice",
  total: 30,
  items: [],
} as unknown as InvoiceWithDetails;
const settings: BusinessSettings = {
  companyName: "Test Company",
  currency: "EUR",
  girocodeEnabled: "true",
  bankIban: "DE89 3704 0044 0532 0130 00",
  nanoAddress:
    "nano_3i1aq1cchnmbn9x5rsbap8b15akfh7wj7pwskuzi7ahz8oq6cobd99d4r3b7",
};

const ids = (inv: InvoiceWithDetails, currency: string) =>
  buildPaymentCodes({ invoice: inv, settings, currency, labels }).map((c) =>
    c.id
  );

Deno.test("a code appears only for its currency", () => {
  assert(ids(invoice, "EUR").join() === "girocode", "EUR: GiroCode only");
  assert(ids(invoice, "xno").join() === "nano", "XNO: Nano only");
  assert(ids(invoice, "USD").length === 0, "USD: no code");
});

Deno.test("settled invoices and other documents get no code", () => {
  for (const status of ["paid", "complete", "voided"]) {
    const inv = { ...invoice, status } as InvoiceWithDetails;
    assert(ids(inv, "XNO").length === 0, `${status}: no code`);
  }
  for (const documentType of ["quote", "credit_note"]) {
    const inv = { ...invoice, documentType } as InvoiceWithDetails;
    assert(ids(inv, "EUR").length === 0, `${documentType}: no code`);
  }
});

Deno.test("each code carries a QR image, caption and its side", () => {
  const [giro] = buildPaymentCodes({
    invoice,
    settings,
    currency: "EUR",
    labels,
  });
  assert(giro.payQr.startsWith("data:image/svg+xml;base64,"), "QR image");
  assert(giro.payLogo?.startsWith("data:image/"), "GiroCode logo");
  assert(giro.payCaption === labels.girocodeLabel, "caption from labels");
  assert(giro.side === "left" && !giro.payLink, "left, no link");
});

Deno.test("a new provider is one entry: rules, QR and link come for free", () => {
  const example: PaymentCodeProvider = {
    id: "example",
    side: "right",
    currency: "USD",
    alt: "Example",
    caption: () => "Pay with Example",
    payload: ({ invoice }) => {
      const url = `https://pay.example/${invoice.invoiceNumber}`;
      return { text: url, link: url };
    },
  };
  const providers = [...PROVIDERS, example];
  const codes = buildPaymentCodes(
    { invoice, settings, currency: "USD", labels },
    providers,
  );
  assert(codes.length === 1 && codes[0].id === "example", "only example");
  assert(codes[0].payLink === "https://pay.example/INV-1", "link kept");
  const paid = { ...invoice, status: "paid" } as InvoiceWithDetails;
  assert(
    buildPaymentCodes(
      { invoice: paid, settings, currency: "USD", labels },
      providers,
    ).length === 0,
    "shared rule: no code once paid",
  );
});
