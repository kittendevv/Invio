import { closeDatabase, initDatabase } from "../database/init.ts";
import { createCustomer } from "../controllers/customers.ts";
import { createInvoice, getInvoiceById } from "../controllers/invoices.ts";
import type { BusinessSettings, InvoiceWithDetails } from "../types/index.ts";
import { generateFacturX22XML } from "./facturx.ts";
import { generateFatturaXML } from "./fatturapa.ts";
import { generateUBLInvoiceXML } from "./ubl.ts";
import { isValidIban, parseBankAccount, taxRegistration } from "./xmlIdentifiers.ts";

function assertEquals(actual: unknown, expected: unknown, label = ""): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, received ${a}`);
}

Deno.test("taxRegistration adds the country prefix only when it is missing", () => {
  assertEquals(taxRegistration("DE264096844", "DE"), { scheme: "VA", id: "DE264096844" });
  assertEquals(taxRegistration("264096844", "DE"), { scheme: "VA", id: "DE264096844" });
  assertEquals(taxRegistration("DE 264 096 844", "DE"), { scheme: "VA", id: "DE264096844" });
  assertEquals(taxRegistration("de264096844", undefined), { scheme: "VA", id: "DE264096844" });
  assertEquals(taxRegistration("NL123456789B01", "DE"), { scheme: "VA", id: "NL123456789B01" });
  assertEquals(taxRegistration("ATU12345678", "AT"), { scheme: "VA", id: "ATU12345678" });
  assertEquals(taxRegistration("12345678901", "IT"), { scheme: "VA", id: "IT12345678901" });
  assertEquals(taxRegistration("123456789", "GR"), { scheme: "VA", id: "EL123456789" });
  assertEquals(taxRegistration("", "DE"), undefined);
  assertEquals(taxRegistration(undefined, "DE"), undefined);
});

Deno.test("taxRegistration treats German tax numbers as FC", () => {
  assertEquals(taxRegistration("20123/02819", "DE"), { scheme: "FC", id: "20123/02819" });
  assertEquals(taxRegistration("20444 / 31048", "DE"), { scheme: "FC", id: "20444 / 31048" });
  assertEquals(taxRegistration("2893081508152", "DE"), { scheme: "FC", id: "2893081508152" });
});

Deno.test("isValidIban checks the mod 97 checksum", () => {
  assertEquals(isValidIban("DE89370400440532013000"), true);
  assertEquals(isValidIban("DE89370400440532013001"), false);
  assertEquals(isValidIban("GB82WEST12345698765432"), true);
  assertEquals(isValidIban("DE89 3704"), false);
});

Deno.test("parseBankAccount finds IBAN and BIC in free text", () => {
  const cases: [string, { iban?: string; bic?: string }][] = [
    ["DE89370400440532013000", { iban: "DE89370400440532013000" }],
    ["DE89 3704 0044 0532 0130 00", { iban: "DE89370400440532013000" }],
    [
      "Commerzbank\nIBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX",
      { iban: "DE89370400440532013000", bic: "COBADEFFXXX" },
    ],
    [
      "IBAN DE89 3704 0044 0532 0130 00 | BIC COBADEFF",
      { iban: "DE89370400440532013000", bic: "COBADEFF" },
    ],
    // no separator between the IBAN and the next word
    [
      "IBAN DE89 3704 0044 0532 0130 00 BIC COBADEFF",
      { iban: "DE89370400440532013000", bic: "COBADEFF" },
    ],
    [
      "UST-IDNr: DE264096844, IBAN: GB82 WEST 1234 5698 7654 32, SWIFT-BIC: NWBKGB2L",
      { iban: "GB82WEST12345698765432", bic: "NWBKGB2L" },
    ],
    ["Account: 1234567890, Routing: 987654321", {}],
    ["DE89 3704 0044 0532 0130 01", {}], // bad checksum
    ["", {}],
  ];
  for (const [text, expected] of cases) {
    assertEquals(parseBankAccount(text), expected, text);
  }
});

const dir = Deno.makeTempDirSync({ prefix: "invio-test-" });
Deno.env.set("DATABASE_PATH", `${dir}/invio.db`);
await initDatabase();
globalThis.addEventListener("unload", () => {
  closeDatabase();
  Deno.removeSync(dir, { recursive: true });
});

function stored(id: string): InvoiceWithDetails {
  const invoice = getInvoiceById(id);
  if (!invoice) throw new Error("getInvoiceById returned null");
  return invoice;
}

function invoiceFor(customerTaxId?: string): InvoiceWithDetails {
  const customer = createCustomer({
    name: "Customer",
    countryCode: "DE",
    taxId: customerTaxId,
  });
  return stored(createInvoice({
    customerId: customer.id,
    items: [{ description: "A", quantity: 1, unitPrice: 100, taxes: [{ percent: 19 }] }],
  }).id);
}

const business: BusinessSettings = {
  companyName: "Test Company",
  companyCountryCode: "DE",
  currency: "EUR",
  companyTaxId: "DE264096844",
  bankAccount: "Commerzbank\nIBAN: DE89 3704 0044 0532 0130 00\nBIC: COBADEFFXXX",
};

function match(xml: string, re: RegExp): string[] {
  return [...xml.matchAll(re)].map((m) => m[1]);
}

Deno.test("Factur-X writes the VAT ID once prefixed and the bare IBAN and BIC", () => {
  const xml = generateFacturX22XML(invoiceFor("DE123456789"), business);
  assertEquals(match(xml, /<ram:ID schemeID="VA">([^<]*)</g), ["DE264096844", "DE123456789"]);
  assertEquals(match(xml, /<ram:TypeCode>(58)<\/ram:TypeCode>/g), ["58"]);
  assertEquals(match(xml, /<ram:IBANID>([^<]*)</g), ["DE89370400440532013000"]);
  assertEquals(match(xml, /<ram:BICID>([^<]*)</g), ["COBADEFFXXX"]);
});

Deno.test("Factur-X writes a tax number as FC and skips it for the buyer", () => {
  const xml = generateFacturX22XML(invoiceFor("20123/02819"), {
    ...business,
    companyTaxId: "20444/31048",
  });
  assertEquals(match(xml, /<ram:ID schemeID="FC">([^<]*)</g), ["20444/31048"]);
  assertEquals(match(xml, /<ram:ID schemeID="VA">([^<]*)</g), []);
});

Deno.test("Factur-X falls back to a proprietary account ID without an IBAN", () => {
  const xml = generateFacturX22XML(invoiceFor(), {
    ...business,
    bankAccount: "Account: 1234567890\nRouting: 987654321",
  });
  assertEquals(match(xml, /<ram:IBANID>([^<]*)</g), []);
  assertEquals(match(xml, /<ram:ProprietaryID>([^<]*)</g), [
    "Account: 1234567890, Routing: 987654321",
  ]);
  assertEquals(
    match(xml, /<ram:SpecifiedTradeSettlementPaymentMeans>\s*<ram:TypeCode>(\d+)</g),
    ["30"],
  );
});

Deno.test("UBL writes prefixed VAT IDs, FC tax numbers and the bare IBAN", () => {
  const ubl = generateUBLInvoiceXML(invoiceFor("123456789"), business);
  assertEquals(
    match(ubl, /<cac:PartyTaxScheme><cbc:CompanyID>([^<]*)</g),
    ["DE264096844", "DE123456789"],
  );
  assertEquals(match(ubl, /<cbc:PaymentMeansCode>([^<]*)</g), ["58"]);
  assertEquals(
    match(ubl, /<cac:PayeeFinancialAccount><cbc:ID>([^<]*)</g),
    ["DE89370400440532013000"],
  );
  assertEquals(
    match(ubl, /<cac:FinancialInstitutionBranch><cbc:ID>([^<]*)</g),
    ["COBADEFFXXX"],
  );

  const fc = generateUBLInvoiceXML(invoiceFor("20123/02819"), {
    ...business,
    companyTaxId: "20444/31048",
  });
  assertEquals(
    match(fc, /<cac:PartyTaxScheme><cbc:CompanyID>([^<]*)<\/cbc:CompanyID><cac:TaxScheme><cbc:ID>([^<]*)</g),
    ["20444/31048"],
  );
  assertEquals(match(fc, /<cac:TaxScheme><cbc:ID>(FC)</g), ["FC"]);
});

Deno.test("FatturaPA finds the IBAN in a bank account text", () => {
  const xml = generateFatturaXML(invoiceFor(), business);
  assertEquals(match(xml, /<IBAN>([^<]*)</g), ["DE89370400440532013000"]);
});
