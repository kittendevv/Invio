/**
 * Discount fields and live totals of the invoice and quote editor.
 *
 * The backend calculates the amounts that are saved: calculateInvoiceTotals
 * (database/init.ts), or calculatePerLineTotals (controllers/invoices.ts) when
 * a line has its own tax. documentTotals follows both, in the same order of
 * rounding, so the editor shows the total that will be saved.
 * backend/src/controllers/editor_totals_test.ts compares the two.
 */

export type DiscountType = "percentage" | "amount";

type Line = { quantity?: unknown; unitPrice?: unknown; taxPercent?: unknown };

type Options = {
  taxMode: string;
  taxRate: unknown;
  pricesIncludeTax: boolean;
  roundingMode: string;
  discountPercentage: number;
  discountAmount: number;
};

const num = (v: unknown) => Number(v) || 0;
// Round half away from zero, like the backend
const r2 = (n: number) => (Math.sign(n) * Math.round(Math.abs(n) * 100)) / 100;

/** The discount of a saved document as the editor shows it. */
export function savedDiscount(
  doc?: { discountPercentage?: unknown; discountAmount?: unknown } | null,
): { type: DiscountType; value: number | null } {
  // With a percentage, the saved amount is only its result
  const percentage = num(doc?.discountPercentage);
  const amount = num(doc?.discountAmount);
  return percentage > 0 || amount <= 0
    ? { type: "percentage", value: Math.max(percentage, 0) }
    : { type: "amount", value: amount };
}

/**
 * The discount fields to save. Always both, because the backend keeps the old
 * value of a field that is missing.
 */
export function discountFields(type: DiscountType, value: unknown) {
  const v = Math.max(num(value), 0);
  return type === "percentage"
    ? { discountPercentage: Math.min(v, 100), discountAmount: 0 }
    : { discountPercentage: 0, discountAmount: r2(v) };
}

export function documentTotals(items: Line[], options: Options) {
  const { pricesIncludeTax } = options;
  const lines = items.map((i) => num(i.quantity) * num(i.unitPrice));
  const subtotal = lines.reduce((a, b) => a + b, 0);
  const discount = Math.min(
    Math.max(
      options.discountPercentage > 0
        ? subtotal * (options.discountPercentage / 100)
        : options.discountAmount,
      0,
    ),
    Math.max(subtotal, 0),
  );

  const lineMode = options.taxMode === "line";
  const lineRates = items.map((i) =>
    lineMode ? Math.max(num(i.taxPercent), 0) / 100 : 0,
  );
  const hasLineTaxes = lineRates.some((rate) => rate > 0);
  const invoiceRate = lineMode ? 0 : Math.max(num(options.taxRate), 0) / 100;

  let tax = 0;
  let total = 0;
  if (!hasLineTaxes && (options.roundingMode === "total" || subtotal <= 0)) {
    const amount = subtotal - discount;
    tax = r2(
      pricesIncludeTax
        ? amount - amount / (1 + invoiceRate)
        : amount * invoiceRate,
    );
    total = pricesIncludeTax ? amount : amount + tax;
  } else {
    let distributed = 0;
    lines.forEach((line, i) => {
      // The discount is spread over the lines; the last one takes the rest
      let share = 0;
      if (discount > 0) {
        share = r2(
          i === lines.length - 1
            ? discount - distributed
            : discount * (line / subtotal),
        );
      }
      distributed += share;
      const amount = line - share;

      if (hasLineTaxes) {
        const rate = lineRates[i];
        const net = pricesIncludeTax ? amount / (1 + rate) : amount;
        const lineTax = r2(net * rate);
        tax = r2(tax + lineTax);
        total = r2(pricesIncludeTax ? total + amount : total + net + lineTax);
      } else if (pricesIncludeTax) {
        tax += r2(amount - amount / (1 + invoiceRate));
        total += r2(amount);
      } else {
        const lineTax = r2(amount * invoiceRate);
        tax += lineTax;
        total += r2(amount + lineTax);
      }
    });
  }

  return {
    subtotal: r2(subtotal),
    discountAmount: r2(discount),
    taxAmount: r2(tax),
    total: r2(total),
  };
}
