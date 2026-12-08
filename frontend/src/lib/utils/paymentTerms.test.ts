import { describe, expect, test } from "bun:test";
import { renderPaymentTerms } from "./paymentTerms";

describe("renderPaymentTerms", () => {
  const issue = "2026-11-30T00:00:00.000Z";
  const due = "2026-12-10T00:00:00.000Z";

  test("fills in the due date and the days", () => {
    expect(renderPaymentTerms("Bitte bis zum {DUE_DATE} überweisen.", issue, due, "DD.MM.YYYY")).toBe("Bitte bis zum 10.12.2026 überweisen.");
    expect(renderPaymentTerms("Net {DAYS} days, due {due_date}", issue, due)).toBe("Net 10 days, due 2026-12-10");
  });

  test("keeps plain texts and drops placeholders without a due date", () => {
    expect(renderPaymentTerms("Due in 30 days", issue, undefined)).toBe("Due in 30 days");
    expect(renderPaymentTerms("Pay by {DUE_DATE}", issue, null)).toBeUndefined();
    expect(renderPaymentTerms("", issue, due)).toBeUndefined();
    expect(renderPaymentTerms("{SEQ}", issue, null)).toBe("{SEQ}");
  });
});
