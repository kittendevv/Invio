import { describe, expect, test } from "bun:test";
import { formatDate, parseDateInput } from "./date";

describe("formatDate", () => {
  const utcMidnight = "2026-10-09T00:00:00.000Z";

  test("YYYY-MM-DD", () => {
    expect(formatDate(utcMidnight, "YYYY-MM-DD")).toBe("2026-10-09");
  });

  test("DD.MM.YYYY", () => {
    expect(formatDate(utcMidnight, "DD.MM.YYYY")).toBe("09.10.2026");
  });

  test("defaults to YYYY-MM-DD", () => {
    expect(formatDate(new Date(utcMidnight))).toBe("2026-10-09");
  });

  test("empty and invalid input", () => {
    expect(formatDate(undefined)).toBe("");
    expect(formatDate(null)).toBe("");
    expect(formatDate("not a date")).toBe("");
  });
});

describe("parseDateInput", () => {
  test("DD.MM.YYYY", () => {
    expect(parseDateInput("14.12.2026", "DD.MM.YYYY")).toBe("2026-12-14");
    expect(parseDateInput(" 1.2.2026 ", "DD.MM.YYYY")).toBe("2026-02-01");
    expect(parseDateInput("1.2.26", "DD.MM.YYYY")).toBe("2026-02-01");
    expect(parseDateInput("14/12/2026", "DD.MM.YYYY")).toBe("2026-12-14");
    // ISO is unambiguous and accepted too
    expect(parseDateInput("2026-12-14", "DD.MM.YYYY")).toBe("2026-12-14");
  });

  test("YYYY-MM-DD", () => {
    expect(parseDateInput("2026-12-14", "YYYY-MM-DD")).toBe("2026-12-14");
    expect(parseDateInput("2026-2-1")).toBe("2026-02-01");
    // day-first text is not guessed in ISO mode
    expect(parseDateInput("14.12.2026", "YYYY-MM-DD")).toBeNull();
  });

  test("empty and invalid", () => {
    expect(parseDateInput("", "DD.MM.YYYY")).toBe("");
    expect(parseDateInput("   ")).toBe("");
    expect(parseDateInput("31.02.2026", "DD.MM.YYYY")).toBeNull();
    expect(parseDateInput("12/14/2026", "DD.MM.YYYY")).toBeNull();
    expect(parseDateInput("14.12.", "DD.MM.YYYY")).toBeNull();
    expect(parseDateInput("abc")).toBeNull();
  });

  test("round-trips with formatDate", () => {
    const iso = parseDateInput("29.02.2028", "DD.MM.YYYY")!;
    expect(formatDate(`${iso}T00:00:00.000Z`, "DD.MM.YYYY")).toBe("29.02.2028");
  });
});
