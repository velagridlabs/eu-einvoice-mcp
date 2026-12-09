/**
 * Input validators. Patterns are anchored with no nested quantifiers and run only on
 * length-capped input, so none of them can backtrack badly. They mirror the API's own
 * limits so bad input fails before any request is made.
 */

/** Same limit as the API (`max_xml_bytes` in /health). */
export const MAX_XML_BYTES = 1_048_576;
export const MAX_RULE_ID_LENGTH = 64;
export const MAX_QUERY_LENGTH = 100;
export const DEFAULT_RULE_LIMIT = 20;
export const MAX_RULE_LIMIT = 50;

export const PROFILE_KEYS = [
  "en16931-ubl",
  "en16931-cii",
  "xrechnung",
  "zugferd",
  "facturx",
  "ksef",
  "facturae",
  "verifactu",
] as const;
export type ProfileKey = (typeof PROFILE_KEYS)[number];
export const VALIDATE_PROFILES = ["auto", ...PROFILE_KEYS] as const;
export type ValidateProfile = (typeof VALIDATE_PROFILES)[number];
export const SEVERITIES = ["error", "warning"] as const;
export type Severity = (typeof SEVERITIES)[number];

const RULE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const RULE_PREFIX_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,62}\*$/;
const DTD_RE = /<!\s*(?:DOCTYPE|ENTITY)/i;

export class ValidationError extends Error {
  override name = "ValidationError";
}

/**
 * Checks invoice XML before it is parsed or sent: non-empty, at most 1 MB as UTF-8, and no
 * DOCTYPE / ENTITY declarations (XXE and entity-expansion vectors; no e-invoice syntax uses a DTD).
 */
export function checkXml(value: unknown): string {
  if (typeof value !== "string") throw new ValidationError("xml must be a string.");
  // Characters never outnumber UTF-8 bytes, so this cheap check runs first.
  if (value.length > MAX_XML_BYTES || Buffer.byteLength(value, "utf8") > MAX_XML_BYTES) {
    throw new ValidationError(
      `xml is larger than 1 MB (${MAX_XML_BYTES.toLocaleString("en-US")} bytes as UTF-8). ` +
        "Remove embedded base64 attachments (BG-24) and validate the invoice without them (rule XML-SIZE-01).",
    );
  }
  if (!value.trim()) throw new ValidationError("xml must not be empty.");
  if (DTD_RE.test(value)) {
    throw new ValidationError(
      "xml contains a <!DOCTYPE> or <!ENTITY> declaration, which is refused for security (XXE / entity expansion). " +
        "Remove the DOCTYPE block; no EN 16931 syntax needs a DTD (rule XML-SEC-01).",
    );
  }
  return value;
}

export type RuleIdInput = { kind: "exact"; id: string } | { kind: "prefix"; prefix: string };

/**
 * Accepts a rule ID such as BR-CO-15 or XR-LEITWEG-01 (letters, digits, '-' and '_'), or a
 * family wildcard such as KSEF-*. Anything else (slashes, dots, '../', spaces) is rejected,
 * so the ID can never change the request path.
 */
export function normalizeRuleId(value: unknown): RuleIdInput {
  if (typeof value !== "string") throw new ValidationError("rule_id must be a string.");
  const cleaned = value.trim();
  if (cleaned.length > MAX_RULE_ID_LENGTH) throw new ValidationError("rule_id is too long.");
  if (RULE_ID_RE.test(cleaned)) return { kind: "exact", id: cleaned.toUpperCase() };
  if (RULE_PREFIX_RE.test(cleaned)) return { kind: "prefix", prefix: cleaned.slice(0, -1).toUpperCase() };
  throw new ValidationError(
    "Invalid rule_id. Use letters, digits, '-' and '_' only (e.g. BR-CO-15, XR-LEITWEG-01), or a family wildcard such as KSEF-*.",
  );
}

export function normalizeQuery(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new ValidationError("query must be a string.");
  if (value.length > MAX_QUERY_LENGTH) throw new ValidationError(`query must be at most ${MAX_QUERY_LENGTH} characters.`);
  const cleaned = value.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim();
  return cleaned || undefined;
}

export function normalizeLimit(value: unknown): number {
  if (value === undefined || value === null) return DEFAULT_RULE_LIMIT;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_RULE_LIMIT) {
    throw new ValidationError(`limit must be a whole number from 1 to ${MAX_RULE_LIMIT}.`);
  }
  return value;
}
