<script lang="ts">
  import { getContext, onMount, untrack } from "svelte";
  import { Plus, GripVertical } from "lucide-svelte";
  import { goto, refreshAll } from "$app/navigation";
  import { generateId } from "$lib/utils/id";
  import { defaultLineTaxPercent, defaultTaxRate, lineTaxes, lineTaxPercent, newDocumentTaxDefaults, taxModeOf } from "$lib/utils/lineTaxes";
  import { discountFields, documentTotals, savedDiscount } from "$lib/utils/documentTotals";
  import { editorCurrency } from "$lib/utils/invoiceCurrency";
  import ProductCombobox from "$lib/components/ProductCombobox.svelte";
  import CustomerCombobox from "$lib/components/CustomerCombobox.svelte";
  import DateInput from "$lib/components/DateInput.svelte";

  // documentType "quote" turns the editor into the quote editor (numbering,
  // statuses, "valid until" instead of a due date, quote API and pages).
  let { data, invoice = null, formId = "invoice-editor-form", documentType = "invoice" } = $props();
  let initInvoice = untrack(() => invoice);
  const quoteMode = untrack(() => (invoice?.documentType ?? documentType) === "quote");
  let initSettings = untrack(() => data?.settings || {});
  let initNextInvoiceNumber = untrack(() => data?.nextInvoiceNumber || "");
  let t = getContext("i18n") as (key: string) => string;
  let loc = getContext("localization") as any;

  let saving = $state(false);
  let error = $state("");
  // Tracks whether the user manually edited the invoice number, as opposed to
  // it just holding the auto-computed preview (which must not be submitted as
  // an explicit override — see the customerId-aware preview effect below).
  let invoiceNumberTouched = $state(false);

  // Today's date in the user's timezone (toISOString() would give the UTC date).
  const now = new Date();
  const isoLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = isoLocal(now);
  // New quotes are valid for the configured number of days (default 30);
  // new invoices are due after the configured payment days (if set)
  const defaultDays = (() => {
    const raw = quoteMode ? initSettings.quoteValidityDays : initSettings.paymentDueDays;
    const days = Number.parseInt(String(raw ?? ""), 10);
    if (Number.isFinite(days) && days >= 0) return days;
    return quoteMode ? 30 : null;
  })();
  const addDays = (iso: string, days: number) => {
    const [y, m, d] = iso.split("-").map(Number);
    return isoLocal(new Date(y, m - 1, d + days));
  };
  // The default date follows the issue date until the user picks one
  let dueDateTouched = $state(Boolean(initInvoice));
  function issueDateChanged() {
    if (dueDateTouched || defaultDays === null || !form.issueDate) return;
    form.dueDate = addDays(form.issueDate, defaultDays);
  }
  
  // New documents start from the tax defaults in Settings → Taxes
  const taxDefaults = newDocumentTaxDefaults(initSettings);
  const fallbackLineTax = defaultTaxRate(initSettings);

  let form = $state({
    customerId: initInvoice?.customerId || "",
    invoiceNumber: initInvoice?.invoiceNumber ?? initNextInvoiceNumber,
    currency: editorCurrency(initInvoice, initSettings),
    status: initInvoice?.status || "draft",
    issueDate: initInvoice?.issueDate ? new Date(initInvoice.issueDate).toISOString().slice(0, 10) : today,
    dueDate: initInvoice?.dueDate ? new Date(initInvoice.dueDate).toISOString().slice(0, 10) : initInvoice || defaultDays === null ? "" : addDays(today, defaultDays),
    taxMode: initInvoice ? taxModeOf(initInvoice.items) : taxDefaults.taxMode,
    taxRate: initInvoice ? initInvoice.taxRate || 0 : taxDefaults.taxRate,
    pricesIncludeTax: initInvoice ? (initInvoice.pricesIncludeTax ? "true" : "false") : taxDefaults.pricesIncludeTax,
    roundingMode: initInvoice ? initInvoice.roundingMode || "line" : taxDefaults.roundingMode,
    locale: initInvoice?.locale || "",
    paymentTerms: initInvoice?.paymentTerms ?? initSettings.paymentTerms ?? "",
    notes: initInvoice?.notes ?? initSettings.defaultNotes ?? "",
  });

  let discount = $state(savedDiscount(initInvoice));

  let items = $state(
    initInvoice?.items?.length
      ? initInvoice.items.map((i: any) => ({
          ...i,
          id: generateId(),
          unit: i.unit || "",
          productId: i.productId || "",
          taxPercent: lineTaxPercent(i),
        }))
      : [
          {
            id: generateId(),
            productId: "",
            description: "",
            quantity: 1,
            unit: "",
            unitPrice: 0,
            taxPercent: taxDefaults.taxMode === "line" ? fallbackLineTax : 0,
            notes: "",
          },
        ],
  );

  // The API returns customers in creation order; sorting by name keeps the
  // combobox list scannable once it grows (locale-aware, so accented names
  // land next to their base letter instead of after Z).
  let customers = $derived(
    [...(data.customers || [])].sort((a: any, b: any) =>
      String(a?.name || "").localeCompare(String(b?.name || ""), undefined, {
        numeric: true,
        sensitivity: "base",
      }),
    ),
  );
  let products = $derived(data.products || []);
  let taxDefinitions = $derived(data.taxDefinitions || []);

  // Re-preview the next invoice number whenever the customer changes, so
  // customer-scoped patterns ({CSEQ}, {CNUM}) show something representative.
  // Only for new invoices, and only while the user hasn't typed their own
  // number — the actual final number is always assigned server-side.
  $effect(() => {
    if (initInvoice || invoiceNumberTouched) return;
    const customerId = form.customerId;
    const qs = customerId ? `?customerId=${encodeURIComponent(customerId)}` : "";
    fetch(`/api/v1/${quoteMode ? "quotes" : "invoices"}/next-number${qs}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.next && !invoiceNumberTouched) form.invoiceNumber = d.next;
      })
      .catch(() => {});
  });

  function addItem() {
    items.push({
      id: generateId(),
      productId: "",
      description: "",
      quantity: 1,
      unit: "",
      unitPrice: 0,
      taxPercent: form.taxMode === "line" ? fallbackLineTax : 0,
      notes: "",
    });
  }

  // Switching to per-line tax gives lines without a rate their product's rate
  // or the default rate, so they don't silently end up at 0%.
  function applyLineTaxDefaults() {
    if (form.taxMode !== "line") return;
    for (const item of items) {
      if (!Number(item.taxPercent)) {
        item.taxPercent = defaultLineTaxPercent(item, products, taxDefinitions, fallbackLineTax);
      }
    }
  }

  function applyProductSelection(item: any, productId: string) {
    item.productId = productId;
    if (!productId) return;

    const product = products.find((p: any) => p.id === productId);
    if (!product) return;

    item.description = product.name || item.description;
    item.unitPrice = Number(product.unitPrice ?? product.unit_price ?? item.unitPrice ?? 0);
    item.unit = String(product.unit ?? "");

    if (form.taxMode === "line" && product.taxDefinitionId) {
      const taxDef = taxDefinitions.find((t: any) => t.id === product.taxDefinitionId);
      if (taxDef) {
        item.taxPercent = Number(taxDef.percent || 0);
      }
    }
  }

  function removeItem(index: number) {
    if (items.length > 1) items.splice(index, 1);
  }

  let draggedId = $state<string | null>(null);
  let dragHoverId = $state<string | null>(null);

  function handleDragStart(e: DragEvent, id: string) {
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = "move";
      e.dataTransfer.setData("text/plain", id);
    }
    // Defer setting the state to avoid firing dragend immediately
    setTimeout(() => {
      draggedId = id;
    }, 0);
  }

  function handleDragOver(e: DragEvent, id: string) {
    e.preventDefault();
    if (!draggedId || draggedId === id) return;
    dragHoverId = id;
    if (e.dataTransfer) {
      e.dataTransfer.dropEffect = "move";
    }
  }

  function handleDragLeave(id: string) {
    if (dragHoverId === id) {
      dragHoverId = null;
    }
  }

  function handleDrop(e: DragEvent, targetId: string) {
    e.preventDefault();
    if (!draggedId || draggedId === targetId) {
      draggedId = null;
      dragHoverId = null;
      return;
    }

    const fromIndex = items.findIndex((i: any) => i.id === draggedId);
    const toIndex = items.findIndex((i: any) => i.id === targetId);

    if (fromIndex !== -1 && toIndex !== -1) {
      const removed = items.splice(fromIndex, 1)[0];
      items.splice(toIndex, 0, removed);
    }

    draggedId = null;
    dragHoverId = null;
  }

  function handleDragEnd() {
    draggedId = null;
    dragHoverId = null;
  }

  function handleKeydown(e: KeyboardEvent) {
    if ((e.ctrlKey || e.metaKey) && e.key === "s") {
      e.preventDefault();
      handleSubmit(e as unknown as SubmitEvent);
    }
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      addItem();
    }
  }

  let totals = $derived(
    documentTotals(items, {
      ...form,
      pricesIncludeTax: form.pricesIncludeTax === "true",
      ...discountFields(discount.type, discount.value),
    }),
  );

  async function handleSubmit(e: SubmitEvent | Event) {
    if (e && "preventDefault" in e) e.preventDefault();
    saving = true;
    error = "";

    try {
      const payload = {
        ...form,
        // Only send an explicit invoice number when creating if the user actually
        // typed one; otherwise let the backend assign it using the real customerId.
        invoiceNumber: !initInvoice && !invoiceNumberTouched ? undefined : form.invoiceNumber,
        pricesIncludeTax: form.pricesIncludeTax === "true",
        // In per-line mode the hidden invoice rate must not apply instead when no line has tax.
        // An empty rate is 0, as in the total shown; without a number the backend takes another rate.
        taxRate: form.taxMode === "line" ? 0 : Number(form.taxRate) || 0,
        ...discountFields(discount.type, discount.value),
        items: items.map((i) => ({
          productId: i.productId || undefined,
          description: i.description,
          quantity: Number(i.quantity),
          unit: typeof i.unit === "string" ? i.unit.trim() : "",
          unitPrice: Number(i.unitPrice),
          taxPercent: Number(i.taxPercent || 0),
          taxes: lineTaxes(form.taxMode, i.taxPercent),
          notes: i.notes,
        })),
      };
      // Saved documents (invoices and quotes) are updated through /invoices/:id
      const url = initInvoice ? "/api/v1/invoices/" + initInvoice.id : quoteMode ? "/api/v1/quotes" : "/api/v1/invoices";
      const res = await fetch(url, {
        method: initInvoice ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const d = await res.text();
        let errMsg = quoteMode ? "Failed to save quote" : "Failed to save invoice";
        try {
          const j = JSON.parse(d);
          errMsg = j.error || errMsg;
        } catch {}
        throw new Error(errMsg);
      }

      const txt = await res.text();
      let result;
      try {
        result = JSON.parse(txt);
      } catch (err: any) {
        throw new Error("JSON parse error: " + err.message + " (Response: " + txt.substring(0, 100) + " )");
      }
      goto((quoteMode ? "/quotes/" : "/invoices/") + result.id);
    } catch (err: any) {
      error = err.message;
    } finally {
      saving = false;
    }
  }

  onMount(() => {
    //
  });
</script>

<svelte:window onkeydown={handleKeydown} />

<form id={formId} onsubmit={handleSubmit} class="space-y-6">
  {#if error}
    <div class="alert alert-error">{error}</div>
  {/if}

  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
    <div class="form-control">
      <label class="label" for="invoice-customer">
        <span class="label-text">{t("Customer")} <span class="text-error">*</span></span>
      </label>
      <CustomerCombobox id="invoice-customer" {customers} bind:value={form.customerId} required />
    </div>

    <label class="form-control">
      <div class="label">
        <span class="label-text">{quoteMode ? t("Quote Number") : t("Invoice Number")}</span>
      </div>
      <input type="text" class="input input-bordered w-full" placeholder={quoteMode ? "QUO-2025-001" : t("e.g. INV-2025-001")} bind:value={form.invoiceNumber} oninput={() => (invoiceNumberTouched = true)} />
    </label>

    <label class="form-control">
      <div class="label">
        <span class="label-text">{t("Currency")}</span>
      </div>
      <input type="text" class="input input-bordered w-full" bind:value={form.currency} />
    </label>

    <label class="form-control">
      <div class="label">
        <span class="label-text">{t("Status")}</span>
      </div>
      <select class="select select-bordered w-full" bind:value={form.status}>
        {#if quoteMode}
          <option value="draft">{t("Draft")}</option>
          <option value="sent">{t("Sent")}</option>
          <option value="accepted">{t("Accepted")}</option>
          <option value="declined">{t("Declined")}</option>
          <option value="expired" disabled>{t("Expired")}</option>
        {:else}
          <option value="draft">{t("Draft")}</option>
          <option value="sent">{t("Sent")}</option>
          <option value="paid">{t("Paid")}</option>
          <option value="complete">{t("Complete")}</option>
          <option value="overdue">{t("Overdue")}</option>
          <option value="voided">{t("Voided")}</option>
        {/if}
      </select>
    </label>
  </div>

  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
    <label class="form-control">
      <div class="label">
        <span class="label-text">{t("Issue Date")}</span>
      </div>
      <DateInput bind:value={form.issueDate} onchange={issueDateChanged} required />
    </label>

    <label class="form-control">
      <div class="label">
        <span class="label-text">{quoteMode ? t("Valid until") : t("Due Date")}</span>
      </div>
      <DateInput bind:value={form.dueDate} onchange={() => (dueDateTouched = true)} />
    </label>
  </div>

  <div>
    <div class="mb-2 flex items-center justify-between">
      <div class="block text-sm font-semibold">
        {t("Items")} <span class="text-error">*</span>
      </div>
      <button type="button" class="btn btn-sm" onclick={addItem}>
        <Plus size={16} />
        <span class="ml-2">{t("Add item")}</span>
      </button>
    </div>

    <div class="mb-1 hidden flex-row flex-nowrap items-center gap-2 text-xs font-medium opacity-60 lg:flex">
      <div class="w-6 shrink-0"></div>
      {#if products.length > 0}
        <div class="w-44 max-w-xs shrink-0 text-center">{t("Product")}</div>
      {/if}
      <div class="min-w-0 flex-1 pl-3">{t("Description")}</div>
      <div class="w-16 shrink-0 text-center sm:w-20">{t("Quantity")}</div>
      <div class="w-24 shrink-0 text-center">{t("Unit")}</div>
      <div class="w-24 shrink-0 text-center">{t("Price")}</div>
      {#if form.taxMode === "line"}
        <div class="w-20 shrink-0 text-center">{t("Tax %")}</div>
      {/if}
      <div class="w-40 max-w-xs shrink-0 text-center">{t("Notes")}</div>
      <div class="w-8 shrink-0"></div>
    </div>

    <div class="space-y-3" role="list">
      {#each items as item, i (item.id)}
        <div
          role="listitem"
          class="rounded-box flex flex-nowrap items-center gap-2 p-1 transition-colors {draggedId === item.id ? 'opacity-50' : ''} {dragHoverId === item.id ? 'bg-base-200' : ''}"
          draggable="true"
          ondragstart={(e) => handleDragStart(e, item.id)}
          ondragover={(e) => handleDragOver(e, item.id)}
          ondragleave={() => handleDragLeave(item.id)}
          ondrop={(e) => handleDrop(e, item.id)}
          ondragend={handleDragEnd}
        >
          <button type="button" class="btn btn-ghost btn-sm btn-square shrink-0 cursor-move opacity-40 hover:opacity-100" tabindex="-1">
            <GripVertical size={16} />
          </button>

          {#if products.length > 0}
            <ProductCombobox id="product-{item.id}" class="w-44 max-w-xs shrink-0" {products} value={item.productId} onchange={(productId: string) => applyProductSelection(item, productId)} />
          {/if}

          <input class="input input-bordered w-full min-w-0" bind:value={item.description} placeholder={t("Description")} required />
          <input type="number" min="0" step="any" class="input input-bordered w-16 shrink-0 text-center sm:w-20" bind:value={item.quantity} />
          <input class="input input-bordered w-24 shrink-0 text-center" bind:value={item.unit} placeholder={t("Unit")} />
          <input type="number" step="any" class="input input-bordered w-24 shrink-0 text-center" bind:value={item.unitPrice} />
          {#if form.taxMode === "line"}
            <input type="number" min="0" step="any" class="input input-bordered w-20 shrink-0 text-center" bind:value={item.taxPercent} placeholder="%" />
          {/if}
          <input class="input input-bordered w-40 max-w-xs shrink-0" bind:value={item.notes} placeholder={t("Notes")} />

          <button type="button" class="btn btn-ghost btn-square btn-sm shrink-0" onclick={() => removeItem(i)} aria-label={t("Remove item")}>&times;</button>
        </div>
      {/each}
    </div>

    <div class="mt-6 flex flex-col items-end space-y-2 text-sm">
      <div class="flex w-48 justify-between">
        <span>{t("Subtotal")}:</span>
        <span>{totals.subtotal.toFixed(2)}</span>
      </div>
      {#if totals.discountAmount > 0}
        <div class="flex w-48 justify-between">
          <span>{t("Discount")}:</span>
          <span>-{totals.discountAmount.toFixed(2)}</span>
        </div>
      {/if}
      {#if totals.taxAmount !== 0}
        <div class="flex w-48 justify-between">
          <span>{t("Tax")}:</span>
          <span>{totals.taxAmount.toFixed(2)}</span>
        </div>
      {/if}
      <div class="flex w-48 justify-between text-lg font-bold">
        <span>{t("Total")}:</span>
        <span>{totals.total.toFixed(2)} {form.currency}</span>
      </div>
    </div>
  </div>

  <div class="flex gap-4 text-xs opacity-50">
    <span class="flex items-center gap-1"
      ><kbd class="kbd kbd-xs">Ctrl</kbd>+<kbd class="kbd kbd-xs">S</kbd>
      {t("Save")}</span
    >
    <span class="flex items-center gap-1"
      ><kbd class="kbd kbd-xs">Ctrl</kbd>+<kbd class="kbd kbd-xs">Enter</kbd>
      {t("Add item")}</span
    >
  </div>

  <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
    <div class="form-control">
      <label class="label" for="invoice-discount">
        <span class="label-text">{t("Discount")}</span>
      </label>
      <div class="join w-full">
        <input
          id="invoice-discount"
          type="number"
          class="input input-bordered join-item w-full"
          bind:value={discount.value}
          min="0"
          max={discount.type === "percentage" ? 100 : undefined}
          step={discount.type === "percentage" ? "any" : "0.01"}
        />
        <select class="select select-bordered join-item w-24 shrink-0" bind:value={discount.type} aria-label={t("Discount type")}>
          <option value="percentage">%</option>
          <option value="amount">{editorCurrency(form, initSettings)}</option>
        </select>
      </div>
    </div>

    <label class="form-control">
      <div class="label"><span class="label-text">{t("Tax Mode")}</span></div>
      <select class="select select-bordered w-full" bind:value={form.taxMode} onchange={applyLineTaxDefaults}>
        <option value="invoice">{t("Invoice total")}</option>
        <option value="line">{t("Per line")}</option>
      </select>
    </label>

    <label class="form-control" class:hidden={form.taxMode !== "invoice"}>
      <div class="label">
        <span class="label-text">{t("Tax Rate (%)")}</span>
      </div>
      <input type="number" class="input input-bordered w-full" bind:value={form.taxRate} step="any" min="0" />
    </label>

    <label class="form-control">
      <div class="label">
        <span class="label-text">{t("Prices include tax?")}</span>
      </div>
      <select class="select select-bordered w-full" bind:value={form.pricesIncludeTax}>
        <option value="false">{t("No")}</option>
        <option value="true">{t("Yes")}</option>
      </select>
    </label>

    <label class="form-control">
      <div class="label">
        <span class="label-text">{t("Rounding mode")}</span>
      </div>
      <select class="select select-bordered w-full" bind:value={form.roundingMode}>
        <option value="line">{t("Round per line")}</option>
        <option value="total">{t("Round on total")}</option>
      </select>
    </label>

    <label class="form-control">
      <div class="label">
        <span class="label-text">{t("Invoice Language")}</span>
      </div>
      <select class="select select-bordered w-full" bind:value={form.locale}>
        <option value="">{t("Automatic (from customer)")}</option>
        <option value="en">{t("English")}</option>
        <option value="nl">{t("Nederlands")}</option>
        <option value="de">{t("Deutsch")}</option>
        <option value="es">{t("Español")}</option>
        <option value="tr">{t("Türkçe")}</option>
        <option value="pt-br">{t("Português (Brasil)")}</option>
        <option value="es-ar">{t("Español (Argentina)")}</option>
        <option value="ar">العربية</option>
      </select>
    </label>
  </div>

  <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
    <label class="form-control">
      <div class="label">
        <span class="label-text">{t("Payment Terms")}</span>
      </div>
      <textarea class="textarea textarea-bordered h-24 w-full" bind:value={form.paymentTerms}></textarea>
      <p class="mt-1 text-xs opacity-70">
        {t("Placeholders")}: <code>{"{DUE_DATE}"}</code> {t("due date")}, <code>{"{DAYS}"}</code> {t("days until due")}. {t("Terms with a placeholder are left out when there is no due date.")}
      </p>
    </label>

    <label class="form-control">
      <div class="label"><span class="label-text">{t("Notes")}</span></div>
      <textarea class="textarea textarea-bordered h-24 w-full" bind:value={form.notes}></textarea>
    </label>
  </div>
</form>
