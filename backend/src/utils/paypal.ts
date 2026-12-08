// Minimal PayPal REST client for the Invoicing v2 API.
// Configured in Settings > Payments & Texts, or through environment variables,
// which take precedence when PAYPAL_CLIENT_ID and PAYPAL_SECRET are set:
//   PAYPAL_CLIENT_ID, PAYPAL_SECRET  REST app credentials (app needs "Invoicing")
//   PAYPAL_MODE                      "sandbox" (default) or "live"
//   PAYPAL_WEBHOOK_ID                webhook id, used to verify webhook calls
import { getSetting } from "../controllers/settings.ts";

export type PaypalMode = "sandbox" | "live";

export interface PaypalConfig {
  clientId: string;
  secret: string;
  mode: PaypalMode;
  webhookId?: string;
  source: "env" | "settings";
}

export interface PaypalInvoice {
  id: string;
  status: string;
  detail?: {
    invoice_number?: string;
    metadata?: { recipient_view_url?: string };
  };
  amount?: { currency_code?: string; value?: string };
}

export class PaypalError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly issue?: string,
  ) {
    super(message);
    this.name = "PaypalError";
  }
}

// Statuses in which the customer can still pay the PayPal invoice.
export const PAYPAL_OPEN_STATUSES = new Set([
  "SENT",
  "UNPAID",
  "SCHEDULED",
  "PAYMENT_PENDING",
  "PARTIALLY_PAID",
]);

function parseMode(value: unknown): PaypalMode {
  return String(value ?? "").trim().toLowerCase() === "live"
    ? "live"
    : "sandbox";
}

function settingValue(key: string): string {
  try {
    return String(getSetting(key) ?? "").trim();
  } catch {
    return ""; // no database (e.g. during startup checks)
  }
}

// True when the credentials come from the environment; the settings page
// then shows them as managed by the server.
export function paypalEnvConfigured(): boolean {
  return Boolean(
    (Deno.env.get("PAYPAL_CLIENT_ID") || "").trim() &&
      (Deno.env.get("PAYPAL_SECRET") || "").trim(),
  );
}

export function getPaypalConfig(): PaypalConfig | undefined {
  if (paypalEnvConfigured()) {
    return {
      clientId: Deno.env.get("PAYPAL_CLIENT_ID")!.trim(),
      secret: Deno.env.get("PAYPAL_SECRET")!.trim(),
      mode: parseMode(Deno.env.get("PAYPAL_MODE")),
      webhookId: (Deno.env.get("PAYPAL_WEBHOOK_ID") || "").trim() || undefined,
      source: "env",
    };
  }
  const clientId = settingValue("paypalClientId");
  const secret = settingValue("paypalSecret");
  if (!clientId || !secret) return undefined;
  return {
    clientId,
    secret,
    mode: parseMode(settingValue("paypalMode")),
    webhookId: settingValue("paypalWebhookId") || undefined,
    source: "settings",
  };
}

export function paypalBaseUrl(mode: PaypalMode): string {
  return mode === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";
}

type FetchFn = typeof fetch;

export class PaypalClient {
  #token?: { value: string; expiresAt: number };

  constructor(
    readonly config: PaypalConfig,
    private readonly fetchFn: FetchFn = (input, init) => fetch(input, init),
  ) {}

  async #accessToken(): Promise<string> {
    if (this.#token && Date.now() < this.#token.expiresAt) {
      return this.#token.value;
    }
    const res = await this.fetchFn(
      `${paypalBaseUrl(this.config.mode)}/v1/oauth2/token`,
      {
        method: "POST",
        headers: {
          Authorization: `Basic ${
            btoa(`${this.config.clientId}:${this.config.secret}`)
          }`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: "grant_type=client_credentials",
      },
    );
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token) {
      throw new PaypalError(
        `PayPal authentication failed (${res.status}): ${
          body.error_description || body.error || "unknown error"
        }`,
        res.status,
        body.error,
      );
    }
    // Renew a minute early so a token never expires mid-request.
    const ttl = Math.max(60, Number(body.expires_in) || 300) - 60;
    this.#token = { value: body.access_token, expiresAt: Date.now() + ttl * 1000 };
    return body.access_token;
  }

  async request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const send = async () =>
      this.fetchFn(`${paypalBaseUrl(this.config.mode)}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${await this.#accessToken()}`,
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    let res = await send();
    if (res.status === 401) {
      // Token revoked or expired early (e.g. after app permissions changed):
      // fetch a new one and try once more.
      await res.body?.cancel();
      this.#token = undefined;
      res = await send();
    }
    const text = await res.text();
    const data = text ? JSON.parse(text) : {};
    if (!res.ok) {
      const issue = data?.details?.[0]?.issue || data?.name;
      const description = data?.details?.[0]?.description || data?.message ||
        text;
      throw new PaypalError(
        `PayPal ${method} ${path} failed (${res.status}): ${issue ?? ""} ${
          description ?? ""
        }`.trim(),
        res.status,
        issue,
      );
    }
    return data as T;
  }

  createInvoice(payload: unknown): Promise<PaypalInvoice> {
    return this.request<PaypalInvoice>("POST", "/v2/invoicing/invoices", payload);
  }

  getInvoice(id: string): Promise<PaypalInvoice> {
    return this.request<PaypalInvoice>(
      "GET",
      `/v2/invoicing/invoices/${encodeURIComponent(id)}`,
    );
  }

  // Moves a draft to UNPAID without PayPal emailing anyone; Invio delivers
  // the payment link itself.
  async sendInvoice(id: string): Promise<void> {
    await this.request(
      "POST",
      `/v2/invoicing/invoices/${encodeURIComponent(id)}/send`,
      { send_to_invoicer: false, send_to_recipient: false },
    );
  }

  async cancelInvoice(id: string): Promise<void> {
    await this.request(
      "POST",
      `/v2/invoicing/invoices/${encodeURIComponent(id)}/cancel`,
      { send_to_invoicer: false, send_to_recipient: false },
    );
  }

  async deleteDraft(id: string): Promise<void> {
    await this.request(
      "DELETE",
      `/v2/invoicing/invoices/${encodeURIComponent(id)}`,
    );
  }

  // Marks the PayPal invoice as paid outside PayPal (GiroCode, bank, cash).
  async recordExternalPayment(
    id: string,
    payment: { method: string; date: string; amount: string; currency: string; note?: string },
  ): Promise<void> {
    await this.request(
      "POST",
      `/v2/invoicing/invoices/${encodeURIComponent(id)}/payments`,
      {
        method: payment.method,
        payment_date: payment.date,
        amount: { currency_code: payment.currency, value: payment.amount },
        ...(payment.note ? { note: payment.note } : {}),
      },
    );
  }

  // Asks PayPal whether a webhook call really came from PayPal.
  async verifyWebhook(
    headers: Headers,
    event: unknown,
  ): Promise<boolean> {
    if (!this.config.webhookId) return false;
    const h = (name: string) => headers.get(name) || "";
    const result = await this.request<{ verification_status?: string }>(
      "POST",
      "/v1/notifications/verify-webhook-signature",
      {
        auth_algo: h("paypal-auth-algo"),
        cert_url: h("paypal-cert-url"),
        transmission_id: h("paypal-transmission-id"),
        transmission_sig: h("paypal-transmission-sig"),
        transmission_time: h("paypal-transmission-time"),
        webhook_id: this.config.webhookId,
        webhook_event: event,
      },
    );
    return result.verification_status === "SUCCESS";
  }
}

export interface PaypalConnectionCheck {
  ok: boolean;
  mode?: PaypalMode;
  invoicing?: boolean;
  error?: string;
}

// Requests a token and reports whether the app may use the Invoicing API.
export async function checkPaypalConnection(
  config: PaypalConfig,
  fetchFn: FetchFn = (input, init) => fetch(input, init),
): Promise<PaypalConnectionCheck> {
  try {
    const res = await fetchFn(`${paypalBaseUrl(config.mode)}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${config.clientId}:${config.secret}`)}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token) {
      return {
        ok: false,
        mode: config.mode,
        error: body.error_description || body.error || `HTTP ${res.status}`,
      };
    }
    const scopes = String(body.scope || "").split(/\s+/);
    return {
      ok: true,
      mode: config.mode,
      invoicing: scopes.some((s) => s.includes("/services/invoicing")),
    };
  } catch (e) {
    return {
      ok: false,
      mode: config.mode,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

let sharedClient: PaypalClient | undefined;

// Client for the configured credentials, or undefined when PayPal is not set up.
export function getPaypalClient(): PaypalClient | undefined {
  const config = getPaypalConfig();
  if (!config) return undefined;
  const c = sharedClient?.config;
  if (
    !sharedClient || c?.clientId !== config.clientId ||
    c?.secret !== config.secret || c?.mode !== config.mode ||
    c?.webhookId !== config.webhookId
  ) {
    sharedClient = new PaypalClient(config);
  }
  return sharedClient;
}
