<script lang="ts">
  import { ShieldOff } from "lucide-svelte";
  import { getContext } from "svelte";
  import { formatDate } from "$lib/utils/date";
  import { invoiceStatusLabel } from "$lib/i18n/mod";
  import { goto } from "$app/navigation";
  import { page } from "$app/state";
  import { countryName, weekdayName } from "$lib/dashboardStats";
  import { invoiceCurrency } from "$lib/utils/dashboardCurrency";
  import { isCreditNote, signedTotal } from "$lib/utils/documentType";
  import { LATE_RANGES } from "$lib/utils/receivables";
  import SalesByMonthChart from "$lib/components/SalesByMonthChart.svelte";
  import WorldSalesMap from "$lib/components/WorldSalesMap.svelte";

  let { data } = $props();

  let t = getContext("i18n") as (key: string, params?: Record<string, string | number>) => string;
  let numberFormat = $derived(data.localization?.numberFormat || "comma");
  let dateFormat = $derived(data.localization?.dateFormat || "YYYY-MM-DD");
  let statusCounts = $derived((data.status || {}) as Record<string, number>);
  let user = $derived(data.user);
  let canViewInvoices = $derived(user?.isAdmin || user?.permissions?.some((p) => p.resource === "invoices" && p.action === "read"));
  let canViewCustomers = $derived(user?.isAdmin || user?.permissions?.some((p) => p.resource === "customers" && p.action === "read"));
  let canViewProducts = $derived(user?.isAdmin || user?.permissions?.some((p) => p.resource === "products" && p.action === "read"));

  let locale = $derived(data.localization?.locale || "en");
  let sales = $derived(data.sales);
  let topCountries = $derived(sales?.countries || []);
  let topCustomers = $derived(sales?.customers || []);
  let topProducts = $derived(sales?.products || []);
  let productsTotal = $derived(topProducts.reduce((sum, p) => sum + p.total, 0));
  let topWeekdays = $derived(sales?.weekdays || []);

  function fmtQuantity(n: number) {
    const locale = numberFormat === "period" ? "de-DE" : "en-US";
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(n || 0);
  }

  function fmtMoney(n: number, cur = data.currency || "USD") {
    try {
      const locale = numberFormat === "period" ? "de-DE" : "en-US";
      return new Intl.NumberFormat(locale, {
        style: "currency",
        currency: cur,
      }).format(n || 0);
    } catch {
      return `${cur} ${Number(n || 0).toFixed(2)}`;
    }
  }

  function fmtCompact(n: number) {
    const cur = data.currency || "USD";
    try {
      const locale = numberFormat === "period" ? "de-DE" : "en-US";
      return new Intl.NumberFormat(locale, {
        style: "currency",
        currency: cur,
        notation: "compact",
        minimumFractionDigits: 0,
        maximumFractionDigits: 1,
      }).format(n || 0);
    } catch {
      return String(Math.round(n || 0));
    }
  }

  let receivables = $derived(data.receivables || []);

  function share(part: number, whole: number) {
    return whole > 0 ? Math.round((part / whole) * 100) : 0;
  }

  const sum = (amounts: number[]) => amounts.reduce((s, n) => s + n, 0);

  // Bar width, relative to the largest amount in the list
  function barWidth(amount: number, amounts: number[]) {
    return Math.max(0, share(amount, Math.max(...amounts)));
  }

  function selectParam(name: "year" | "currency", value: string) {
    const params = new URLSearchParams(page.url.searchParams);
    if (value === "all") params.delete(name);
    else params.set(name, value);
    goto(`?${params}`, { keepFocus: true, noScroll: true });
  }
</script>

<div class="mb-4 flex flex-wrap items-center justify-between gap-3">
  <h1 class="text-2xl font-semibold">{t("Dashboard")}</h1>
  {#if canViewInvoices && data.years}
    <label class="flex items-center gap-2">
      <span class="text-sm opacity-70">{t("Year")}</span>
      <select
        class="select select-sm select-bordered w-36"
        value={data.year === null || data.year === undefined ? "all" : String(data.year)}
        onchange={(e) => selectParam("year", e.currentTarget.value)}
      >
        <option value="all">{t("All time")}</option>
        {#if data.year && !data.years.includes(data.year)}
          <option value={String(data.year)}>{data.year}</option>
        {/if}
        {#each data.years as y (y)}
          <option value={String(y)}>{y}</option>
        {/each}
      </select>
    </label>
  {/if}
</div>

{#if data.error}
  <div class="alert alert-error mb-4">
    <span>{data.error}</span>
  </div>
{/if}

{#if !canViewInvoices}
  <div class="card bg-base-100 border-base-300 rounded-box mb-4 border">
    <div class="card-body flex flex-row items-center gap-4 p-6">
      <ShieldOff size={24} class="shrink-0 opacity-50" />
      <div>
        <div class="font-semibold">{t("Invoice data hidden")}</div>
        <div class="text-sm opacity-70">
          {t("You do not have permission to view invoices. Contact an administrator to request access.")}
        </div>
      </div>
    </div>
  </div>
{/if}

{#if !canViewCustomers}
  <div class="card bg-base-100 border-base-300 rounded-box mb-4 border">
    <div class="card-body flex flex-row items-center gap-4 p-6">
      <ShieldOff size={24} class="shrink-0 opacity-50" />
      <div>
        <div class="font-semibold">{t("Customer data hidden")}</div>
        <div class="text-sm opacity-70">
          {t("You do not have permission to view customers. Contact an administrator to request access.")}
        </div>
      </div>
    </div>
  </div>
{/if}

{#if data.counts}
  <div class="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <div class="text-xs opacity-70 sm:text-sm">{t("Invoices")}</div>
        <div class="text-2xl font-extrabold sm:text-3xl">
          {data.counts.invoices}
        </div>
      </div>
    </div>
    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <div class="text-xs opacity-70 sm:text-sm">{t("Customers")}</div>
        <div class="text-2xl font-extrabold sm:text-3xl">
          {data.counts.customers}
        </div>
      </div>
    </div>
    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <div class="text-xs opacity-70 sm:text-sm">{t("Open Invoices")}</div>
        <div class="text-2xl font-extrabold sm:text-3xl">
          {data.openInvoices ?? (statusCounts.sent || 0) + (statusCounts.overdue || 0)}
        </div>
      </div>
    </div>
    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <div class="text-xs opacity-70 sm:text-sm">{t("Version")}</div>
        <div class="text-2xl font-extrabold sm:text-3xl">{data.version}</div>
      </div>
    </div>
  </div>
{/if}

{#if data.money}
  <div class="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <div class="text-xs opacity-70 sm:text-sm">{t("Total Billed")}</div>
        {#each data.money as m (m.currency)}
          <div class="text-xl font-bold sm:text-2xl">
            {fmtMoney(m.billed, m.currency)}
          </div>
        {/each}
      </div>
    </div>
    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <div class="text-xs opacity-70 sm:text-sm">{t("Outstanding")}</div>
        {#each data.money as m (m.currency)}
          <div class="text-xl font-bold sm:text-2xl">
            {fmtMoney(m.outstanding, m.currency)}
          </div>
        {/each}
      </div>
    </div>
    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <div class="text-xs opacity-70 sm:text-sm">{t("Paid")}</div>
        {#each data.money as m (m.currency)}
          <div class="text-xl font-bold sm:text-2xl">
            {fmtMoney(m.paid, m.currency)}
          </div>
        {/each}
      </div>
    </div>
  </div>
{/if}

{#if data.status}
  <div class="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-6">
    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <div class="text-xs opacity-70 sm:text-sm">{t("Draft")}</div>
        <div class="text-lg font-semibold sm:text-xl">
          {statusCounts.draft || 0}
        </div>
      </div>
    </div>
    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <div class="text-xs opacity-70 sm:text-sm">{t("Sent")}</div>
        <div class="text-lg font-semibold sm:text-xl">
          {statusCounts.sent || 0}
        </div>
      </div>
    </div>
    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <div class="text-xs opacity-70 sm:text-sm">{t("Complete")}</div>
        <div class="text-lg font-semibold sm:text-xl">
          {statusCounts.complete || 0}
        </div>
      </div>
    </div>
    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <div class="text-xs opacity-70 sm:text-sm">{t("Paid")}</div>
        <div class="text-lg font-semibold sm:text-xl">
          {statusCounts.paid || 0}
        </div>
      </div>
    </div>
    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <div class="text-xs opacity-70 sm:text-sm">{t("Overdue")}</div>
        <div class={`text-lg font-semibold sm:text-xl ${statusCounts.overdue > 0 ? "text-error" : ""}`}>
          {statusCounts.overdue || 0}
        </div>
      </div>
    </div>
    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <div class="text-xs opacity-70 sm:text-sm">{t("Voided")}</div>
        <div class="text-lg font-semibold sm:text-xl">
          {statusCounts.voided || 0}
        </div>
      </div>
    </div>
  </div>
{/if}

{#if receivables.length}
  <div class="mb-3 flex flex-wrap items-baseline justify-between gap-x-3">
    <h2 class="text-xl font-semibold">{t("Unpaid invoices by age")}</h2>
    <p class="text-sm opacity-70">{t("All open invoices, whatever year is selected.")}</p>
  </div>

  <div class="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
    {#each receivables as r (r.currency)}
      {@const overdue = sum(r.late)}
      {@const ages = r.late.some(Boolean) ? [r.notDue, ...r.late] : [r.notDue]}
      {@const showCustomers = canViewCustomers && r.customers.length > 0}
      <div class={`card bg-base-100 border-base-300 rounded-box border ${showCustomers ? "" : "lg:col-span-2"}`}>
        <div class="card-body p-4">
          <div class="flex flex-wrap items-baseline-last justify-between gap-x-4">
            <div>
              <div class="text-xs opacity-70 sm:text-sm">{t("Overdue")}</div>
              <div class={`mt-1 text-xl font-bold sm:text-2xl ${overdue > 0 ? "text-error" : ""}`}>{fmtMoney(overdue, r.currency)}</div>
            </div>
            <div class="text-sm tabular-nums"><span class="opacity-70">{t("Outstanding")}</span> <bdi>{fmtMoney(r.outstanding, r.currency)}</bdi></div>
          </div>
          <ul>
            {#each ages as amount, i (i)}
              <li class="h-8">
                <div class="flex items-baseline justify-between gap-2 text-sm">
                  <span class="truncate">{i === 0 ? t("Not due yet") : t("{{range}} days late", { range: LATE_RANGES[i - 1] })}</span>
                  <span class="shrink-0 tabular-nums">{fmtMoney(amount, r.currency)}</span>
                </div>
                <div class="bg-base-content/10 mt-1 h-1.5 w-full overflow-hidden rounded-full">
                  <div class={`h-full rounded-full ${i === 0 ? "bg-base-content/30" : "bg-primary"}`} style="width: {barWidth(amount, ages)}%"></div>
                </div>
              </li>
            {/each}
          </ul>
          {#if r.noDueDate || r.unappliedCredit}
            <div class="flex flex-wrap gap-x-4 text-xs opacity-60">
              {#if r.noDueDate}<span>{t("No due date")}: <bdi>{fmtMoney(r.noDueDate, r.currency)}</bdi></span>{/if}
              {#if r.unappliedCredit}<span>{t("Unapplied credit")}: <bdi>{fmtMoney(r.unappliedCredit, r.currency)}</bdi></span>{/if}
            </div>
          {/if}
        </div>
      </div>

      {#if showCustomers}
        <div class="card bg-base-100 border-base-300 rounded-box border">
          <div class="card-body p-4">
            <h3 class="font-semibold">{t("Overdue by customer")}</h3>
            <ul>
              {#each r.customers as c (c.id)}
                <li class="h-8">
                  <div class="flex items-baseline justify-between gap-2 text-sm">
                    <span class="truncate">
                      {#if c.id}<a class="hover:underline" href={`/customers/${c.id}`}>{c.name || c.id}</a>{:else}{c.name || "-"}{/if}
                    </span>
                    <span class="shrink-0 tabular-nums">{fmtMoney(c.total, r.currency)} <span class="opacity-60">· {share(c.total, overdue)}%</span></span>
                  </div>
                  <div class="bg-base-content/10 mt-1 h-1.5 w-full overflow-hidden rounded-full">
                    <div class="bg-primary h-full rounded-full" style="width: {share(c.total, r.customers[0].total)}%"></div>
                  </div>
                </li>
              {/each}
            </ul>
          </div>
        </div>
      {/if}
    {/each}
  </div>
{/if}

{#if canViewInvoices && sales}
  <div class="mb-3 flex flex-wrap items-center justify-between gap-3">
    <h2 class="text-xl font-semibold">{t("Sales")}</h2>
    {#if data.money && data.money.length > 1}
      <label class="flex items-center gap-2">
        <span class="text-sm opacity-70">{t("Currency")}</span>
        <select class="select select-sm select-bordered w-36" value={data.currency} onchange={(e) => selectParam("currency", e.currentTarget.value)}>
          {#each data.money as m (m.currency)}
            <option value={m.currency}>{m.currency}</option>
          {/each}
        </select>
      </label>
    {/if}
  </div>

  <div class="mb-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <h3 class="font-semibold">{t("Sales per month")}</h3>
        <SalesByMonthChart monthly={sales.monthly} formatMoney={fmtMoney} formatCompact={fmtCompact} {locale} />
      </div>
    </div>

    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <h3 class="font-semibold">{t("Sales by country")}</h3>
        <WorldSalesMap countries={sales.countries} formatMoney={fmtMoney} {locale} />
      </div>
    </div>
  </div>

  <div class="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <h3 class="font-semibold">{t("Top countries")}</h3>
        {#if topCountries.length === 0 && sales.unknownCountry.count === 0}
          <div class="py-4 text-sm opacity-60">{t("No sales in this period")}</div>
        {:else}
          <ul class="max-h-40 overflow-y-auto pr-1">
            {#each topCountries as c (c.code)}
              <li class="h-8">
                <div class="flex items-baseline justify-between gap-2 text-sm">
                  <span class="truncate">{countryName(c.code, locale)} <span class="text-xs opacity-60">· {c.count} {t("Invoices")}</span></span>
                  <span class="shrink-0 tabular-nums">{fmtMoney(c.total)} <span class="opacity-60">· {share(c.total, sales.total)}%</span></span>
                </div>
                <div class="bg-base-content/10 mt-1 h-1.5 w-full overflow-hidden rounded-full">
                  <div class="bg-primary h-full rounded-full" style="width: {share(c.total, topCountries[0].total)}%"></div>
                </div>
              </li>
            {/each}
          </ul>
          {#if sales.unknownCountry.count > 0}
            <div class="mt-3 text-xs opacity-60">
              {t("No country set")}: {fmtMoney(sales.unknownCountry.total)} · {t("Invoices")}: {sales.unknownCountry.count}
            </div>
          {/if}
        {/if}
      </div>
    </div>

    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <h3 class="font-semibold">{t("Top customers")}</h3>
        {#if topCustomers.length === 0}
          <div class="py-4 text-sm opacity-60">{t("No sales in this period")}</div>
        {:else}
          <ul class="max-h-40 overflow-y-auto pr-1">
            {#each topCustomers as c (c.id || c.name)}
              <li class="h-8">
                <div class="flex items-baseline justify-between gap-2 text-sm">
                  {#if c.id && canViewCustomers}
                    <span class="truncate"><a class="hover:underline" href={`/customers/${c.id}`}>{c.name || c.id}</a> <span class="text-xs opacity-60">· {c.count} {t("Invoices")}</span></span>
                  {:else}
                    <span class="truncate">{c.name || "-"} <span class="text-xs opacity-60">· {c.count} {t("Invoices")}</span></span>
                  {/if}
                  <span class="shrink-0 tabular-nums">{fmtMoney(c.total)} <span class="opacity-60">· {share(c.total, sales.total)}%</span></span>
                </div>
                <div class="bg-base-content/10 mt-1 h-1.5 w-full overflow-hidden rounded-full">
                  <div class="bg-primary h-full rounded-full" style="width: {share(c.total, topCustomers[0].total)}%"></div>
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    </div>

    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <h3 class="font-semibold">{t("Top products")}</h3>
        {#if topProducts.length === 0}
          <div class="py-4 text-sm opacity-60">{t("No sales in this period")}</div>
        {:else}
          <ul class="max-h-40 overflow-y-auto pr-1">
            {#each topProducts as p (p.id ? `id:${p.id}` : `name:${p.name}`)}
              <li class="h-8">
                <div class="flex items-baseline justify-between gap-2 text-sm">
                  <span class="truncate">
                    {#if p.id && canViewProducts}
                      <a class="hover:underline" href={`/products/${p.id}`}>{p.name || p.id}</a>
                    {:else}
                      {p.name || "-"}
                    {/if}
                    <span class="text-xs opacity-60">· {fmtQuantity(p.quantity)} × · {p.count} {t("Invoices")}</span>
                  </span>
                  <span class="shrink-0 tabular-nums">{fmtMoney(p.total)} <span class="opacity-60">· {share(p.total, productsTotal)}%</span></span>
                </div>
                <div class="bg-base-content/10 mt-1 h-1.5 w-full overflow-hidden rounded-full">
                  <div class="bg-primary h-full rounded-full" style="width: {share(p.total, topProducts[0].total)}%"></div>
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    </div>

    <div class="card bg-base-100 border-base-300 rounded-box border">
      <div class="card-body p-4">
        <h3 class="font-semibold">{t("Top days of the week")}</h3>
        {#if topWeekdays.length === 0}
          <div class="py-4 text-sm opacity-60">{t("No sales in this period")}</div>
        {:else}
          <ul class="max-h-40 overflow-y-auto pr-1">
            {#each topWeekdays as d (d.day)}
              <li class="h-8">
                <div class="flex items-baseline justify-between gap-2 text-sm">
                  <span class="truncate">{weekdayName(d.day, locale)} <span class="text-xs opacity-60">· {d.count} {t("Invoices")}</span></span>
                  <span class="shrink-0 tabular-nums">{fmtMoney(d.total)} <span class="opacity-60">· {share(d.total, sales.total)}%</span></span>
                </div>
                <div class="bg-base-content/10 mt-1 h-1.5 w-full overflow-hidden rounded-full">
                  <div class="bg-primary h-full rounded-full" style="width: {share(d.total, topWeekdays[0].total)}%"></div>
                </div>
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    </div>
  </div>
{/if}

{#if data.recent && data.recent.length > 0}
  <h2 class="mb-3 text-xl font-semibold">{t("Recent Invoices")}</h2>
  <div class="bg-base-100 border-base-300 rounded-box overflow-x-auto border">
    <table class="table-sm sm:table-md table w-full">
      <thead>
        <tr class="bg-base-200">
          <th>{t("Invoice No")}</th>
          <th>{t("Customer")}</th>
          <th>{t("Total")}</th>
          <th class="hidden sm:table-cell">{t("Status")}</th>
          <th class="text-right">{t("Issue Date")}</th>
        </tr>
      </thead>
      <tbody>
        {#each data.recent as inv (inv.id)}
          <tr class="hover">
            <td class="font-medium hover:underline">
              <a href={`/invoices/${inv.id}`}>{inv.invoiceNumber}</a>
              {#if isCreditNote(inv)}
                <span class="badge badge-outline badge-sm ml-1">{t("Credit note")}</span>
              {/if}
              <div class="text-xs opacity-70 sm:hidden">
                {t(invoiceStatusLabel(inv.status))}
              </div>
            </td>
            <td>{inv.customer?.name || ""}</td>
            <td>{fmtMoney(signedTotal(inv), invoiceCurrency(inv))}</td>
            <td class="hidden sm:table-cell">
              {#if inv.status === "draft"}
                <div class="badge badge-ghost badge-sm">{t("Draft")}</div>
              {:else if inv.status === "sent"}
                <div class="badge badge-info badge-sm">{t("Sent")}</div>
              {:else if inv.status === "paid"}
                <div class="badge badge-success badge-sm">{t("Paid")}</div>
              {:else if (inv.status as string | undefined) === "complete"}
                <div class="badge badge-secondary badge-sm">
                  {t("Complete")}
                </div>
              {:else if inv.status === "overdue"}
                <div class="badge badge-error badge-sm">{t("Overdue")}</div>
              {:else if inv.status === "voided"}
                <div class="badge badge-neutral badge-sm">{t("Voided")}</div>
              {/if}
            </td>
            <td class="text-right text-sm tabular-nums">
              {#if inv.issueDate}
                {formatDate(inv.issueDate, dateFormat)}
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
{/if}
