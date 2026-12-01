import { closeDatabase, initDatabase } from "../database/init.ts";
import {
  redactSecretSettings,
  setSetting,
  updateSettings,
} from "../controllers/settings.ts";
import { checkPaypalConnection, getPaypalConfig } from "./paypal.ts";

function assertEquals(actual: unknown, expected: unknown, label = ""): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label} expected ${e}, got ${a}`);
}

const dir = Deno.makeTempDirSync({ prefix: "invio-test-" });
Deno.env.set("DATABASE_PATH", `${dir}/invio.db`);
for (const k of ["PAYPAL_CLIENT_ID", "PAYPAL_SECRET", "PAYPAL_MODE", "PAYPAL_WEBHOOK_ID"]) {
  Deno.env.delete(k);
}
await initDatabase();
globalThis.addEventListener("unload", () => {
  closeDatabase();
  Deno.removeSync(dir, { recursive: true });
});

Deno.test("PayPal config comes from the settings, .env takes precedence", () => {
  assertEquals(getPaypalConfig(), undefined, "unconfigured");

  setSetting("paypalClientId", "ui-client");
  setSetting("paypalSecret", "ui-secret");
  setSetting("paypalMode", "live");
  setSetting("paypalWebhookId", "WH-UI");
  assertEquals(getPaypalConfig(), {
    clientId: "ui-client",
    secret: "ui-secret",
    mode: "live",
    webhookId: "WH-UI",
    source: "settings",
  });

  Deno.env.set("PAYPAL_CLIENT_ID", "env-client");
  Deno.env.set("PAYPAL_SECRET", "env-secret");
  try {
    const config = getPaypalConfig()!;
    assertEquals(config.source, "env");
    assertEquals(config.clientId, "env-client");
    assertEquals(config.mode, "sandbox", "env mode defaults to sandbox");
  } finally {
    Deno.env.delete("PAYPAL_CLIENT_ID");
    Deno.env.delete("PAYPAL_SECRET");
  }
});

Deno.test("an empty secret clears it", () => {
  setSetting("paypalClientId", "ui-client");
  setSetting("paypalSecret", "ui-secret");
  updateSettings({ paypalSecret: "" });
  assertEquals(getPaypalConfig(), undefined);
});

Deno.test("the secret is never sent back", () => {
  assertEquals(
    redactSecretSettings({ paypalClientId: "id", paypalSecret: "s3cret" }),
    { paypalClientId: "id", paypalSecretSet: "true" },
  );
  assertEquals(
    redactSecretSettings([
      { key: "paypalClientId", value: "id" },
      { key: "paypalSecret", value: "s3cret" },
    ]),
    [{ key: "paypalClientId", value: "id" }],
  );
});

Deno.test("connection check reports the Invoicing permission", async () => {
  const config = {
    clientId: "id",
    secret: "secret",
    mode: "sandbox" as const,
    source: "settings" as const,
  };
  const reply = (status: number, body: unknown) => () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }));

  assertEquals(
    await checkPaypalConnection(config, reply(200, {
      access_token: "t",
      scope: "https://uri.paypal.com/services/invoicing openid",
    })),
    { ok: true, mode: "sandbox", invoicing: true },
  );
  assertEquals(
    await checkPaypalConnection(config, reply(200, {
      access_token: "t",
      scope: "https://uri.paypal.com/services/payments/refund",
    })),
    { ok: true, mode: "sandbox", invoicing: false },
  );
  assertEquals(
    await checkPaypalConnection(config, reply(401, {
      error: "invalid_client",
      error_description: "Client Authentication failed",
    })),
    { ok: false, mode: "sandbox", error: "Client Authentication failed" },
  );
});

Deno.test("a rejected token is replaced and the call retried once", async () => {
  const { PaypalClient } = await import("./paypal.ts");
  let tokens = 0;
  const seen: string[] = [];
  const client = new PaypalClient(
    { clientId: "id", secret: "s", mode: "sandbox", source: "settings" },
    (input, init) => {
      const url = String(input);
      if (url.endsWith("/v1/oauth2/token")) {
        tokens++;
        return Promise.resolve(
          Response.json({ access_token: `tok${tokens}`, expires_in: 3600 }),
        );
      }
      const auth = new Headers(init?.headers).get("Authorization") ?? "";
      seen.push(auth);
      return Promise.resolve(
        auth === "Bearer tok1"
          ? Response.json({ name: "AUTHENTICATION_FAILURE" }, { status: 401 })
          : Response.json({ id: "INV2-1", status: "UNPAID" }),
      );
    },
  );
  const inv = await client.getInvoice("INV2-1");
  assertEquals(inv.status, "UNPAID");
  assertEquals(seen, ["Bearer tok1", "Bearer tok2"]);
  assertEquals(tokens, 2);
});
