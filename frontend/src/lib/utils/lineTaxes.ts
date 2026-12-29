/**
 * Per-line tax in the invoice editor.
 *
 * The editor keeps one tax percent per line (`taxPercent`), but the backend
 * only reads per-line tax from `items[].taxes` and returns it there; it ignores
 * `taxMode` and `taxPercent`.
 */

type LineTax = { percent?: number | string | null };
type Line = { taxPercent?: number | string | null; taxes?: LineTax[] | null };

/** "line" when a saved invoice has tax on any of its lines. */
export function taxModeOf(
  items: Line[] | null | undefined,
): "line" | "invoice" {
  return items?.some((i) => (i.taxes?.length ?? 0) > 0) ? "line" : "invoice";
}

/** Distinct tax rates used by the invoice, or its invoice-level rate. */
export function taxRatesOf(
  items: Line[] | null | undefined,
  invoiceRate: number | string | null | undefined,
): number[] {
  const rates = new Set<number>();
  for (const item of items ?? []) {
    for (const tax of item.taxes ?? []) {
      const percent = Number(tax.percent);
      if (Number.isFinite(percent)) rates.add(percent);
    }
  }
  if (rates.size > 0) return [...rates];
  const percent = Number(invoiceRate);
  return Number.isFinite(percent) ? [percent] : [];
}

/** Percent for a line's tax field: the sum of the taxes saved on that line. */
export function lineTaxPercent(item: Line): number {
  if (!item.taxes?.length) return Number(item.taxPercent) || 0;
  return item.taxes.reduce((sum, t) => sum + (Number(t.percent) || 0), 0);
}

/** The `taxes` to send for one line when the invoice is saved. */
export function lineTaxes(
  taxMode: string,
  taxPercent: unknown,
): { percent: number }[] | undefined {
  const percent = Number(taxPercent) || 0;
  return taxMode === "line" && percent > 0 ? [{ percent }] : undefined;
}

type TaxSettings = Record<string, unknown>;

/**
 * Tax fields a new invoice or quote starts with, taken from the defaults in
 * Settings → Taxes. Saved documents keep their own values instead.
 */
export function newDocumentTaxDefaults(
  settings: TaxSettings | null | undefined,
) {
  const s = settings ?? {};
  return {
    taxMode:
      s.defaultTaxMode === "line" ? ("line" as const) : ("invoice" as const),
    taxRate: defaultTaxRate(s),
    pricesIncludeTax:
      String(s.defaultPricesIncludeTax).toLowerCase() === "true"
        ? "true"
        : "false",
    roundingMode: s.defaultRoundingMode === "total" ? "total" : "line",
  };
}

/** The default tax rate from Settings → Taxes (0 when unset or invalid). */
export function defaultTaxRate(
  settings: TaxSettings | null | undefined,
): number {
  const n = Number(String(settings?.defaultTaxRate ?? "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Percent a line gets in per-line mode when it has none yet: its product's
 * tax definition if it has one, otherwise the default tax rate.
 */
export function defaultLineTaxPercent(
  item: { productId?: string | null },
  products: { id: string; taxDefinitionId?: string | null }[],
  taxDefinitions: { id: string; percent?: number | string | null }[],
  fallback: number,
): number {
  const product = item.productId
    ? products.find((p) => p.id === item.productId)
    : undefined;
  const def = product?.taxDefinitionId
    ? taxDefinitions.find((t) => t.id === product.taxDefinitionId)
    : undefined;
  return def ? Number(def.percent) || 0 : fallback;
}

/**
 * Splits a product price into its net value and the tax on it. `rate` is the
 * product's tax definition if it has one, otherwise the default tax rate.
 */
export function productPriceParts(
  product: { id: string; taxDefinitionId?: string | null },
  price: number,
  taxDefinitions: { id: string; percent?: number | string | null }[],
  settings: TaxSettings | null | undefined,
): { net: number; tax: number; rate: number } {
  const { pricesIncludeTax, taxRate } = newDocumentTaxDefaults(settings);
  const rate = defaultLineTaxPercent(
    { productId: product.id },
    [product],
    taxDefinitions,
    taxRate,
  );
  const net = pricesIncludeTax === "true" ? price / (1 + rate / 100) : price;
  return { net, tax: net * (rate / 100), rate };
}
