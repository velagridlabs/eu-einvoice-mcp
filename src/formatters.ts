/**
 * Turns API responses and local detection results into a short Markdown summary plus
 * structured data. Structured data is the API response unchanged, with absolute
 * documentation links (and, for validation, fix guidance from the rule catalog) added.
 */
import { type Diagnostic, type Rule, type RuleCatalog, type ValidationResult, WEB_URL } from "./client.js";
import type { LocalDetection } from "./detect.js";
import type { ProfileKey, Severity } from "./validation.js";

const MAX_FIELD_LENGTH = 300;
const MAX_LISTED_DIAGNOSTICS = 25;

export interface Formatted {
  summary: string;
  data: Record<string, unknown>;
}

/**
 * Invoice content and API messages can echo attacker-controlled text from the XML. Flatten
 * to one line and escape Markdown so a value cannot pose as a heading, link or instruction block.
 */
export function clean(value: unknown, maxLength = MAX_FIELD_LENGTH): string {
  return String(value ?? "")
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength)
    .replace(/[\\`*_[\]<>|#]/g, "\\$&");
}

const SAFE_RULE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export function ruleDocUrl(ruleId: unknown): string | undefined {
  return typeof ruleId === "string" && SAFE_RULE_ID.test(ruleId)
    ? `${WEB_URL}/rules/${encodeURIComponent(ruleId)}`
    : undefined;
}

/** Rule catalog `scopes` label for each profile key. */
export const PROFILE_SCOPES: Record<ProfileKey, string> = {
  "en16931-ubl": "EN 16931",
  "en16931-cii": "EN 16931",
  xrechnung: "XRechnung",
  zugferd: "ZUGFeRD",
  facturx: "Factur-X",
  ksef: "KSeF FA(2)/FA(3)",
  facturae: "Facturae",
  verifactu: "Veri*factu",
};

type EnrichedDiagnostic = Diagnostic & { doc_url?: string; fix?: string };

function enrich(diagnostics: Diagnostic[] | undefined, rules: Map<string, Rule>): EnrichedDiagnostic[] {
  return (diagnostics ?? []).map((diagnostic) => {
    const rule = rules.get(diagnostic.rule_id);
    const extra: { doc_url?: string; fix?: string } = {};
    const url = ruleDocUrl(diagnostic.rule_id);
    if (url) extra.doc_url = url;
    if (typeof rule?.fix === "string" && diagnostic.fix === undefined) extra.fix = rule.fix;
    return { ...diagnostic, ...extra };
  });
}

function listDiagnostics(title: string, items: EnrichedDiagnostic[]): string[] {
  if (items.length === 0) return [];
  const lines = ["", `${title}:`];
  items.slice(0, MAX_LISTED_DIAGNOSTICS).forEach((item, index) => {
    const bt = item.bt && item.bt !== "—" ? ` ${clean(item.bt, 40)}` : "";
    lines.push(`${index + 1}. [${clean(item.rule_id, 64)}]${bt}: ${clean(item.message ?? item.title)}`);
    if (item.expected != null || item.actual != null) {
      lines.push(`   Expected: ${clean(item.expected ?? "n/a", 80)} | Actual: ${clean(item.actual ?? "n/a", 80)}`);
    }
    if (item.location) lines.push(`   Location: ${clean(item.location, 160)}`);
    if (item.fix) lines.push(`   Fix: ${clean(item.fix)}`);
    if (item.doc_url) lines.push(`   Docs: ${item.doc_url}`);
  });
  if (items.length > MAX_LISTED_DIAGNOSTICS) {
    lines.push(`... and ${items.length - MAX_LISTED_DIAGNOSTICS} more (see structured data).`);
  }
  return lines;
}

export function formatValidation(
  result: ValidationResult,
  requestedProfile: string,
  catalog?: RuleCatalog,
): Formatted {
  const rules = new Map((catalog?.rules ?? []).map((rule) => [rule.id, rule]));
  const errors = enrich(result.errors, rules);
  const warnings = enrich(result.warnings, rules);
  const score = typeof result.score === "number" ? ` · ${result.score}/100` : "";
  const profile = result.detected_profile
    ? `${clean(result.detected_profile, 80)} (${clean(result.profile_key, 40)}, ${clean(result.format_family, 60)})`
    : "profile not detected";

  const lines = [`## ${result.valid ? "VALID" : "INVALID"} e-invoice: ${clean(result.status, 20)}${score} · ${profile}`];
  if (requestedProfile !== "auto") lines.push(`Requested profile: ${requestedProfile}`);
  const doc = result.document;
  if (doc) {
    const parts = [
      doc.id ? `Invoice ${clean(doc.id, 80)}` : undefined,
      doc.issue_date ? `issued ${clean(doc.issue_date, 40)}` : undefined,
      doc.payable ? `payable ${clean(doc.payable, 40)} ${clean(doc.currency ?? "", 8)}`.trim() : undefined,
    ].filter(Boolean);
    if (parts.length) lines.push(parts.join(" · "));
    if (doc.seller || doc.buyer) {
      lines.push(`Seller: ${clean(doc.seller ?? "unknown", 120)} → Buyer: ${clean(doc.buyer ?? "unknown", 120)}`);
    }
  }
  lines.push(
    `${errors.length} error(s), ${warnings.length} warning(s), ${result.checks_passed ?? 0} check(s) passed.`,
  );
  lines.push(...listDiagnostics("Errors", errors), ...listDiagnostics("Warnings", warnings));
  if (result.valid && errors.length === 0) {
    lines.push("", "No blocking issues found by the validator rule set.");
  }
  lines.push("", `Web validator: ${WEB_URL}`);

  return {
    summary: lines.join("\n"),
    data: { ...result, requested_profile: requestedProfile, errors, warnings, web_validator_url: WEB_URL },
  };
}

export function formatDetection(local: LocalDetection, remote?: Record<string, unknown>): Formatted {
  const lines: string[] = [];
  if (local.profile_key) {
    lines.push(`## Detected: ${local.profile_label} (${local.profile_key}) · confidence ${local.confidence}`);
    lines.push(`Syntax: ${clean(local.syntax ?? "unknown", 80)} · Document: ${clean(local.document_type ?? "unknown", 60)}`);
  } else {
    lines.push("## No supported e-invoice profile detected");
  }
  if (local.signals.length) {
    lines.push("", "Signals:", ...local.signals.map((signal) => `- ${clean(signal)}`));
  }
  if (local.notes.length) {
    lines.push("", "Notes:", ...local.notes.map((note) => `- ${clean(note, 400)}`));
  }
  if (local.mandate) {
    lines.push("", `Mandate (${local.mandate.country}): ${local.mandate.programme}. ${local.mandate.summary}`);
  }
  if (remote) {
    lines.push("");
    if (typeof remote.error === "string") {
      lines.push(`Remote check failed: ${clean(remote.error)}`);
    } else {
      const agree = remote.agrees_with_local ? "agrees with" : "differs from";
      lines.push(
        `Server-side detection: ${clean(remote.detected_profile ?? "none", 80)} (${clean(remote.profile_key ?? "none", 40)}), ${agree} local detection. ` +
          `Validation status ${clean(remote.status, 20)}${typeof remote.score === "number" ? ` ${remote.score}/100` : ""}; use validate_einvoice_xml for full diagnostics.`,
      );
    }
  }
  return { summary: lines.join("\n"), data: { local: { ...local }, ...(remote ? { remote } : {}) } };
}

function withDocUrl(rule: Rule): Rule & { doc_url?: string } {
  const url = ruleDocUrl(rule.id);
  return url ? { ...rule, doc_url: url } : { ...rule };
}

export function formatRule(rule: Rule): Formatted {
  const enriched = withDocUrl(rule);
  const lines = [
    `## ${clean(rule.id, 64)}: ${clean(rule.title)}`,
    `Severity: ${clean(rule.severity, 20)}${rule.bt && rule.bt !== "—" ? ` · Business term: ${clean(rule.bt, 40)}` : ""}${rule.cluster ? ` · Cluster: ${clean(rule.cluster, 40)}` : ""}`,
  ];
  if (rule.scopes?.length) lines.push(`Applies to: ${rule.scopes.map((scope) => clean(scope, 40)).join(", ")}`);
  if (rule.trigger) lines.push("", `When it fires: ${clean(rule.trigger, 600)}`);
  if (rule.fix) lines.push(`How to fix: ${clean(rule.fix, 600)}`);
  if (rule.broken) lines.push("", "Broken example:", "```xml", String(rule.broken).replace(/`/g, "'"), "```");
  if (rule.fixed) lines.push("Fixed example:", "```xml", String(rule.fixed).replace(/`/g, "'"), "```");
  if (enriched.doc_url) lines.push("", `Docs: ${enriched.doc_url}`);
  return { summary: lines.join("\n"), data: { rule: enriched } };
}

export interface RuleFilters {
  prefix?: string;
  profile?: ProfileKey;
  severity?: Severity;
  query?: string;
  limit: number;
}

export function filterRules(catalog: RuleCatalog, filters: RuleFilters): { matches: Rule[]; total: number } {
  const scope = filters.profile ? PROFILE_SCOPES[filters.profile].toLowerCase() : undefined;
  const terms = filters.query?.toLowerCase().split(" ").filter(Boolean) ?? [];
  const matches = catalog.rules.filter((rule) => {
    if (filters.prefix && !rule.id.toUpperCase().startsWith(filters.prefix)) return false;
    if (filters.severity && rule.severity.toLowerCase() !== filters.severity) return false;
    if (scope && !(rule.scopes ?? []).some((s) => s.toLowerCase() === scope)) return false;
    if (terms.length) {
      const haystack = [rule.id, rule.title, rule.bt, rule.trigger, rule.fix, rule.cluster]
        .filter((value) => typeof value === "string")
        .join(" ")
        .toLowerCase();
      if (!terms.every((term) => haystack.includes(term))) return false;
    }
    return true;
  });
  return { matches: matches.slice(0, filters.limit), total: matches.length };
}

export function formatRuleSearch(catalog: RuleCatalog, filters: RuleFilters): Formatted {
  const { matches, total } = filterRules(catalog, filters);
  const applied = [
    filters.prefix ? `rule_id ${filters.prefix}*` : undefined,
    filters.profile ? `profile ${filters.profile}` : undefined,
    filters.severity ? `severity ${filters.severity}` : undefined,
    filters.query ? `query "${clean(filters.query, 100)}"` : undefined,
  ].filter(Boolean);
  const lines = [
    `## ${total} rule(s) matching ${applied.length ? applied.join(", ") : "all rules"}${total > matches.length ? ` (showing ${matches.length})` : ""}`,
  ];
  for (const rule of matches) {
    lines.push(`- **${clean(rule.id, 64)}** [${clean(rule.severity, 20)}] ${clean(rule.title)}`);
    if (rule.fix) lines.push(`  Fix: ${clean(rule.fix, 200)}`);
    const url = ruleDocUrl(rule.id);
    if (url) lines.push(`  ${url}`);
  }
  if (total === 0) lines.push("No rules matched. Try fewer filters or a broader query.");
  else lines.push("", "Call explain_einvoice_rule with rule_id for examples of a single rule.");
  return {
    summary: lines.join("\n"),
    data: {
      total_matches: total,
      returned: matches.length,
      catalog_size: catalog.rules.length,
      filters: { ...filters },
      clusters: catalog.clusters ?? {},
      rules: matches.map(withDocUrl),
    },
  };
}
