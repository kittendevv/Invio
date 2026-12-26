import { buildNanoUri, isValidNanoAddress, xnoToRaw } from "./nano.ts";

function assertEquals(actual: unknown, expected: unknown): void {
  if (actual !== expected) {
    throw new Error(`expected ${String(expected)}, got ${String(actual)}`);
  }
}

// Address of the all-zero seed, index 0, from the Nano documentation.
const ADDRESS =
  "nano_3i1aq1cchnmbn9x5rsbap8b15akfh7wj7pwskuzi7ahz8oq6cobd99d4r3b7";

Deno.test("accepts nano_ and legacy xrb_ addresses", () => {
  assertEquals(isValidNanoAddress(ADDRESS), true);
  assertEquals(isValidNanoAddress(ADDRESS.replace("nano_", "xrb_")), true);
  assertEquals(isValidNanoAddress(` ${ADDRESS.toUpperCase()} `), true);
});

Deno.test("refuses addresses of the wrong shape", () => {
  assertEquals(isValidNanoAddress(""), false);
  assertEquals(isValidNanoAddress(undefined), false);
  assertEquals(isValidNanoAddress(ADDRESS.slice(0, -1)), false);
  assertEquals(isValidNanoAddress(ADDRESS + "1"), false);
  // 0, 2, l and v are not in Nano's base32 alphabet
  assertEquals(isValidNanoAddress(ADDRESS.slice(0, -1) + "0"), false);
  assertEquals(isValidNanoAddress(ADDRESS.slice(0, -1) + "l"), false);
  // the first character after the prefix is 1 or 3
  assertEquals(isValidNanoAddress("nano_5" + ADDRESS.slice(6)), false);
  assertEquals(isValidNanoAddress("ban_" + ADDRESS.slice(5)), false);
});

Deno.test("converts XNO to raw exactly", () => {
  assertEquals(xnoToRaw(1), "1" + "0".repeat(30));
  assertEquals(xnoToRaw(12.5), "125" + "0".repeat(29));
  assertEquals(xnoToRaw(0.01), "1" + "0".repeat(28));
  assertEquals(xnoToRaw(0.1 + 0.2), "3" + "0".repeat(29));
  assertEquals(xnoToRaw(1234.56), "123456" + "0".repeat(28));
  assertEquals(xnoToRaw(0), undefined);
  assertEquals(xnoToRaw(-5), undefined);
  assertEquals(xnoToRaw(Number.NaN), undefined);
});

Deno.test("builds the nano: payment URI", () => {
  assertEquals(
    buildNanoUri(ADDRESS, 2),
    `nano:${ADDRESS}?amount=2${"0".repeat(30)}`,
  );
  assertEquals(
    buildNanoUri(ADDRESS.toUpperCase(), 2)?.startsWith(`nano:${ADDRESS}?`),
    true,
  );
  assertEquals(buildNanoUri("nano_123", 2), undefined);
  assertEquals(buildNanoUri(ADDRESS, 0), undefined);
});
