import { invoiceCurrency } from "./dashboardCurrency";
import { isCreditNote, signedTotal } from "./documentType";

export type ReceivableInvoice = {
  id: string;
  documentType?: string;
  creditedInvoiceId?: string;
  customerId?: string;
  customer?: { name?: string };
  dueDate?: string | Date;
  status?: string;
  total?: number;
  currency?: string | null;
};

export type OverdueCustomer = { id: string; name: string; total: number };

export type CurrencyReceivables = {
  currency: string;
  notDue: number;
  /** 1-30, 31-60, 61-90 and more than 90 days late */
  late: [number, number, number, number];
  noDueDate: number;
  /** Issued credit notes that don't reduce an open invoice; zero or negative */
  unappliedCredit: number;
  /** Sum of all of the above, the same as "Outstanding" for all time */
  outstanding: number;
  /** Customers with the most overdue money, at most five */
  customers: OverdueCustomer[];
};

/**
 * Labels for the days in `late`, in the same order. Marked as left-to-right
 * text (U+2066 ... U+2069), otherwise Arabic shows "30–1".
 */
export const LATE_RANGES = ["1–30", "31–60", "61–90", "91+"].map(
  (range) => `\u2066${range}\u2069`,
);

const MAX_CUSTOMERS = 5;

// Removes floating point noise (0.3 - 0.1 - 0.2) without rounding real amounts
const clean = (n: number) => Math.round(n * 1e6) / 1e6 || 0;

function isOpen(inv: ReceivableInvoice): boolean {
  return inv.status === "sent" || inv.status === "overdue";
}

/** Calendar date in the server's time zone, which the backend uses as well. */
export function localDate(d: Date): string {
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${month}-${day}`;
}

/** Days from the due date to `today` (YYYY-MM-DD), or null without a due date. */
function daysPastDue(inv: ReceivableInvoice, today: string): number | null {
  if (!inv.dueDate) return null;
  // Due dates are stored as UTC midnight
  const due = new Date(inv.dueDate).toISOString().slice(0, 10);
  return Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000);
}

/**
 * Open invoices by how late they are, one entry per currency, the one with the
 * most open invoices first. Whether an invoice is late is the backend's
 * decision (status "overdue"); `today` only tells how many days.
 *
 * An issued credit note lowers the open invoice it credits. What is left of
 * it, or all of it when that invoice isn't open, is unapplied credit.
 */
export function receivablesByCurrency(
  invoices: ReceivableInvoice[],
  today: string,
): CurrencyReceivables[] {
  const open = invoices.filter(isOpen);
  const balances = new Map(
    open
      .filter((i) => !isCreditNote(i))
      .map((inv) => [inv.id, { inv, balance: signedTotal(inv) }]),
  );
  const groups = new Map<
    string,
    { count: number; row: CurrencyReceivables; overdue: OverdueCustomer[] }
  >();
  const groupOf = (inv: ReceivableInvoice) => {
    const currency = invoiceCurrency(inv);
    let group = groups.get(currency);
    if (!group) {
      const row: CurrencyReceivables = {
        currency,
        notDue: 0,
        late: [0, 0, 0, 0],
        noDueDate: 0,
        unappliedCredit: 0,
        outstanding: 0,
        customers: [],
      };
      group = { count: 0, row, overdue: [] };
      groups.set(currency, group);
    }
    return group;
  };

  for (const note of open.filter(isCreditNote)) {
    let credit = -signedTotal(note);
    const target = balances.get(note.creditedInvoiceId || "");
    if (target && invoiceCurrency(target.inv) === invoiceCurrency(note)) {
      const applied = Math.max(0, Math.min(credit, target.balance));
      target.balance -= applied;
      credit -= applied;
    }
    groupOf(note).row.unappliedCredit -= credit;
  }

  for (const { inv, balance } of balances.values()) {
    const group = groupOf(inv);
    group.count++;
    const days = daysPastDue(inv, today);
    if (days === null) {
      group.row.noDueDate += balance;
    } else if (inv.status !== "overdue") {
      group.row.notDue += balance;
    } else {
      group.row.late[days > 90 ? 3 : days > 60 ? 2 : days > 30 ? 1 : 0] +=
        balance;
      const id = inv.customerId || "";
      const name = inv.customer?.name || "";
      const customer = group.overdue.find((c) => c.id === id);
      if (customer) customer.total += balance;
      else group.overdue.push({ id, name, total: balance });
    }
  }

  return [...groups.values()]
    .sort(
      (a, b) => b.count - a.count || (a.row.currency < b.row.currency ? -1 : 1),
    )
    .map(({ row, overdue }) => {
      const notDue = clean(row.notDue);
      const late = row.late.map(clean) as CurrencyReceivables["late"];
      const noDueDate = clean(row.noDueDate);
      const unappliedCredit = clean(row.unappliedCredit);
      return {
        currency: row.currency,
        notDue,
        late,
        noDueDate,
        unappliedCredit,
        outstanding: clean(
          late.reduce((s, n) => s + n, notDue + noDueDate + unappliedCredit),
        ),
        customers: overdue
          .map((c) => ({ ...c, total: clean(c.total) }))
          .filter((c) => c.total > 0)
          .sort((a, b) => b.total - a.total || (a.name < b.name ? -1 : 1))
          .slice(0, MAX_CUSTOMERS),
      };
    })
    .filter((r) =>
      [r.notDue, ...r.late, r.noDueDate, r.unappliedCredit].some(Boolean),
    );
}
