import assert from "node:assert/strict";
import { test } from "node:test";

import { MANDATES, detectProfile } from "../src/detect.js";
import * as fx from "./fixtures.js";

const cases: [string, string, string | null, string][] = [
  ["UBL XRechnung", fx.UBL_XRECHNUNG, "xrechnung", "high"],
  ["UBL Peppol (prefixed root)", fx.UBL_PEPPOL, "en16931-ubl", "high"],
  ["UBL CreditNote without BT-24", fx.UBL_CREDIT_NOTE_NO_BT24, "en16931-ubl", "low"],
  ["CII Factur-X BASIC", fx.CII_FACTURX_BASIC, "facturx", "high"],
  ["CII Factur-X MINIMUM", fx.CII_FACTURX_MINIMUM, "facturx", "high"],
  ["CII ZUGFeRD 2.0", fx.CII_ZUGFERD_20, "zugferd", "high"],
  ["CII XRechnung", fx.CII_XRECHNUNG, "xrechnung", "high"],
  ["CII EN 16931, Italian seller", fx.CII_EN16931_IT, "en16931-cii", "high"],
  ["CII EN 16931, French seller", fx.CII_EN16931_FR, "facturx", "medium"],
  ["CII EN 16931, German seller", fx.CII_EN16931_DE, "zugferd", "medium"],
  ["ZUGFeRD 1.0", fx.ZUGFERD_1, "zugferd", "low"],
  ["KSeF FA(2) with BOM", fx.KSEF_FA2, "ksef", "high"],
  ["KSeF FA(3)", fx.KSEF_FA3, "ksef", "high"],
  ["Facturae 3.2.2", fx.FACTURAE_322, "facturae", "high"],
  ["Veri*factu RegistroAlta", fx.VERIFACTU_ALTA, "verifactu", "high"],
  ["Veri*factu without namespace", fx.VERIFACTU_PLAIN, "verifactu", "medium"],
  ["UBL Order (unsupported)", fx.UNKNOWN_ROOT, null, "none"],
  ["UBL namespace typo", fx.WRONG_UBL_NS, null, "none"],
  ["malformed", fx.MALFORMED, null, "none"],
];

for (const [name, xml, profile, confidence] of cases) {
  test(`detects ${name}`, () => {
    const result = detectProfile(xml);
    assert.equal(result.profile_key, profile);
    assert.equal(result.confidence, confidence);
    if (profile) assert.deepEqual(result.mandate, MANDATES[profile as keyof typeof MANDATES]);
    else assert.equal(result.mandate, null);
  });
}

test("reports syntax, root element and specification ID signals", () => {
  const ubl = detectProfile(fx.UBL_XRECHNUNG);
  assert.equal(ubl.syntax, "UBL 2.1");
  assert.equal(ubl.document_type, "Invoice");
  assert.deepEqual(ubl.root_element, {
    name: "Invoice",
    local_name: "Invoice",
    namespace: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
  });
  assert.equal(ubl.specification_id, "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0");
  assert.ok(ubl.signals.some((s) => s.startsWith("CustomizationID (BT-24)")));
  assert.equal(ubl.mandate?.country, "DE");

  const cii = detectProfile(fx.CII_FACTURX_BASIC);
  assert.equal(cii.syntax, "UN/CEFACT CII D16B");
  assert.ok(cii.signals.includes("Factur-X / ZUGFeRD profile level: BASIC"));
  assert.equal(cii.mandate?.country, "FR");

  const minimum = detectProfile(fx.CII_FACTURX_MINIMUM);
  assert.ok(minimum.notes.some((n) => n.includes("does not satisfy")));

  assert.equal(detectProfile(fx.KSEF_FA2).syntax, "KSeF FA(2)");
  assert.equal(detectProfile(fx.KSEF_FA3).syntax, "KSeF FA(3)");
  assert.deepEqual(detectProfile(fx.KSEF_FA3).notes, []);
  assert.equal(detectProfile(fx.KSEF_FA2).mandate?.country, "PL");
  assert.equal(detectProfile(fx.FACTURAE_322).syntax, "Facturae 3.2.2");
  assert.equal(detectProfile(fx.VERIFACTU_ALTA).specification_id, "1.0");
  assert.equal(detectProfile(fx.ZUGFERD_1).supported_by_validator, false);
  assert.equal(detectProfile(fx.UNKNOWN_ROOT).supported_by_validator, false);
  assert.ok(detectProfile(fx.WRONG_UBL_NS).notes[0]?.includes("XML-FMT-01"));
  assert.ok(detectProfile(fx.MALFORMED).notes[0]?.includes("XML-WF-01"));
});

test("a '>' inside an attribute value does not cut the root tag short", () => {
  const xml = `<Invoice data-x="a>b" xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><CustomizationID>urn:cen.eu:en16931:2017</CustomizationID></Invoice>`;
  assert.equal(detectProfile(xml).profile_key, "en16931-ubl");
});

test("long identifier values are clipped", () => {
  const xml = fx.UBL_XRECHNUNG.replace("xrechnung_3.0", `xrechnung_3.0${"x".repeat(1000)}`);
  assert.ok((detectProfile(xml).specification_id ?? "").length <= 201);
});

test("detection is fast on a 1 MB document", () => {
  const xml = fx.CII_FACTURX_BASIC.replace("</rsm:CrossIndustryInvoice>", `<!--${"x".repeat(1_000_000)}--></rsm:CrossIndustryInvoice>`);
  const started = performance.now();
  assert.equal(detectProfile(xml).profile_key, "facturx");
  assert.ok(performance.now() - started < 500);
});

test("Spanish mandate summaries state the dates in force since RDL 43/2026 and Orden HAC/1028/2026", () => {
  assert.match(MANDATES.verifactu.summary, /before 6 Oct 2028/);
  assert.doesNotMatch(MANDATES.verifactu.summary, /from 2027/);
  assert.match(MANDATES.facturae.summary, /6 Oct 2027 for turnover above EUR 8 million and from 6 Oct 2028/);
  assert.doesNotMatch(MANDATES.facturae.summary, /planned/);
});
