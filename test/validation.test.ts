import assert from "node:assert/strict";
import { test } from "node:test";

import {
  MAX_XML_BYTES,
  ValidationError,
  checkXml,
  normalizeLimit,
  normalizeQuery,
  normalizeRuleId,
} from "../src/validation.js";
import { UBL_XRECHNUNG } from "./fixtures.js";

test("checkXml accepts a normal invoice unchanged", () => {
  assert.equal(checkXml(UBL_XRECHNUNG), UBL_XRECHNUNG);
});

test("checkXml rejects DOCTYPE and ENTITY declarations in any case or spacing", () => {
  for (const bad of [
    '<?xml version="1.0"?><!DOCTYPE Invoice [<!ENTITY x SYSTEM "file:///etc/passwd">]><Invoice>&x;</Invoice>',
    "<!doctype invoice><Invoice/>",
    "<Invoice><!ENTITY lol 'lol'></Invoice>",
    "<! DOCTYPE x><x/>",
    "<a/>\n<!EnTiTy x 'y'>",
  ]) {
    assert.throws(() => checkXml(bad), (error: Error) => error instanceof ValidationError && /XML-SEC-01/.test(error.message), bad);
  }
});

test("checkXml enforces the 1 MB limit in UTF-8 bytes", () => {
  const pad = (n: number) => `<a>${"x".repeat(n - 7)}</a>`;
  assert.equal(checkXml(pad(MAX_XML_BYTES)).length, MAX_XML_BYTES);
  assert.throws(() => checkXml(pad(MAX_XML_BYTES + 1)), /larger than 1 MB/);
  // Under the character limit but over the byte limit: "€" is 3 bytes in UTF-8.
  const euros = `<a>${"€".repeat(400_000)}</a>`;
  assert.ok(euros.length < MAX_XML_BYTES);
  assert.throws(() => checkXml(euros), /larger than 1 MB/);
});

test("checkXml rejects empty and non-string input", () => {
  assert.throws(() => checkXml("   "), /must not be empty/);
  assert.throws(() => checkXml(42), /must be a string/);
});

test("normalizeRuleId accepts IDs and family wildcards", () => {
  assert.deepEqual(normalizeRuleId("BR-CO-15"), { kind: "exact", id: "BR-CO-15" });
  assert.deepEqual(normalizeRuleId(" br-co-15 "), { kind: "exact", id: "BR-CO-15" });
  assert.deepEqual(normalizeRuleId("XR_LEITWEG_01"), { kind: "exact", id: "XR_LEITWEG_01" });
  assert.deepEqual(normalizeRuleId("KSEF-*"), { kind: "prefix", prefix: "KSEF-" });
  assert.deepEqual(normalizeRuleId("br*"), { kind: "prefix", prefix: "BR" });
});

test("normalizeRuleId rejects path traversal and unsafe characters", () => {
  for (const bad of [
    "../health",
    "..%2Fhealth",
    "BR-CO-15/../../admin",
    "..",
    "BR CO 15",
    "BR-CO-15?x=1",
    "BR-CO-15#x",
    "-BR",
    "*",
    "BR-*-01",
    "BR\\CO",
    "BR.CO.15",
    "",
    "A".repeat(65),
  ]) {
    assert.throws(() => normalizeRuleId(bad), ValidationError, bad);
  }
  assert.throws(() => normalizeRuleId(5), /must be a string/);
});

test("normalizeQuery and normalizeLimit", () => {
  assert.equal(normalizeQuery(undefined), undefined);
  assert.equal(normalizeQuery("  vat \n total "), "vat total");
  assert.equal(normalizeQuery("   "), undefined);
  assert.throws(() => normalizeQuery("x".repeat(101)), ValidationError);
  assert.equal(normalizeLimit(undefined), 20);
  assert.equal(normalizeLimit(50), 50);
  for (const bad of [0, 51, 1.5, "5"]) assert.throws(() => normalizeLimit(bad), ValidationError);
});
