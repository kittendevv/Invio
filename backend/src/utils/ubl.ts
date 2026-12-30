// Utility to generate UBL 2.1 XML compliant with PEPPOL BIS Billing 3.0
// using the existing invoice, customer, and settings data.
//
// Scope: We generate a standards-aligned subset that covers all mandatory
// fields and commonly required recommended fields for successful exchange.
// If certain optional identifiers (like PEPPOL endpoint IDs) are not
// configured, the XML remains valid but omits those elements.

import { BusinessSettings, InvoiceWithDetails } from "../types/index.ts";
import {
  computeXmlTotals,
  priceDecimals,
  quantityDecimals,
} from "./xmlTotals.ts";
import { invoicePaymentTerms } from "./paymentTerms.ts";
import {
  bankAccountOneLine,
  parseBankAccount,
  taxRegistration,
} from "./xmlIdentifiers.ts";

type Maybe<T> = T | undefined | null;

// Basic XML escape for text nodes/attributes
function xmlEscape(v: Maybe<string | number | boolean>): string {
  if (v === undefined || v === null) return "";
  const s = String(v);
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function fmtDate(d?: Date): string | undefined {
  if (!d) return undefined;
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function _fmtAmount(n: number, currency: string): string {
  // UBL requires a decimal with a currencyID attribute; value should be plain decimal
  // We'll fix to 2 fraction digits for currencies typically used.
  return `<cbc:Amount currencyID="${xmlEscape(currency)}">${
    n.toFixed(2)
  }</cbc:Amount>`;
}

function amountTag(name: string, n: number, currency: string): string {
  return `<cbc:${name} currencyID="${xmlEscape(currency)}">${
    n.toFixed(2)
  }</cbc:${name}>`;
}

function decimals(n: number): string {
  return (Math.round(n * 100) / 100).toFixed(2);
}

function safeCurrency(biz: BusinessSettings, invCurrency?: string): string {
  return (invCurrency || biz.currency || "USD").toUpperCase();
}

function splitAddress(addr?: string): {
  street?: string;
  city?: string;
  postalZone?: string;
  countryCode?: string;
} {
  // Best-effort parse: expect lines like "Street, City, Region Postal, COUNTRY"
  // We keep it simple: first comma -> street; last token with 2-3 uppercase -> country code if matches.
  if (!addr) return {};
  const parts = addr.split(",").map((s) => s.trim()).filter(Boolean);
  const out: {
    street?: string;
    city?: string;
    postalZone?: string;
    countryCode?: string;
  } = {};
  if (parts.length > 0) out.street = parts[0];
  if (parts.length > 1) out.city = parts[1];
  if (parts.length > 2) {
    // Try to find a postal code in the remainder (any 3-10 alnum token)
    const rest = parts.slice(2).join(" ");
    const m = rest.match(/([A-Z0-9\- ]{3,10})$/i);
    if (m) out.postalZone = m[1].trim();
  }
  // Country code heuristic: last 2 letters token
  const last = parts[parts.length - 1] || "";
  const cc = last.trim().toUpperCase();
  if (/^[A-Z]{2,3}$/.test(cc)) {
    out.countryCode = cc.length === 3 ? cc.slice(0, 2) : cc;
  }
  return out;
}

export interface UBLGenerationOptions {
  // Optionally include PEPPOL Endpoint IDs if configured in settings
  sellerEndpointId?: string; // e.g. 0192:123456785
  sellerEndpointSchemeId?: string; // e.g. 0192
  // For buyer, we try to infer from customer fields if provided here
  buyerEndpointId?: string;
  buyerEndpointSchemeId?: string;
  // Seller country code fallback
  sellerCountryCode?: string; // ISO 3166-1 alpha-2
  buyerCountryCode?: string;
}

export function generateUBLInvoiceXML(
  invoice: InvoiceWithDetails,
  business: BusinessSettings,
  options: UBLGenerationOptions = {},
): string {
  const currency = safeCurrency(business, invoice.currency);
  const issueDate = fmtDate(invoice.issueDate) || fmtDate(new Date());
  // A credit note is its own UBL document type (CreditNote-2) with
  // CreditNoteLine/CreditedQuantity lines and no header DueDate.
  const isCreditNote = invoice.documentType === "credit_note";
  const docName = isCreditNote ? "CreditNote" : "Invoice";
  const dueDate = isCreditNote ? undefined : fmtDate(invoice.dueDate);

  const sellerAddress = splitAddress(business.companyAddress);
  if (!sellerAddress.countryCode && options.sellerCountryCode) {
    sellerAddress.countryCode = options.sellerCountryCode.toUpperCase();
  }
  const buyerAddress = splitAddress(invoice.customer.address);
  if (!buyerAddress.countryCode && options.buyerCountryCode) {
    buyerAddress.countryCode = options.buyerCountryCode.toUpperCase();
  }
  if (business.companyCountryCode) sellerAddress.countryCode = business.companyCountryCode.toUpperCase();
  if (invoice.customer.countryCode) buyerAddress.countryCode = invoice.customer.countryCode.toUpperCase();
  // The forms store city and postal code in their own fields; the one-line
  // address is only a fallback (same as the Factur-X export).
  if (business.companyCity) sellerAddress.city = business.companyCity;
  if (business.companyPostalCode) sellerAddress.postalZone = business.companyPostalCode;
  if (invoice.customer.city) buyerAddress.city = invoice.customer.city;
  if (invoice.customer.postalCode) buyerAddress.postalZone = invoice.customer.postalCode;

  // Line net amounts, VAT breakdown, discount allowances and totals that
  // satisfy the EN 16931 calculation rules
  const totals = computeXmlTotals(invoice);

  // VAT IDs need their country prefix; a national tax number (FC) is only
  // known for the seller (BT-32)
  const sellerTax = taxRegistration(business.companyTaxId, sellerAddress.countryCode);
  const buyerTax = taxRegistration(invoice.customer.taxId, buyerAddress.countryCode);
  const buyerVatId = buyerTax?.scheme === "VA" ? buyerTax.id : undefined;

  // Header with Note in correct position (before DocumentCurrencyCode)
  const notes = invoice.notes || business.defaultNotes;
  const header = [
    `<cbc:CustomizationID>urn:cen.eu:en16931:2017</cbc:CustomizationID>`,
    `<cbc:ProfileID>urn:fdc:peppol.eu:2017:poacc:billing:3.0</cbc:ProfileID>`,
    `<cbc:ID>${xmlEscape(invoice.invoiceNumber)}</cbc:ID>`,
    `<cbc:IssueDate>${issueDate}</cbc:IssueDate>`,
    dueDate ? `<cbc:DueDate>${dueDate}</cbc:DueDate>` : "",
    isCreditNote
      ? `<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>`
      : `<cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>`,
    notes ? `<cbc:Note>${xmlEscape(notes)}</cbc:Note>` : "",
    `<cbc:DocumentCurrencyCode>${xmlEscape(currency)}</cbc:DocumentCurrencyCode>`,
  ].filter(Boolean).join("");

  // BG-3: the invoice this credit note corrects
  const credited = invoice.creditedInvoice;
  const billingReference = isCreditNote && credited
    ? `
  <cac:BillingReference>
    <cac:InvoiceDocumentReference>
      <cbc:ID>${xmlEscape(credited.invoiceNumber)}</cbc:ID>
      ${fmtDate(credited.issueDate) ? `<cbc:IssueDate>${fmtDate(credited.issueDate)}</cbc:IssueDate>` : ""}
    </cac:InvoiceDocumentReference>
  </cac:BillingReference>`
    : "";

  // Supplier party
  const supplierParty = `
  <cac:AccountingSupplierParty>
    <cac:Party>
      ${options.sellerEndpointId ? `<cbc:EndpointID${options.sellerEndpointSchemeId ? ` schemeID="${xmlEscape(options.sellerEndpointSchemeId)}"` : ""}>${xmlEscape(options.sellerEndpointId)}</cbc:EndpointID>` : ""}
      <cac:PartyName><cbc:Name>${xmlEscape(business.companyName)}</cbc:Name></cac:PartyName>
      <cac:PostalAddress>
        ${sellerAddress.street ? `<cbc:StreetName>${xmlEscape(sellerAddress.street)}</cbc:StreetName>` : ""}
        ${sellerAddress.city ? `<cbc:CityName>${xmlEscape(sellerAddress.city)}</cbc:CityName>` : ""}
        ${sellerAddress.postalZone ? `<cbc:PostalZone>${xmlEscape(sellerAddress.postalZone)}</cbc:PostalZone>` : ""}
        <cac:Country><cbc:IdentificationCode>${xmlEscape(sellerAddress.countryCode || "US")}</cbc:IdentificationCode></cac:Country>
      </cac:PostalAddress>
      ${sellerTax ? `<cac:PartyTaxScheme><cbc:CompanyID>${xmlEscape(sellerTax.id)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>${sellerTax.scheme === "VA" ? "VAT" : "FC"}</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : ""}
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${xmlEscape(business.companyName)}</cbc:RegistrationName>
        ${business.companyTaxId ? `<cbc:CompanyID>${xmlEscape(business.companyTaxId)}</cbc:CompanyID>` : ""}
      </cac:PartyLegalEntity>
      ${(business.companyPhone || business.companyEmail) ? `
      <cac:Contact>
        ${business.companyPhone ? `<cbc:Telephone>${xmlEscape(business.companyPhone)}</cbc:Telephone>` : ""}
        ${business.companyEmail ? `<cbc:ElectronicMail>${xmlEscape(business.companyEmail)}</cbc:ElectronicMail>` : ""}
      </cac:Contact>` : ""}
    </cac:Party>
  </cac:AccountingSupplierParty>`;

  // Customer party
  const buyer = invoice.customer;
  const customerParty = `
  <cac:AccountingCustomerParty>
    <cac:Party>
      ${options.buyerEndpointId ? `<cbc:EndpointID${options.buyerEndpointSchemeId ? ` schemeID="${xmlEscape(options.buyerEndpointSchemeId)}"` : ""}>${xmlEscape(options.buyerEndpointId)}</cbc:EndpointID>` : ""}
      <cac:PartyName><cbc:Name>${xmlEscape(buyer.name)}</cbc:Name></cac:PartyName>
      <cac:PostalAddress>
        ${buyerAddress.street ? `<cbc:StreetName>${xmlEscape(buyerAddress.street)}</cbc:StreetName>` : ""}
        ${buyerAddress.city ? `<cbc:CityName>${xmlEscape(buyerAddress.city)}</cbc:CityName>` : ""}
        ${buyerAddress.postalZone ? `<cbc:PostalZone>${xmlEscape(buyerAddress.postalZone)}</cbc:PostalZone>` : ""}
        ${buyer.region ? `<cbc:CountrySubentity>${xmlEscape(buyer.region)}</cbc:CountrySubentity>` : ""}
        <cac:Country><cbc:IdentificationCode>${xmlEscape(buyerAddress.countryCode || "US")}</cbc:IdentificationCode></cac:Country>
      </cac:PostalAddress>
      ${buyerVatId ? `<cac:PartyTaxScheme><cbc:CompanyID>${xmlEscape(buyerVatId)}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme>` : ""}
      <cac:PartyLegalEntity><cbc:RegistrationName>${xmlEscape(buyer.name)}</cbc:RegistrationName></cac:PartyLegalEntity>
      ${(buyer.phone || buyer.email) ? `
      <cac:Contact>
        ${buyer.phone ? `<cbc:Telephone>${xmlEscape(buyer.phone)}</cbc:Telephone>` : ""}
        ${buyer.email ? `<cbc:ElectronicMail>${xmlEscape(buyer.email)}</cbc:ElectronicMail>` : ""}
      </cac:Contact>` : ""}
    </cac:Party>
  </cac:AccountingCustomerParty>`;

  // Payment means: the bank account setting is free text, so a SEPA transfer
  // (58) carries the IBAN found in it, otherwise the text itself (30)
  const account = parseBankAccount(business.bankAccount);
  const accountId = account.iban ||
    (business.bankAccount?.trim() ? bankAccountOneLine(business.bankAccount) : "");
  const paymentMeans = accountId ? `
  <cac:PaymentMeans>
    <cbc:PaymentMeansCode>${account.iban ? "58" : "30"}</cbc:PaymentMeansCode>
    ${dueDate ? `<cbc:PaymentDueDate>${dueDate}</cbc:PaymentDueDate>` : ""}
    <cac:PayeeFinancialAccount><cbc:ID>${xmlEscape(accountId)}</cbc:ID>${account.iban && account.bic ? `<cac:FinancialInstitutionBranch><cbc:ID>${xmlEscape(account.bic)}</cbc:ID></cac:FinancialInstitutionBranch>` : ""}</cac:PayeeFinancialAccount>
  </cac:PaymentMeans>` : "";

  // The invoice's own terms (else the default) with placeholders filled in
  const paymentTerms = invoicePaymentTerms(invoice, business);
  const paymentTermsXml = paymentTerms ? `
  <cac:PaymentTerms>
    <cbc:Note>${xmlEscape(paymentTerms)}</cbc:Note>
  </cac:PaymentTerms>` : "";

  // Document-level allowances (discount) and charges per VAT rate
  const allowanceCharges = totals.allowanceCharges.map((a) => `
  <cac:AllowanceCharge>
    <cbc:ChargeIndicator>${a.charge}</cbc:ChargeIndicator>
    ${a.reasonCode ? `<cbc:AllowanceChargeReasonCode>${a.reasonCode}</cbc:AllowanceChargeReasonCode>` : ""}
    <cbc:AllowanceChargeReason>${xmlEscape(a.reason)}</cbc:AllowanceChargeReason>
    ${amountTag("Amount", a.amount, currency)}
    <cac:TaxCategory>
      <cbc:ID>${a.category}</cbc:ID>
      <cbc:Percent>${decimals(a.rate)}</cbc:Percent>
      <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
    </cac:TaxCategory>
  </cac:AllowanceCharge>`).join("");

  // Tax total
  const taxTotal = `
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="${xmlEscape(currency)}">${decimals(totals.taxTotal)}</cbc:TaxAmount>${totals.taxes.map((t) => `
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="${xmlEscape(currency)}">${decimals(t.basis)}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="${xmlEscape(currency)}">${decimals(t.tax)}</cbc:TaxAmount>
      <cac:TaxCategory>
        <cbc:ID>${t.category}</cbc:ID>
        <cbc:Percent>${decimals(t.rate)}</cbc:Percent>
        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
      </cac:TaxCategory>
    </cac:TaxSubtotal>`).join("")}
  </cac:TaxTotal>`;

  // Monetary totals
  const legalMonetaryTotal = `
  <cac:LegalMonetaryTotal>
    ${amountTag("LineExtensionAmount", totals.lineTotal, currency)}
    ${amountTag("TaxExclusiveAmount", totals.taxBasisTotal, currency)}
    ${amountTag("TaxInclusiveAmount", totals.grandTotal, currency)}
    ${totals.allowanceTotal ? amountTag("AllowanceTotalAmount", totals.allowanceTotal, currency) : ""}
    ${totals.chargeTotal ? amountTag("ChargeTotalAmount", totals.chargeTotal, currency) : ""}
    ${totals.roundingAmount ? amountTag("PayableRoundingAmount", totals.roundingAmount, currency) : ""}
    ${amountTag("PayableAmount", totals.payable, currency)}
  </cac:LegalMonetaryTotal>`;

  // Invoice lines
  const lineTag = isCreditNote ? "CreditNoteLine" : "InvoiceLine";
  const qtyTag = isCreditNote ? "CreditedQuantity" : "InvoicedQuantity";
  const lines = totals.lines.map((line, idx) => `
    <cac:${lineTag}>
      <cbc:ID>${idx + 1}</cbc:ID>
  <cbc:${qtyTag} unitCode="EA">${quantityDecimals(line.quantity)}</cbc:${qtyTag}>
      <cbc:LineExtensionAmount currencyID="${xmlEscape(currency)}">${decimals(line.netAmount)}</cbc:LineExtensionAmount>
      <cac:Item>
        <cbc:Name>${xmlEscape(line.item.description)}</cbc:Name>
        <cac:ClassifiedTaxCategory>
          <cbc:ID>${line.category}</cbc:ID>
          <cbc:Percent>${decimals(line.rate)}</cbc:Percent>
          <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>
        </cac:ClassifiedTaxCategory>
      </cac:Item>
      <cac:Price><cbc:PriceAmount currencyID="${xmlEscape(currency)}">${priceDecimals(line.netUnitPrice)}</cbc:PriceAmount></cac:Price>
    </cac:${lineTag}>`).join("");

  // Assemble XML with correct element order
  return `<?xml version="1.0" encoding="UTF-8"?>
<${docName} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${docName}-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:UBLVersionID>2.1</cbc:UBLVersionID>
  ${header}
  ${billingReference}
  ${supplierParty}
  ${customerParty}
  ${paymentMeans}
  ${paymentTermsXml}
  ${allowanceCharges}
  ${taxTotal}
  ${legalMonetaryTotal}
  ${lines}
</${docName}>`;
}
