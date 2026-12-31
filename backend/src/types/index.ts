import type { PaymentCode } from "../utils/paymentCodes.ts";
export interface Customer {
  id: string;
  name: string;
  contactName?: string;
  email?: string;
  phone?: string;
  address?: string;
  city?: string;
  postalCode?: string;
  region?: string; // state/province/county; required by carriers for some countries (US, CA, AU, ZA, ...)
  countryCode?: string; // ISO 3166-1 alpha-2
  taxId?: string;
  reference?: string; // BuyerReference or order ref
  createdAt: Date;
  customerNumber?: number; // permanent sequential number, assigned at creation
}

export interface Product {
  id: string;
  name: string;
  description?: string;
  unitPrice: number;
  sku?: string;
  unit?: string; // piece, hour, day, kg, m, etc.
  category?: string; // service, goods, subscription, etc.
  taxDefinitionId?: string;
  hsCode?: string;
  countryOfOrigin?: string; // ISO 3166-1 alpha-2
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
  weightG?: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  customerId: string;
  issueDate: Date;
  dueDate?: Date;
  currency: string;
  status: InvoiceStatus;

  // Totals
  subtotal: number;
  discountAmount: number;
  discountPercentage: number;
  taxRate: number;
  taxAmount: number;
  total: number;

  // Tax behavior flags
  pricesIncludeTax?: boolean; // whether unit prices are tax-inclusive
  roundingMode?: string; // 'line' or 'total'

  // Payment and notes
  paymentTerms?: string;
  notes?: string;

  // Locale overrides
  locale?: string;

  // "invoice" (default) or "credit_note". Credit notes store positive
  // amounts; the document type makes them a credit.
  documentType?: DocumentType;
  // For credit notes: the invoice being credited
  creditedInvoiceId?: string;
  // For invoices created from a quote: that quote
  quoteId?: string;

  // System fields
  shareToken: string;
  createdAt: Date;
  updatedAt: Date;
}

export type DocumentType = "invoice" | "credit_note" | "quote";

/**
 * Stored statuses plus derived ones: "overdue" (sent invoice past its due
 * date) and "expired" (sent quote past its valid-until date). Quotes use
 * draft, sent, accepted, declined and expired; the others are for invoices
 * and credit notes.
 */
export type InvoiceStatus =
  | "draft"
  | "sent"
  | "complete"
  | "paid"
  | "overdue"
  | "voided"
  | "accepted"
  | "declined"
  | "expired";

/** Short reference to another invoice (credited invoice, or credit notes of an invoice). */
export interface InvoiceReference {
  id: string;
  invoiceNumber: string;
  issueDate: Date;
  status: Invoice["status"];
  total: number;
}

export interface InvoiceItem {
  id: string;
  invoiceId: string;
  productId?: string;
  description: string;
  quantity: number;
  unit?: string;
  unitPrice: number;
  lineTotal: number;
  notes?: string;
  sortOrder: number;
  taxes?: InvoiceItemTax[];
  // Snapshot of the product's shipping/customs fields when the item was saved (null when unset)
  hsCode?: string | null;
  countryOfOrigin?: string | null;
  lengthMm?: number | null;
  widthMm?: number | null;
  heightMm?: number | null;
  weightG?: number | null;
}

export interface InvoiceAttachment {
  id: string;
  invoiceId: string;
  filename: string;
  filePath: string;
  fileSize: number;
  mimeType: string;
  createdAt: Date;
}

export type TemplateType = "local" | "remote" | "builtin";

export interface Template {
  id: string;
  name: string;
  html: string;
  isDefault: boolean;
  templateType: TemplateType;
  createdAt: Date;
}

export interface Setting {
  key: string;
  value: string;
}

export interface BusinessSettings {
  companyName: string;
  companyAddress?: string;
  companyCity?: string;
  companyPostalCode?: string;
  postalCityFormat?: "auto" | "city-postal" | "postal-city";
  companyEmail?: string;
  companyPhone?: string;
  companyTaxId?: string;
  companyCountryCode?: string; // ISO alpha-2
  currency: string;
  taxLabel?: string; // e.g. "GST", "VAT", "Sales tax"
  logo?: string;
  paymentMethods?: string;
  bankAccount?: string;
  // GiroCode (EPC QR) for SEPA transfers
  girocodeEnabled?: boolean | string;
  bankAccountHolder?: string;
  bankIban?: string;
  bankBic?: string;
  // Nano (XNO) address for the payment QR code on XNO invoices
  nanoAddress?: string;
  paymentTerms?: string;
  defaultNotes?: string;
  locale?: string;
  dateFormat?: string; // fills {DUE_DATE} in the payment terms of XML exports
}

// Normalized tax types
export interface TaxDefinition {
  id: string;
  code?: string;
  name?: string;
  percent: number;
  categoryCode?: string; // UBL: S, Z, E, etc.
  countryCode?: string;
  vendorSpecificId?: string;
  defaultIncluded?: boolean;
  metadata?: string; // JSON string
}

export interface InvoiceItemTax {
  id: string;
  invoiceItemId: string;
  taxDefinitionId?: string;
  percent: number;
  taxableAmount: number;
  amount: number;
  included: boolean;
  sequence?: number;
  note?: string;
}

export interface InvoiceTax {
  id: string;
  invoiceId: string;
  taxDefinitionId?: string;
  percent: number;
  taxableAmount: number;
  taxAmount: number;
}

// =============================================
// Multi-user system types
// =============================================

export const RESOURCES = [
  "invoices",
  "quotes",
  "customers",
  "products",
  "templates",
  "settings",
  "tax_definitions",
  "users",
] as const;

export type Resource = (typeof RESOURCES)[number];

export const ACTIONS = [
  "read",
  "create",
  "update",
  "delete",
  "publish",
  "void",
  "export",
  "install",
] as const;

export type Action = (typeof ACTIONS)[number];

/** Defines which actions are meaningful for each resource */
export const RESOURCE_ACTIONS: Record<Resource, readonly Action[]> = {
  invoices: ["read", "create", "update", "delete", "publish", "void", "export"],
  quotes: ["read", "create", "update", "delete", "publish", "export"],
  customers: ["read", "create", "update", "delete"],
  products: ["read", "create", "update", "delete"],
  templates: ["read", "create", "update", "delete", "install"],
  settings: ["read", "update"],
  tax_definitions: ["read", "create", "update", "delete"],
  users: ["read", "create", "update", "delete"],
};

export interface Permission {
  resource: Resource;
  action: Action;
}

export interface User {
  id: string;
  username: string;
  email?: string;
  displayName?: string;
  isAdmin: boolean;
  isActive: boolean;
  twoFactorEnabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserWithPermissions extends User {
  permissions: Permission[];
}

export interface CreateUserRequest {
  username: string;
  password: string;
  email?: string;
  displayName?: string;
  isAdmin?: boolean;
  permissions?: Permission[];
}

export interface UpdateUserRequest {
  username?: string;
  email?: string;
  displayName?: string;
  password?: string;
  isAdmin?: boolean;
  isActive?: boolean;
  permissions?: Permission[];
}

// Request/Response types for API
export interface CreateInvoiceRequest {
  customerId: string;
  invoiceNumber?: string;
  issueDate?: string | Date;
  dueDate?: string | Date;
  currency?: string;
  status?: InvoiceStatus;

  // Totals (optional, will be calculated if not provided)
  discountAmount?: number;
  discountPercentage?: number;
  taxRate?: number;
  taxDefinitionId?: string | null;

  // Tax behavior flags
  pricesIncludeTax?: boolean;
  roundingMode?: string; // 'line' | 'total'

  // Invoice language; empty/null resolves from customer country and settings
  locale?: string | null;

  // Payment and notes
  paymentTerms?: string;
  notes?: string;

  // Items
  items: {
    productId?: string;
    description: string;
    quantity: number;
    unit?: string;
    unitPrice: number;
    notes?: string;
    // Optional per-line taxes (advanced). If omitted, falls back to invoice-level taxRate
    taxes?: Array<{
      percent: number; // e.g., 20 for 20%
      taxDefinitionId?: string;
      code?: string; // e.g., "S" (standard), "Z" (zero), etc.
      included?: boolean; // whether line unitPrice includes this tax
      note?: string;
    }>;
  }[];
}

export interface UpdateInvoiceRequest extends Partial<CreateInvoiceRequest> {
  id: string;
  paymentMethod?: string; // optionally record payment method when status → 'paid'
}

export interface CreateCustomerRequest {
  name: string;
  contactName?: string;
  email?: string;
  phone?: string;
  address?: string;
  city?: string;
  postalCode?: string;
  region?: string; // state/province/county
  countryCode?: string; // ISO alpha-2
  taxId?: string;
}

export interface CreateProductRequest {
  name: string;
  description?: string;
  unitPrice: number;
  sku?: string;
  unit?: string;
  category?: string;
  taxDefinitionId?: string;
  hsCode?: string | null;
  countryOfOrigin?: string | null; // ISO 3166-1 alpha-2
  lengthMm?: number | null;
  widthMm?: number | null;
  heightMm?: number | null;
  weightG?: number | null;
}

export interface StatusHistoryEntry {
  id: string;
  invoiceId: string;
  status: string;
  changedAt: Date;
  paymentMethod?: string;
  note?: string;
}

export interface InvoiceWithDetails extends Invoice {
  customer: Customer;
  // The customer's current address to send to; `customer` holds the details
  // the document was issued with
  currentCustomerEmail?: string;
  items: InvoiceItem[];
  attachments?: InvoiceAttachment[];
  taxes?: InvoiceTax[];
  statusHistory?: StatusHistoryEntry[];
  // For credit notes: the credited invoice
  creditedInvoice?: InvoiceReference;
  // For invoices: credit notes issued against it
  creditNotes?: InvoiceReference[];
  // For invoices created from a quote: the quote
  quote?: InvoiceReference;
  // For quotes: invoices created from it
  invoices?: InvoiceReference[];
}

// Template rendering context
import type { InvoiceLabels } from "../i18n/translations.ts";

export interface TemplateContext {
  // Company info
  companyName: string;
  companyAddress: string;
  companyCity?: string;
  companyPostalCode?: string;
  companyPostalCity?: string;
  companyEmail: string;
  companyPhone: string;
  companyTaxId?: string;

  // Invoice info
  invoiceNumber: string;
  issueDate: string;
  dueDate?: string;
  currency: string;
  status: string;
  // Credit notes: flag and the credited invoice
  isCreditNote?: boolean;
  isQuote?: boolean;
  creditedInvoiceNumber?: string;
  creditedInvoiceDate?: string;

  // Customer info
  customerName: string;
  customerContactName?: string;
  customerEmail?: string;
  customerPhone?: string;
  customerAddress?: string;
  customerCity?: string;
  customerPostalCode?: string;
  customerRegion?: string;
  customerCountryCode?: string;
  customerPostalCity?: string;
  customerTaxId?: string;

  // Items
  items: Array<{
    description: string;
    quantity: number;
    unit?: string;
    unitPrice: string;
    lineTotal: string;
    notes?: string;
  }>;
  hasItemUnits?: boolean;

  // Totals
  subtotal: string;
  discountAmount?: string;
  discountPercentage?: number;
  taxRate?: number; // kept for backward compatibility (single-rate mode)
  taxAmount?: string; // kept for backward compatibility
  total: string;
  // Advanced tax summary (grouped by rate/code)
  taxSummary?: Array<{
    label: string; // e.g., "VAT 20% (S)"
    percent: number;
    taxable: string; // formatted amount
    amount: string; // formatted amount
  }>;
  hasTaxSummary?: boolean;

  // Flags
  hasDiscount: boolean;
  hasTax: boolean;

  // Payment info
  paymentTerms?: string;
  paymentMethods?: string;
  bankAccount?: string;
  // Payment QR codes that apply to this invoice (see utils/paymentCodes.ts),
  // for the left and right columns under the totals
  paymentCodesLeft?: PaymentCode[];
  paymentCodesRight?: PaymentCode[];
  // SVG data URL of the GiroCode, when enabled and applicable
  girocodeUrl?: string;
  girocodeLogoUrl?: string;
  // SVG data URL of the Nano (XNO) payment QR code, when set and applicable
  nanoQrUrl?: string;
  // PayPal invoice payment link and its QR code, while payable
  paypalPayUrl?: string;
  paypalQrUrl?: string;
  paypalLogoUrl?: string;

  // Notes
  notes?: string;

  // Internationalization
  locale: string;
  labels: InvoiceLabels;
}
