import { describe, expect, test } from "bun:test";
import { isValidBic, isValidIban } from "./sepa";

describe("sepa", () => {
  test("accepts valid IBANs with or without spaces", () => {
    expect(isValidIban("DE89 3704 0044 0532 0130 00")).toBe(true);
    expect(isValidIban("at611904300234573201")).toBe(true);
  });

  test("rejects wrong check digits and free text", () => {
    expect(isValidIban("DE88370400440532013000")).toBe(false);
    expect(isValidIban("Account: 1234567890")).toBe(false);
    expect(isValidIban("")).toBe(false);
  });

  test("checks BIC format", () => {
    expect(isValidBic("COBADEFFXXX")).toBe(true);
    expect(isValidBic("cobadeff")).toBe(true);
    expect(isValidBic("COBADE")).toBe(false);
  });
});
