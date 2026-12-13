<script lang="ts">
  // Date field that shows and accepts dates in the "Date Format" setting.
  // A plain <input type="date"> is drawn by the browser in the browser's
  // language (e.g. MM/DD/YYYY), which the page cannot change. The value is
  // always YYYY-MM-DD, like <input type="date">; the calendar button opens the
  // browser's date picker through a hidden native input.
  import { getContext, untrack } from "svelte";
  import { CalendarDays } from "lucide-svelte";
  import { formatDate, parseDateInput } from "$lib/utils/date";

  let {
    value = $bindable(""),
    required = false,
    disabled = false,
    id = undefined,
    onchange = undefined,
  }: {
    value?: string;
    required?: boolean;
    disabled?: boolean;
    id?: string;
    /** Called after the user changed the date (typed or picked) */
    onchange?: (value: string) => void;
  } = $props();

  const t = getContext("i18n") as (key: string) => string;
  const getLoc = getContext("localization") as (() => any) | undefined;
  const format = $derived(getLoc?.()?.dateFormat || "YYYY-MM-DD");

  const display = (iso: string) => (iso ? formatDate(`${iso}T00:00:00.000Z`, format) : "");

  // Filled right away so server-rendered pages show the date too
  let text = $state(untrack(() => display(value)));
  let invalid = $state(false);
  let focused = $state(false);
  let textInput: HTMLInputElement | undefined = $state();
  let picker: HTMLInputElement | undefined = $state();

  // Show the value in the configured format whenever it changes from outside
  // (e.g. a default due date), but not while the user is typing
  $effect(() => {
    const shown = display(value);
    if (!untrack(() => focused)) showValue(shown);
  });

  function showValue(shown = display(value)) {
    text = shown;
    invalid = false;
    textInput?.setCustomValidity("");
  }

  function commit(next: string) {
    if (next === value) return;
    value = next;
    onchange?.(next);
  }

  function onTextInput() {
    const parsed = parseDateInput(text, format);
    invalid = parsed === null;
    // Block form submission while the text is not a date
    textInput?.setCustomValidity(invalid ? t("Invalid date") : "");
    if (parsed !== null) commit(parsed);
  }

  function onBlur() {
    focused = false;
    // Tidy a valid entry ("1.2.26" -> "01.02.2026"); text that is not a date
    // goes back to the last valid date
    showValue();
  }

  function openPicker() {
    if (!picker || disabled) return;
    try {
      picker.showPicker();
    } catch {
      picker.focus();
      picker.click();
    }
  }

  function onPicked() {
    if (!picker) return;
    commit(picker.value);
    showValue();
  }
</script>

<div class="join relative w-full">
  <input
    bind:this={textInput}
    {id}
    type="text"
    inputmode="numeric"
    autocomplete="off"
    class="input input-bordered join-item w-full"
    class:input-error={invalid}
    placeholder={format}
    aria-invalid={invalid}
    {required}
    {disabled}
    bind:value={text}
    oninput={onTextInput}
    onfocus={() => (focused = true)}
    onblur={onBlur}
  />
  <button type="button" class="btn btn-square join-item" {disabled} onclick={openPicker} aria-label={t("Open calendar")} title={t("Open calendar")}>
    <CalendarDays size={18} />
  </button>
  <!-- Native picker behind the button: only used for its calendar pop-up -->
  <input bind:this={picker} type="date" tabindex="-1" aria-hidden="true" class="pointer-events-none absolute right-0 bottom-0 h-px w-px opacity-0" value={value || ""} onchange={onPicked} />
</div>
