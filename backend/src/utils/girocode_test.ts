import {
  buildEpcPayload,
  girocodeDataUrl,
  isValidBic,
  isValidIban,
} from "./girocode.ts";

function assertEquals(actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`Expected ${e}, got ${a}`);
}

function assert(condition: unknown, message = "Assertion failed"): void {
  if (!condition) throw new Error(message);
}

Deno.test("isValidIban checks structure and mod-97 checksum", () => {
  assert(isValidIban("DE89 3704 0044 0532 0130 00"));
  assert(isValidIban("de89370400440532013000"));
  assert(!isValidIban("DE88370400440532013000")); // wrong check digits
  assert(!isValidIban("Account: 1234567890"));
  assert(!isValidIban(""));
});

Deno.test("isValidBic accepts 8 and 11 character codes", () => {
  assert(isValidBic("COBADEFFXXX"));
  assert(isValidBic("cobadeff"));
  assert(!isValidBic("COBADE"));
});

Deno.test("buildEpcPayload produces an EPC 002 payload", () => {
  const payload = buildEpcPayload({
    name: "Muster GmbH",
    iban: "DE89 3704 0044 0532 0130 00",
    bic: "COBADEFFXXX",
    amount: 1234.5,
    reference: "INV-2026-042",
  });
  assertEquals(
    payload,
    [
      "BCD",
      "002",
      "1",
      "SCT",
      "COBADEFFXXX",
      "Muster GmbH",
      "DE89370400440532013000",
      "EUR1234.50",
      "",
      "",
      "INV-2026-042",
    ].join("\n"),
  );
});

Deno.test("buildEpcPayload omits an invalid BIC", () => {
  const payload = buildEpcPayload({
    name: "Muster GmbH",
    iban: "DE89370400440532013000",
    bic: "nope",
    amount: 10,
  });
  assertEquals(payload?.split("\n")[4], "");
});

Deno.test("buildEpcPayload rejects unusable data", () => {
  const base = { name: "Muster GmbH", iban: "DE89370400440532013000" };
  assertEquals(buildEpcPayload({ ...base, amount: 0 }), undefined);
  assertEquals(buildEpcPayload({ ...base, amount: 1e10 }), undefined);
  assertEquals(buildEpcPayload({ ...base, name: " ", amount: 5 }), undefined);
  assertEquals(
    buildEpcPayload({ ...base, iban: "DE00123", amount: 5 }),
    undefined,
  );
});

Deno.test("girocodeDataUrl returns an SVG data URL", () => {
  const url = girocodeDataUrl({
    name: "Muster GmbH",
    iban: "DE89370400440532013000",
    amount: 99.99,
    reference: "INV-1",
  });
  assert(url?.startsWith("data:image/svg+xml;base64,"));
  const svg = atob(url!.split(",")[1]);
  assert(svg.startsWith("<svg"));
});
