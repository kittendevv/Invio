import { evaluateCondition, renderTemplate } from "./templates.ts";

function assertEquals(actual: unknown, expected: unknown, label = ""): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, received ${a}`);
}

Deno.test("conditions compare, combine and test values", () => {
  const ctx = {
    status: "paid",
    total: 120,
    notes: "",
    items: [],
    customer: { name: "ACME", country: "DE" },
  };
  const cases: [string, boolean][] = [
    ['status == "paid"', true],
    ["status == 'sent'", false],
    ['status != "paid"', false],
    ["total > 100", true],
    ["total <= 100", false],
    ["total == 120", true],
    ['total == "120"', true],
    ['customer.country == "DE"', true],
    ["customer.name", true],
    ["notes", false],
    ["items", false],
    ["missing", false],
    ["missing == null", true],
    ['status == "paid" and total > 200', false],
    ['status == "sent" or status == "paid"', true],
    ['not status == "paid"', false],
    ["not notes", true],
    ['(status == "sent" or status == "paid") and not notes', true],
    ['status == "sent" or status == "paid" and total > 200', false],
    ["status ==", false],
    ['status = "paid"', false],
  ];
  for (const [condition, expected] of cases) {
    assertEquals(evaluateCondition(condition, ctx), expected, condition);
  }
});

Deno.test("if blocks pick the first matching branch", () => {
  const tpl = '{{#if status == "paid"}}Paid{{else if status == "overdue"}}' +
    "Overdue{{else}}Open{{/if}}";
  assertEquals(renderTemplate(tpl, { status: "paid" }), "Paid", "paid");
  assertEquals(renderTemplate(tpl, { status: "overdue" }), "Overdue", "late");
  assertEquals(renderTemplate(tpl, { status: "sent" }), "Open", "sent");
  assertEquals(
    renderTemplate('A{{#if status == "paid"}}B{{/if}}C', { status: "sent" }),
    "AC",
    "no else",
  );
});

Deno.test("if blocks nest and work inside sections", () => {
  const nested = "{{#if a}}[{{#if b}}ab{{else}}a{{/if}}]{{else}}none{{/if}}";
  assertEquals(renderTemplate(nested, { a: 1, b: 1 }), "[ab]", "a b");
  assertEquals(renderTemplate(nested, { a: 1 }), "[a]", "a");
  assertEquals(renderTemplate(nested, {}), "none", "none");

  const loop = "{{#items}}{{#if quantity > 1}}{{quantity}}x {{/if}}" +
    "{{description}};{{/items}}";
  assertEquals(
    renderTemplate(loop, {
      items: [
        { description: "One", quantity: 1 },
        { description: "Two", quantity: 2 },
      ],
    }),
    "One;2x Two;",
    "loop",
  );

  assertEquals(
    renderTemplate(
      "{{#if show}}{{#items}}<{{name}}>{{/items}}{{/if}}",
      { show: true, items: [{ name: "x" }, { name: "y" }] },
    ),
    "<x><y>",
    "section inside if",
  );
});

Deno.test("existing syntax still renders", () => {
  assertEquals(
    renderTemplate(
      "{{#isPaid}}yes{{/isPaid}}{{name || 'n/a'}} {{{html}}} {{text}}",
      { isPaid: true, html: "<b>", text: "<b>" },
    ),
    "yesn/a <b> &lt;b&gt;",
    "legacy",
  );
});
