<script lang="ts">
  import { Save, CircleAlert, Building2, Palette, Sun, Languages, LayoutTemplate, CreditCard, Percent, Package, Hash, FileCodeCorner, Shield } from "lucide-svelte";
  import { getContext } from "svelte";
  import { tKey } from "$lib/i18n/mod";
  import { invalidateAll } from "$app/navigation";
  import { page } from "$app/state";
  import QRCode from "qrcode";
  import ThemeToggle from "$lib/components/ThemeToggle.svelte";
  import CountrySelect from "$lib/components/CountrySelect.svelte";
  import TaxDefinitionsManager from "./components/TaxDefinitionsManager.svelte";
  import ProductOptionsManager from "./components/ProductOptionsManager.svelte";
  import TemplateOptionsManager from "./components/TemplateOptionsManager.svelte";
  import BrandingManager from "./components/BrandingManager.svelte";
  import { isValidBic, isValidIban } from "$lib/utils/sepa";
  import { isValidNanoAddress } from "$lib/utils/nano";

  let { data } = $props();
  let t = getContext("i18n") as (key: string) => string;
  const asBool = (value: unknown, fallback = false) =>
    value === undefined || value === null || value === ""
      ? fallback
      : String(value).toLowerCase() === "true";

  // Checkbox settings arrive from the API as "true"/"false" strings. A checkbox
  // bound to the string "false" shows as checked, so convert them to booleans.
  // Missing values use the backend's default (invoice numbering is on).
  const BOOL_SETTINGS: Record<string, boolean> = {
    allowProtectedInvoiceChanges: false,
    defaultPricesIncludeTax: false,
    invoiceNumberingEnabled: true,
    embedXmlInPdf: false,
    embedXmlInHtml: false,
    girocodeEnabled: false,
    paypalInvoiceEnabled: false,
  };
  const withBools = (values: Record<string, unknown>) => {
    const out: Record<string, any> = { ...values };
    for (const [key, fallback] of Object.entries(BOOL_SETTINGS)) {
      out[key] = asBool(values[key], fallback);
    }
    return out;
  };

  let initialSettings = $derived(data.settings || {});
  let baselineSettings = $state({} as Record<string, any>);
  let settings = $state({
    dateFormat: "YYYY-MM-DD",
    numberFormat: "comma",
    postalCityFormat: "auto",
    invoiceFallbackLocale: "",
    creditNoteNumbering: "shared",
    defaultTaxMode: "invoice",
    defaultRoundingMode: "line",
    paypalMode: "sandbox",
    ...withBools(initialSettings as Record<string, unknown>),
  } as Record<string, any>);

  let saving = $state(false);
  let error = $state("");
  let success = $state("");
  let twoFactorLoading = $state(false);
  let twoFactorVerifying = $state(false);
  let twoFactorError = $state("");
  let twoFactorSuccess = $state("");
  let twoFactorToken = $state("");
  let otpAuthUrl = $state("");
  let otpQrDataUrl = $state("");
  let recoveryCodes = $state([] as string[]);
  let twoFactorEnabled = $state(Boolean((data as any)?.user?.twoFactorEnabled));
  let twoFactorDisabling = $state(false);
  let twoFactorDisableConfirm = $state(false);
  let twoFactorDisableCode = $state("");
  let xmlProfiles = $derived((data.xmlProfiles || []) as Array<{ id: string; name: string }>);

  let demoMode = $derived((data as any)?.demoMode === true || (data as any)?.demoMode === "true");
  let requestedSection = $derived(page.url.searchParams.get("section") || "company");
  let section = $derived(requestedSection === "security" && demoMode ? "company" : requestedSection);
  let canUpdateSettings = $derived(true); // TODO: user permissions
  let paypalConfigured = $derived(String(settings.paypalConfigured) === "true");
  let paypalFromEnv = $derived(String(settings.paypalConfigSource) === "env");
  let paypalSecretSaved = $derived(String(settings.paypalSecretSet) === "true" && !settings.paypalSecretClear);
  // The switch can be turned on together with entering new credentials.
  let paypalReady = $derived(
    paypalConfigured || Boolean(String(settings.paypalClientId ?? "").trim() && (String(settings.paypalSecret ?? "").trim() || paypalSecretSaved)),
  );
  let paypalTesting = $state(false);
  let paypalTest = $state(null as null | { ok: boolean; invoicing?: boolean; error?: string });
  function clearPaypalSecret() {
    settings.paypalSecret = "";
    settings.paypalSecretClear = true;
  }
  async function testPaypalConnection() {
    paypalTesting = true;
    paypalTest = null;
    try {
      const res = await fetch("/api/v1/settings/paypal/test", { method: "POST" });
      paypalTest = await res.json();
    } catch (err: any) {
      paypalTest = { ok: false, error: err?.message || String(err) };
    } finally {
      paypalTesting = false;
    }
  }
  let paypalWebhookConfigured = $derived(String(settings.paypalWebhookConfigured) === "true");
  let paypalWebhookUrl = $derived(`${page.url.origin}/api/v1/public/webhooks/paypal`);
  let ibanInvalid = $derived(Boolean(settings.girocodeEnabled) && !isValidIban(settings.bankIban));
  let bicInvalid = $derived(Boolean(settings.girocodeEnabled) && Boolean(String(settings.bankBic ?? "").trim()) && !isValidBic(settings.bankBic));
  let nanoAddressInvalid = $derived(Boolean(String(settings.nanoAddress ?? "").trim()) && !isValidNanoAddress(settings.nanoAddress));

  // Keep settings synced if data.settings changes from an external invalidation
  $effect(() => {
    if (data.settings) {
      baselineSettings = { ...data.settings };
      if (Object.keys(settings).length === 0) {
        settings = withBools(data.settings);
      } else {
        // Just make sure the references don't break
      }
    }
  });

  async function saveSettings(e: SubmitEvent) {
    e.preventDefault();
    error = "";
    success = "";
    if (ibanInvalid || bicInvalid) {
      error = t("Please enter a valid IBAN and BIC for the GiroCode, or turn it off.");
      return;
    }
    if (nanoAddressInvalid) {
      error = t("Please enter a valid Nano address.");
      return;
    }
    saving = true;

    try {
      const current = JSON.parse(JSON.stringify(settings)) as Record<string, any>;
      const baseline = JSON.parse(JSON.stringify(baselineSettings)) as Record<string, any>;
      const payload: Record<string, any> = {};
      for (const [key, value] of Object.entries(current)) {
        if (key in BOOL_SETTINGS) {
          const normalized = Boolean(value);
          const baselineNormalized = asBool(baseline[key], BOOL_SETTINGS[key]);
          if (normalized !== baselineNormalized) {
            payload[key] = normalized;
          }
          continue;
        }
        if (JSON.stringify(value) !== JSON.stringify(baseline[key])) {
          payload[key] = value;
        }
      }
      if (Object.keys(payload).length === 0) {
        success = t("Settings updated successfully");
        return;
      }
      const res = await fetch("/api/v1/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (!res.ok) throw new Error(t("Failed to save settings"));

      const latestRes = await fetch("/api/v1/settings");
      if (latestRes.ok) {
        const latest = await latestRes.json();
        settings = {
          ...withBools(latest),
          dateFormat: latest.dateFormat || "YYYY-MM-DD",
          numberFormat: latest.numberFormat || "comma",
          postalCityFormat: latest.postalCityFormat || "auto",
          creditNoteNumbering: latest.creditNoteNumbering || "shared",
          paypalMode: latest.paypalMode || "sandbox",
        };
        baselineSettings = { ...latest };
      }

      success = t("Settings updated successfully");
      await invalidateAll();
    } catch (err: any) {
      error = err.message;
    } finally {
      saving = false;
    }
  }

  async function startTwoFactorSetup() {
    twoFactorLoading = true;
    twoFactorError = "";
    twoFactorSuccess = "";
    recoveryCodes = [];
    twoFactorToken = "";
    try {
      const res = await fetch("/api/v1/users/me/2fa/setup", { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body?.error || t("Failed to generate 2FA setup"));
      }
      otpAuthUrl = String(body?.otpAuthUrl || "");
      if (!otpAuthUrl) throw new Error(t("Invalid server response"));
      otpQrDataUrl = await QRCode.toDataURL(otpAuthUrl);
      twoFactorSuccess = t("Scan this QR code with your authenticator app");
    } catch (err: any) {
      twoFactorError = err?.message || t("Failed to generate 2FA setup");
    } finally {
      twoFactorLoading = false;
    }
  }

  async function disableTwoFactor(e: SubmitEvent) {
    e.preventDefault();
    twoFactorDisabling = true;
    twoFactorError = "";
    twoFactorSuccess = "";
    try {
      const code = String(twoFactorDisableCode || "")
        .replace(/\s+/g, "")
        .trim();
      if (!/^\d{6}$/.test(code)) throw new Error(t("Enter 6-digit code"));
      const res = await fetch("/api/v1/users/me/2fa", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: code }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body?.error || t("Failed to disable two-factor authentication"));
      }
      twoFactorEnabled = false;
      twoFactorDisableConfirm = false;
      twoFactorDisableCode = "";
      otpAuthUrl = "";
      otpQrDataUrl = "";
      recoveryCodes = [];
      twoFactorSuccess = t("Two-factor authentication disabled");
      await invalidateAll();
    } catch (err: any) {
      twoFactorError = err?.message || t("Failed to disable two-factor authentication");
    } finally {
      twoFactorDisabling = false;
    }
  }

  async function verifyTwoFactor(e: SubmitEvent) {
    e.preventDefault();
    twoFactorVerifying = true;
    twoFactorError = "";
    twoFactorSuccess = "";
    recoveryCodes = [];
    try {
      const token = String(twoFactorToken || "")
        .replace(/\s+/g, "")
        .trim();
      if (!/^\d{6}$/.test(token)) throw new Error(t("Enter 6-digit code"));
      const res = await fetch("/api/v1/users/me/2fa/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(body?.error || t("Failed to enable two-factor authentication"));
      }
      twoFactorEnabled = true;
      recoveryCodes = Array.isArray(body?.recoveryCodes) ? body.recoveryCodes.map((c: unknown) => String(c)) : [];
      twoFactorSuccess = t("Two-factor authentication enabled");
      otpAuthUrl = "";
      otpQrDataUrl = "";
      twoFactorToken = "";
      await invalidateAll();
    } catch (err: any) {
      twoFactorError = err?.message || t("Failed to enable two-factor authentication");
    } finally {
      twoFactorVerifying = false;
    }
  }

  const sections = [
    { id: "company", label: tKey("Company"), icon: Building2 },
    { id: "branding", label: tKey("Branding"), icon: Palette },
    { id: "appearance", label: tKey("Appearance"), icon: Sun },
    { id: "localization", label: tKey("Localization"), icon: Languages },
    {
      id: "templates",
      label: tKey("Templates"),
      icon: LayoutTemplate,
      condition: () => data.hasTemplates,
    },
    { id: "payments", label: tKey("Payments"), icon: CreditCard },
    { id: "tax", label: tKey("Tax"), icon: Percent },
    { id: "products", label: tKey("Products"), icon: Package },
    { id: "numbering", label: tKey("Numbering"), icon: Hash },
    { id: "xml", label: tKey("XML Export"), icon: FileCodeCorner },
    { id: "security", label: tKey("Security"), icon: Shield, condition: () => !demoMode },
  ];

  function getSectionUrl(id: string) {
    const url = new URL(page.url);
    url.searchParams.set("section", id);
    return url.toString();
  }
</script>

<div class="mb-4">
  <h1 class="text-2xl font-semibold">{t("Settings")}</h1>
</div>

{#if error || data.error}
  <div class="alert alert-error mb-4">
    <CircleAlert size={20} />
    <span>{error || data.error}</span>
  </div>
{/if}

{#if success}
  <div class="alert alert-success mb-4">
    <span>{success}</span>
  </div>
{/if}

<div class="grid grid-cols-1 gap-6 md:grid-cols-[16rem_1fr]">
  <aside class="hidden md:block">
    <ul class="menu bg-base-200 rounded-box w-full gap-1 p-2">
      {#each sections.filter((s) => (s.condition ? s.condition() : true)) as s (s.id)}
        <li>
          <a href={getSectionUrl(s.id)} class={section === s.id ? "active" : ""}>
            <s.icon size={20} class="mr-2" />
            {t(s.label)}
          </a>
        </li>
      {/each}
    </ul>
  </aside>

  <div class="md:hidden">
    <select class="select select-bordered w-full" onchange={(e) => (window.location.href = getSectionUrl(e.currentTarget.value))}>
      {#each sections.filter((s) => (s.condition ? s.condition() : true)) as s (s.id)}
        <option value={s.id} selected={section === s.id}>{t(s.label)}</option>
      {/each}
    </select>
  </div>

  <section class="space-y-4">
    {#if !canUpdateSettings}
      <div class="alert alert-warning mb-4">
        <CircleAlert size={16} />
        <span>{t("You do not have permission to modify settings.")}</span>
      </div>
    {/if}

    {#if section === "tax"}
      <form onsubmit={saveSettings} class="bg-base-100 rounded-box border-base-200 mb-6 max-w-4xl space-y-6 border p-6">
        <h2 class="text-xl font-semibold">{t("Tax Settings")}</h2>
        <label class="form-control"
          ><div class="label">
            <span class="label-text">{t("Tax Label")}</span>
          </div>
          <input type="text" class="input input-bordered w-full" bind:value={settings.taxLabel} disabled={!canUpdateSettings} />
        </label>
        <label class="form-control"
          ><div class="label">
            <span class="label-text">{t("Default Tax Rate")}</span>
          </div>
          <input type="number" class="input input-bordered w-full" bind:value={settings.defaultTaxRate} disabled={!canUpdateSettings} step="0.01" />
        </label>
        <label class="form-control"
          ><div class="label">
            <span class="label-text">{t("Default Tax Mode")}</span>
          </div>
          <select class="select select-bordered w-full" bind:value={settings.defaultTaxMode} disabled={!canUpdateSettings}>
            <option value="invoice">{t("Invoice total")}</option>
            <option value="line">{t("Per line")}</option>
          </select>
          <p class="mt-2 text-xs opacity-70">{t("Tax mode for new invoices and quotes. With per-line tax, new lines get their product's tax rate or the default tax rate.")}</p>
        </label>
        <label class="label mt-4 mb-2 flex cursor-pointer justify-start gap-4">
          <input type="checkbox" class="checkbox" bind:checked={settings.defaultPricesIncludeTax} disabled={!canUpdateSettings} />
          <span class="label-text">{t("Default Prices Include Tax")}</span>
        </label>
        <label class="form-control"
          ><div class="label">
            <span class="label-text">{t("Rounding Mode")}</span>
          </div>
          <select class="select select-bordered w-full" bind:value={settings.defaultRoundingMode} disabled={!canUpdateSettings}>
            <option value="line">{t("Round per line")}</option>
            <option value="total">{t("Round on total")}</option>
          </select>
        </label>
        <div class="flex justify-end pt-4">
          <button type="submit" class="btn btn-primary" disabled={saving || !canUpdateSettings}><Save size={18} /> {t("Save Settings")}</button>
        </div>
      </form>
      <div class="bg-base-100 rounded-box border-base-200 max-w-4xl border p-6">
        <TaxDefinitionsManager taxDefinitions={data.taxDefinitions} />
      </div>
    {:else if section === "products"}
      <div class="bg-base-100 rounded-box border-base-200 max-w-4xl border p-6">
        <ProductOptionsManager productCategories={data.productCategories} productUnits={data.productUnits} />
      </div>
    {:else if section === "templates"}
      <div class="bg-base-100 rounded-box border-base-200 max-w-4xl border p-6">
        <TemplateOptionsManager templates={data.templates} />
      </div>
    {:else if section === "security"}
      <div class="bg-base-100 rounded-box border-base-200 max-w-4xl space-y-6 border p-6">
        <div class="space-y-2">
          <h2 class="text-xl font-semibold">{t("Security")}</h2>
          <p class="text-sm opacity-80">{t("Protect your account with two-factor authentication.")}</p>
        </div>

        <div class="alert {twoFactorEnabled ? 'alert-success' : 'alert-warning'}">
          <span>
            {twoFactorEnabled ? t("Two-factor authentication is enabled") : t("Two-factor authentication is not enabled")}
          </span>
        </div>

        {#if twoFactorError}
          <div class="alert alert-error"><span>{twoFactorError}</span></div>
        {/if}
        {#if twoFactorSuccess}
          <div class="alert alert-success"><span>{twoFactorSuccess}</span></div>
        {/if}

        <div class="flex flex-wrap gap-3">
          <button class="btn btn-primary" onclick={startTwoFactorSetup} disabled={twoFactorLoading || twoFactorDisabling}>
            {#if twoFactorLoading}
              <span class="loading loading-spinner loading-sm"></span>
            {/if}
            {twoFactorEnabled ? t("Reconfigure 2FA") : t("Set up 2FA")}
          </button>
          {#if twoFactorEnabled && !twoFactorDisableConfirm}
            <button class="btn btn-error btn-outline" onclick={() => (twoFactorDisableConfirm = true)} disabled={twoFactorLoading || twoFactorDisabling}>
              {t("Disable 2FA")}
            </button>
          {/if}
        </div>

        {#if twoFactorDisableConfirm}
          <div class="bg-base-200 rounded-box space-y-3 p-4">
            <p class="font-semibold">{t("Confirm disable two-factor authentication")}</p>
            <p class="text-sm opacity-80">{t("Enter your current 2FA code to confirm.")}</p>
            <form class="flex flex-wrap items-end gap-3" onsubmit={disableTwoFactor}>
              <label class="form-control">
                <div class="label"><span class="label-text">{t("2FA code")}</span></div>
                <input
                  class="input input-bordered input-sm w-40"
                  type="text"
                  bind:value={twoFactorDisableCode}
                  inputmode="numeric"
                  maxlength="6"
                  placeholder={t("Enter 6-digit code")}
                  required
                  disabled={twoFactorDisabling}
                  autocomplete="one-time-code"
                />
              </label>
              <div class="flex gap-2">
                <button type="submit" class="btn btn-error btn-sm" disabled={twoFactorDisabling}>
                  {#if twoFactorDisabling}
                    <span class="loading loading-spinner loading-sm"></span>
                  {/if}
                  {t("Yes, disable")}
                </button>
                <button
                  type="button"
                  class="btn btn-sm"
                  onclick={() => {
                    twoFactorDisableConfirm = false;
                    twoFactorDisableCode = "";
                  }}
                  disabled={twoFactorDisabling}
                >
                  {t("Cancel")}
                </button>
              </div>
            </form>
          </div>
        {/if}

        {#if otpQrDataUrl}
          <div class="space-y-3">
            <img src={otpQrDataUrl} alt={t("2FA QR code")} class="border-base-300 h-48 w-48 rounded border p-2" />
            <p class="text-xs break-all opacity-70">{otpAuthUrl}</p>
            <form class="max-w-sm space-y-3" onsubmit={verifyTwoFactor}>
              <label class="form-control">
                <div class="label">
                  <span class="label-text">{t("2FA code")}</span>
                </div>
                <input
                  class="input input-bordered"
                  type="text"
                  bind:value={twoFactorToken}
                  inputmode="numeric"
                  maxlength="6"
                  placeholder={t("Enter 6-digit code")}
                  required
                  disabled={twoFactorVerifying}
                />
              </label>
              <button type="submit" class="btn btn-success" disabled={twoFactorVerifying}>
                {#if twoFactorVerifying}
                  <span class="loading loading-spinner loading-sm"></span>
                {/if}
                {t("Verify and Enable 2FA")}
              </button>
            </form>
          </div>
        {/if}

        {#if recoveryCodes.length > 0}
          <div class="bg-base-200 rounded-box space-y-2 p-4">
            <p class="font-semibold">{t("Recovery codes (save these now)")}</p>
            <p class="text-sm opacity-80">{t("These codes are shown once and can be used if you lose access to your authenticator app.")}</p>
            <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {#each recoveryCodes as code (code)}
                <code class="bg-base-100 rounded px-3 py-2">{code}</code>
              {/each}
            </div>
          </div>
        {/if}
      </div>
    {:else if section !== "templates" && section !== "products" && section !== "tax" && section !== "security"}
      <form onsubmit={saveSettings} class="bg-base-100 rounded-box border-base-200 max-w-4xl space-y-6 border p-6">
        {#if section === "company"}
          <div class="space-y-4">
            <h2 class="text-xl font-semibold">{t("Company Information")}</h2>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label class="form-control"
                ><div class="label">
                  <span class="label-text">{t("Company Name")}</span>
                </div>
                <input type="text" class="input input-bordered w-full" bind:value={settings.companyName} disabled={!canUpdateSettings} />
              </label>
              <label class="form-control"
                ><div class="label">
                  <span class="label-text">{t("Currency")}</span>
                </div>
                <input type="text" class="input input-bordered w-full" bind:value={settings.currency} disabled={!canUpdateSettings} />
              </label>
            </div>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Company Address")}</span>
              </div>
              <textarea class="textarea textarea-bordered w-full" bind:value={settings.companyAddress} disabled={!canUpdateSettings}></textarea>
            </label>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label class="form-control"
                ><div class="label">
                  <span class="label-text">{t("City")}</span>
                </div>
                <input type="text" class="input input-bordered w-full" bind:value={settings.companyCity} disabled={!canUpdateSettings} />
              </label>
              <label class="form-control"
                ><div class="label">
                  <span class="label-text">{t("Postal Code")}</span>
                </div>
                <input type="text" class="input input-bordered w-full" bind:value={settings.companyPostalCode} disabled={!canUpdateSettings} />
              </label>
            </div>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label class="form-control"
                ><div class="label">
                  <span class="label-text">{t("Email")}</span>
                </div>
                <input type="email" class="input input-bordered w-full" bind:value={settings.companyEmail} disabled={!canUpdateSettings} />
              </label>
              <label class="form-control"
                ><div class="label">
                  <span class="label-text">{t("Phone")}</span>
                </div>
                <input type="text" class="input input-bordered w-full" bind:value={settings.companyPhone} disabled={!canUpdateSettings} />
              </label>
            </div>
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label class="form-control"
                ><div class="label">
                  <span class="label-text">{t("Tax ID")}</span>
                </div>
                <input type="text" class="input input-bordered w-full" bind:value={settings.companyTaxId} disabled={!canUpdateSettings} />
              </label>
              <div class="form-control">
                <label class="label" for="companyCountryCode">
                  <span class="label-text">{t("Country")}</span>
                </label>
                <CountrySelect id="companyCountryCode" bind:value={settings.companyCountryCode} disabled={!canUpdateSettings} />
              </div>
            </div>
          </div>
        {:else if section === "branding"}
          <BrandingManager {settings} templates={data.templates} {canUpdateSettings} />
        {:else if section === "appearance"}
          <div class="space-y-4">
            <h2 class="text-xl font-semibold">{t("Appearance")}</h2>
            <p>{t("Adjust the look and feel of the application.")}</p>
            <ThemeToggle />
          </div>
        {:else if section === "localization"}
          <div class="space-y-4">
            <h2 class="text-xl font-semibold">{t("Localization")}</h2>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Language")}</span>
              </div>
              <select name="locale" class="select select-bordered w-full" bind:value={settings.locale} disabled={!canUpdateSettings}>
                <option value="en">{t("English")}</option>
                <option value="bg">Български</option>
                <option value="nl">{t("Nederlands")}</option>
                <option value="de">{t("Deutsch")}</option>
                <option value="es">{t("Español")}</option>
                <option value="tr">{t("Türkçe")}</option>
                <option value="es-mx">{t("Español (México)")}</option>
                <option value="pt-br">{t("Português (Brasil)")}</option>
                <option value="es-ar">{t("Español (Argentina)")}</option>
                <option value="ar">العربية</option>
              </select>
            </label>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Invoice Fallback Language")}</span>
              </div>
              <select name="invoiceFallbackLocale" class="select select-bordered w-full" bind:value={settings.invoiceFallbackLocale} disabled={!canUpdateSettings}>
                <option value="">{t("Same as interface language")}</option>
                <option value="en">{t("English")}</option>
                <option value="nl">{t("Nederlands")}</option>
                <option value="de">{t("Deutsch")}</option>
                <option value="es">{t("Español")}</option>
                <option value="tr">{t("Türkçe")}</option>
                <option value="pt-br">{t("Português (Brasil)")}</option>
                <option value="es-ar">{t("Español (Argentina)")}</option>
                <option value="ar">العربية</option>
              </select>
              <div class="label">
                <span class="label-text-alt opacity-70">{t("Used for invoices when the customer's language is not available.")}</span>
              </div>
            </label>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Date Format")}</span>
              </div>
              <select class="select select-bordered w-full" bind:value={settings.dateFormat} disabled={!canUpdateSettings}>
                <option value="YYYY-MM-DD">YYYY-MM-DD</option>
                <option value="DD.MM.YYYY">DD.MM.YYYY</option>
              </select>
            </label>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Number Format")}</span>
              </div>
              <select class="select select-bordered w-full" bind:value={settings.numberFormat} disabled={!canUpdateSettings}>
                <option value="comma">1,000.00</option>
                <option value="period">1.000,00</option>
              </select>
            </label>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Postal/City Format")}</span>
              </div>
              <select class="select select-bordered w-full" bind:value={settings.postalCityFormat} disabled={!canUpdateSettings}>
                <option value="auto">{t("Auto (from country)")}</option>
                <option value="postal-city">{t("Postal Code + City")}</option>
                <option value="city-postal">{t("City + Postal Code")}</option>
              </select>
            </label>
          </div>
        {:else if section === "payments"}
          <div class="space-y-4">
            <h2 class="text-xl font-semibold">{t("Payments & Texts")}</h2>
            <div class="alert alert-warning">
              <CircleAlert size={16} />
              <span>{t("Allowing edits/deletes for sent or paid invoices can violate invoice retention laws. Only enable this if you understand the legal impact.")}</span>
            </div>
            <label class="label flex cursor-pointer justify-start gap-4">
              <input type="checkbox" class="checkbox" bind:checked={settings.allowProtectedInvoiceChanges} disabled={!canUpdateSettings} />
              <span class="label-text">{t("Allow editing and deleting sent/paid invoices")}</span>
            </label>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Payment Methods")}</span>
              </div>
              <textarea class="textarea textarea-bordered w-full" bind:value={settings.paymentMethods} disabled={!canUpdateSettings}></textarea>
            </label>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Bank Account")}</span>
              </div>
              <textarea class="textarea textarea-bordered w-full" bind:value={settings.bankAccount} disabled={!canUpdateSettings}></textarea>
            </label>
            <div class="border-base-300 rounded-box space-y-4 border p-4">
              <label class="label flex cursor-pointer justify-start gap-4">
                <input type="checkbox" class="checkbox" bind:checked={settings.girocodeEnabled} disabled={!canUpdateSettings} />
                <span class="label-text">{t("Show GiroCode (SEPA QR code) on invoices")}</span>
              </label>
              <p class="text-xs opacity-70">
                {t("Customers scan it with their banking app to prefill a bank transfer with your account, the amount and the invoice number. It is only shown on EUR invoices that are not paid yet.")}
              </p>
              {#if settings.girocodeEnabled}
                <label class="form-control"
                  ><div class="label">
                    <span class="label-text">{t("Account Holder")}</span>
                  </div>
                  <input type="text" maxlength="70" class="input input-bordered w-full" bind:value={settings.bankAccountHolder} placeholder={settings.companyName || ""} disabled={!canUpdateSettings} />
                  <div class="label">
                    <span class="label-text-alt opacity-70">{t("Leave empty to use the company name.")}</span>
                  </div>
                </label>
                <label class="form-control"
                  ><div class="label">
                    <span class="label-text">{t("IBAN")}</span>
                  </div>
                  <input type="text" class="input input-bordered w-full font-mono" class:input-error={ibanInvalid} bind:value={settings.bankIban} placeholder="DE89 3704 0044 0532 0130 00" disabled={!canUpdateSettings} />
                  {#if ibanInvalid}
                    <div class="label">
                      <span class="label-text-alt text-error">{t("Please enter a valid IBAN.")}</span>
                    </div>
                  {/if}
                </label>
                <label class="form-control"
                  ><div class="label">
                    <span class="label-text">{t("BIC (optional)")}</span>
                  </div>
                  <input type="text" class="input input-bordered w-full font-mono" class:input-error={bicInvalid} bind:value={settings.bankBic} placeholder="COBADEFFXXX" disabled={!canUpdateSettings} />
                  {#if bicInvalid}
                    <div class="label">
                      <span class="label-text-alt text-error">{t("Please enter a valid BIC.")}</span>
                    </div>
                  {/if}
                </label>
              {/if}
            </div>
            <div class="border-base-300 rounded-box space-y-4 border p-4">
              <label class="form-control"
                ><div class="label">
                  <span class="label-text">{t("Nano (XNO) address")}</span>
                </div>
                <input type="text" class="input input-bordered w-full font-mono" class:input-error={nanoAddressInvalid} bind:value={settings.nanoAddress} placeholder="nano_1..." disabled={!canUpdateSettings} />
                {#if nanoAddressInvalid}
                  <div class="label">
                    <span class="label-text-alt text-error">{t("Please enter a valid Nano address.")}</span>
                  </div>
                {/if}
              </label>
              <p class="text-xs opacity-70">
                {t("Customers scan the Nano QR code with a Nano wallet to prefill a transfer of the invoice total to this address. It is only shown on XNO invoices that are not paid yet. Leave empty to turn it off.")}
              </p>
            </div>
            <div class="border-base-300 rounded-box space-y-4 border p-4">
              <label class="label flex cursor-pointer justify-start gap-4">
                <input type="checkbox" class="checkbox" bind:checked={settings.paypalInvoiceEnabled} disabled={!canUpdateSettings || !paypalReady} />
                <span class="label-text">{t("Create a PayPal invoice with QR code for each invoice")}</span>
              </label>
              <p class="text-xs opacity-70">
                {t("When an invoice is sent, Invio creates a matching PayPal invoice and prints its payment link as a QR code. Payments are synced both ways: an invoice paid on PayPal is marked paid in Invio, and an invoice paid another way is marked paid on PayPal.")}
              </p>
              {#if paypalFromEnv}
                <div class="alert alert-info text-sm">
                  <CircleAlert size={16} />
                  <span>{t("The PayPal credentials are set in the server's .env file (PAYPAL_CLIENT_ID, PAYPAL_SECRET), which takes precedence over the fields here.")}</span>
                </div>
              {:else}
                <div class="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <label class="form-control"
                    ><div class="label">
                      <span class="label-text">{t("PayPal Client ID")}</span>
                    </div>
                    <input type="text" autocomplete="off" class="input input-bordered w-full font-mono" bind:value={settings.paypalClientId} disabled={!canUpdateSettings} />
                  </label>
                  <label class="form-control"
                    ><div class="label">
                      <span class="label-text">{t("PayPal Secret")}</span>
                    </div>
                    <input
                      type="password"
                      autocomplete="new-password"
                      class="input input-bordered w-full font-mono"
                      bind:value={settings.paypalSecret}
                      placeholder={paypalSecretSaved ? t("Saved – leave empty to keep it") : ""}
                      disabled={!canUpdateSettings}
                    />
                    {#if paypalSecretSaved}
                      <div class="label">
                        <button type="button" class="link label-text-alt" onclick={clearPaypalSecret} disabled={!canUpdateSettings}>{t("Remove saved secret")}</button>
                      </div>
                    {/if}
                  </label>
                  <label class="form-control"
                    ><div class="label">
                      <span class="label-text">{t("Mode")}</span>
                    </div>
                    <select class="select select-bordered w-full" bind:value={settings.paypalMode} disabled={!canUpdateSettings}>
                      <option value="sandbox">{t("Sandbox (test money)")}</option>
                      <option value="live">{t("Live (real payments)")}</option>
                    </select>
                  </label>
                  <label class="form-control"
                    ><div class="label">
                      <span class="label-text">{t("Webhook ID (optional)")}</span>
                    </div>
                    <input type="text" autocomplete="off" class="input input-bordered w-full font-mono" bind:value={settings.paypalWebhookId} disabled={!canUpdateSettings} />
                  </label>
                </div>
                <p class="text-xs opacity-70">
                  {t("Create a REST app in the PayPal developer dashboard and enable its Invoicing feature. The secret is stored on the server and never shown again.")}
                </p>
              {/if}
              {#if paypalConfigured}
                <div class="flex flex-wrap items-center gap-2 text-sm">
                  <span>{t("PayPal connection")}:</span>
                  {#if settings.paypalActiveMode === "live"}
                    <span class="badge badge-success">{t("Live")}</span>
                  {:else}
                    <span class="badge badge-warning">{t("Sandbox")}</span>
                  {/if}
                  <button type="button" class="btn btn-xs btn-outline" onclick={testPaypalConnection} disabled={paypalTesting}>
                    {paypalTesting ? t("Testing...") : t("Test connection")}
                  </button>
                </div>
                {#if paypalTest}
                  {#if !paypalTest.ok}
                    <div class="alert alert-error text-sm">
                      <CircleAlert size={16} />
                      <span>{t("Connection failed")}: {paypalTest.error}</span>
                    </div>
                  {:else if !paypalTest.invoicing}
                    <div class="alert alert-warning text-sm">
                      <CircleAlert size={16} />
                      <span>{t("Connected, but this PayPal app may not use invoices. Enable the Invoicing feature for the app in the PayPal developer dashboard.")}</span>
                    </div>
                  {:else}
                    <div class="alert alert-success text-sm">
                      <span>{t("Connected. Invoicing is enabled for this PayPal app.")}</span>
                    </div>
                  {/if}
                {/if}
                <div class="text-sm">
                  <div class="opacity-70">{t("Webhook URL for your PayPal app (event: Invoicing)")}:</div>
                  <code class="break-all">{paypalWebhookUrl}</code>
                </div>
                {#if !paypalWebhookConfigured}
                  <div class="alert alert-info text-sm">
                    <CircleAlert size={16} />
                    <span>{t("No webhook ID set. PayPal payments are picked up by regular polling instead, with a delay.")}</span>
                  </div>
                {/if}
              {:else if !paypalFromEnv}
                <p class="text-xs opacity-70">{t("Save the credentials to test the connection.")}</p>
              {/if}
            </div>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Payment Terms")}</span>
              </div>
              <textarea class="textarea textarea-bordered w-full" bind:value={settings.paymentTerms} disabled={!canUpdateSettings}></textarea>
              <p class="mt-2 text-xs opacity-70">
                {t("Placeholders")}: <code>{"{DUE_DATE}"}</code> {t("due date")}, <code>{"{DAYS}"}</code> {t("days until due")}. {t("Terms with a placeholder are left out when there is no due date.")}
              </p>
            </label>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Invoices are due after (days)")}</span>
              </div>
              <input type="number" min="0" step="1" class="input input-bordered w-full" bind:value={settings.paymentDueDays} disabled={!canUpdateSettings} />
              <p class="mt-2 text-xs opacity-70">
                {t("New invoices get a due date this many days after the issue date. Leave empty to set due dates by hand.")}
              </p>
            </label>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Default Notes")}</span>
              </div>
              <textarea class="textarea textarea-bordered w-full" bind:value={settings.defaultNotes} disabled={!canUpdateSettings}></textarea>
            </label>
          </div>
        {:else if section === "numbering"}
          <div class="space-y-4">
            <h2 class="text-xl font-semibold">{t("Numbering")}</h2>
            <label class="label flex cursor-pointer justify-start gap-4">
              <input type="checkbox" class="checkbox" bind:checked={settings.invoiceNumberingEnabled} disabled={!canUpdateSettings} />
              <span class="label-text">{t("Enable Automatic Invoice Numbering")}</span>
            </label>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Invoice Number Pattern")}</span>
              </div>
              <input type="text" class="input input-bordered w-full" bind:value={settings.invoiceNumberPattern} disabled={!canUpdateSettings} placeholder={"INV-{YYYY}-{SEQ}"} />
              <div class="mt-2 space-y-1 text-xs opacity-70">
                <p>{t("Available placeholders")}:</p>
                <p>
                  <code>{"{SEQ}"}</code> (sequential, recommended),
                  <code>{"{CSEQ}"}</code> (sequential per customer),
                  <code>{"{CNUM}"}</code> (customer's own number),
                  <code>{"{YYYY}"}</code>, <code>{"{YY}"}</code>,
                  <code>{"{MM}"}</code>, <code>{"{DD}"}</code>,
                  <code>{"{DATE}"}</code>, <code>{"{RAND4}"}</code>
                </p>
              </div>
            </label>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Start counter at")}</span>
              </div>
              <input type="number" min="1" step="1" class="input input-bordered w-full" bind:value={settings.invoiceNumberStart} disabled={!canUpdateSettings} placeholder="1" />
              <p class="mt-2 text-xs opacity-70">
                {t("The next number is never lower than this. Use it to begin a new number range or to continue from your previous software. Applies to {SEQ}.")}
              </p>
            </label>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Credit note numbers")}</span>
              </div>
              <select class="select select-bordered w-full" bind:value={settings.creditNoteNumbering} disabled={!canUpdateSettings}>
                <option value="shared">{t("Same sequence as invoices")}</option>
                <option value="separate">{t("Own number pattern")}</option>
              </select>
            </label>
            {#if settings.creditNoteNumbering === "separate"}
              <label class="form-control"
                ><div class="label">
                  <span class="label-text">{t("Credit Note Number Pattern")}</span>
                </div>
                <input type="text" class="input input-bordered w-full" bind:value={settings.creditNoteNumberPattern} disabled={!canUpdateSettings} placeholder={"CN-{YYYY}-{SEQ}"} />
                <p class="mt-2 text-xs opacity-70">
                  {t("Same placeholders as the invoice pattern. Use a different prefix than invoices so credit notes get their own counter.")}
                </p>
              </label>
            {/if}
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Quote Number Pattern")}</span>
              </div>
              <input type="text" class="input input-bordered w-full" bind:value={settings.quoteNumberPattern} disabled={!canUpdateSettings} placeholder={"QUO-{YYYY}-{SEQ}"} />
              <p class="mt-2 text-xs opacity-70">
                {t("Quotes always have their own counter, so they never use up invoice numbers. Use a different prefix than invoices.")}
              </p>
            </label>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("Quotes are valid for (days)")}</span>
              </div>
              <input type="number" min="0" step="1" class="input input-bordered w-full" bind:value={settings.quoteValidityDays} disabled={!canUpdateSettings} placeholder="30" />
            </label>
          </div>
        {:else if section === "xml"}
          <div class="space-y-4">
            <h2 class="text-xl font-semibold">{t("XML Export")}</h2>
            <label class="form-control"
              ><div class="label">
                <span class="label-text">{t("XML Profile ID")}</span>
              </div>
              <select class="select select-bordered w-full" bind:value={settings.xmlProfileId} disabled={!canUpdateSettings}>
                {#if xmlProfiles.length > 0}
                  {#each xmlProfiles as profile (profile.id)}
                    <option value={profile.id}>{profile.name} ({profile.id})</option>
                  {/each}
                {:else}
                  <option value="ubl21">UBL 2.1 (PEPPOL BIS Billing 3.0) (ubl21)</option>
                  <option value="facturx22">Factur-X / ZUGFeRD 2.2 (EN 16931) (facturx22)</option>
                  <option value="fatturapa">FatturaPA (Italian eInvoice) (fatturapa)</option>
                {/if}
              </select>
            </label>
            <label class="label flex cursor-pointer justify-start gap-4">
              <input type="checkbox" class="checkbox" bind:checked={settings.embedXmlInPdf} disabled={!canUpdateSettings} />
              <span class="label-text">{t("Embed XML in PDF")}</span>
            </label>
            <label class="label flex cursor-pointer justify-start gap-4">
              <input type="checkbox" class="checkbox" bind:checked={settings.embedXmlInHtml} disabled={!canUpdateSettings} />
              <span class="label-text">{t("Embed XML in HTML")}</span>
            </label>
          </div>
        {/if}

        <div class="border-base-200 mt-6 flex justify-end gap-3 border-t pt-4">
          <button type="submit" class="btn btn-primary" disabled={saving || !canUpdateSettings}>
            {#if saving}
              <span class="loading loading-spinner loading-sm"></span>
            {:else}
              <Save size={18} />
            {/if}
            {t("Save Settings")}
          </button>
        </div>
      </form>
    {/if}
  </section>
</div>
