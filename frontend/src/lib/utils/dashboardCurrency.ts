import {
  computeSalesStats,
  isSale,
  type SalesStats,
  type StatsInvoice,
} from "../dashboardStats";
import { dashboardMoney } from "./dashboardMoney";
import { isCreditNote } from "./documentType";

type WithCurrency = { currency?: string | null } | null | undefined;

export type CurrencyMoney = {
  currency: string;
  billed: number;
  paid: number;
  outstanding: number;
};

/**
 * Currency an invoice is counted under. Without one it is USD, as in the
 * invoice list. The field is free text, so "eur" and " EUR" are the same
 * currency; anything that isn't a three-letter code is kept as written.
 */
export function invoiceCurrency(inv: WithCurrency): string {
  const cur = (inv?.currency || "").trim();
  return /^[a-z]{3}$/i.test(cur) ? cur.toUpperCase() : cur || "USD";
}

/**
 * Money figures and sales statistics for the dashboard, never added up across
 * currencies. `money` has one entry per currency with issued invoices, the one
 * with the most invoices first, or a single zero entry in `fallback` when
 * nothing has been issued. `sales` covers the `selected` currency, or the
 * first one when it has no entry.
 */
export function dashboardByCurrency(
  invoices: StatsInvoice[],
  year: number | null,
  selected: string | null,
  fallback: string,
): { money: CurrencyMoney[]; currency: string; sales: SalesStats } {
  const groups = new Map<string, StatsInvoice[]>();
  for (const inv of invoices) {
    if (!isSale(inv)) continue;
    const cur = invoiceCurrency(inv);
    const group = groups.get(cur);
    if (group) group.push(inv);
    else groups.set(cur, [inv]);
  }
  if (!groups.size) groups.set(fallback, []);

  const count = (cur: string) =>
    groups.get(cur)!.filter((i) => !isCreditNote(i)).length;
  const currencies = [...groups.keys()].sort(
    (a, b) => count(b) - count(a) || (a < b ? -1 : 1),
  );
  const currency = selected && groups.has(selected) ? selected : currencies[0];

  return {
    money: currencies.map((cur) => ({
      currency: cur,
      ...dashboardMoney(groups.get(cur)!),
    })),
    currency,
    sales: computeSalesStats(groups.get(currency)!, year),
  };
}
