/** MCP server definition: three read-only tools over the EU e-invoice validator API. */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { EInvoiceApiError, EInvoiceClient, VERSION } from "./client.js";
import { detectProfile } from "./detect.js";
import { type Formatted, formatDetection, formatRule, formatRuleSearch, formatValidation } from "./formatters.js";
import {
  DEFAULT_RULE_LIMIT,
  MAX_QUERY_LENGTH,
  MAX_RULE_ID_LENGTH,
  MAX_RULE_LIMIT,
  MAX_XML_BYTES,
  PROFILE_KEYS,
  SEVERITIES,
  VALIDATE_PROFILES,
  ValidationError,
  checkXml,
  normalizeLimit,
  normalizeQuery,
  normalizeRuleId,
} from "./validation.js";

const ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
};

const xmlInput = z
  .string()
  .min(1)
  .max(MAX_XML_BYTES)
  .describe("The complete invoice XML document (UTF-8, at most 1 MB, no DOCTYPE/ENTITY declarations)");

async function runTool(produce: () => Promise<Formatted>): Promise<CallToolResult> {
  try {
    const { summary, data } = await produce();
    return {
      content: [
        { type: "text", text: summary },
        { type: "text", text: JSON.stringify(data) },
      ],
      structuredContent: data,
    };
  } catch (error) {
    let message: string;
    if (error instanceof ValidationError || error instanceof EInvoiceApiError) {
      message = error.message;
    } else {
      // stdout carries the MCP protocol, so diagnostics go to stderr. No stack goes to the client.
      console.error("eu-einvoice-mcp: unexpected tool error:", error instanceof Error ? error.name : typeof error);
      message = "Unexpected error while handling the e-invoice request.";
    }
    return { isError: true, content: [{ type: "text", text: message }] };
  }
}

export function createServer(client: EInvoiceClient): McpServer {
  const server = new McpServer({ name: "eu-einvoice-mcp", version: VERSION });

  server.registerTool(
    "validate_einvoice_xml",
    {
      title: "Validate EU e-invoice XML",
      description:
        "Validate an EU e-invoice XML document against EN 16931 business rules, decimal VAT/total " +
        "math, identifier checksums (IBAN, VAT ID, NIP, NIF) and national profile rules (XRechnung, " +
        "ZUGFeRD, Factur-X, KSeF FA(2)/FA(3), Facturae, Veri*factu). Returns PASS/FAIL, a 0-100 score, the " +
        "detected profile, invoice metadata and every error/warning with rule ID, business term, " +
        "expected vs actual values and fix guidance. The XML is sent to the configured validator API.",
      inputSchema: {
        xml: xmlInput,
        profile: z
          .enum(VALIDATE_PROFILES)
          .optional()
          .describe('Profile to validate against. "auto" (default) detects it from the document.'),
      },
      annotations: ANNOTATIONS,
    },
    ({ xml, profile }) =>
      runTool(async () => {
        const checked = checkXml(xml);
        const requested = profile ?? "auto";
        const [result, catalog] = await Promise.allSettled([
          client.validate(checked, requested),
          client.listRules(),
        ]);
        if (result.status === "rejected") throw result.reason;
        // Fix guidance is a best-effort enrichment; validation results stand on their own.
        return formatValidation(result.value, requested, catalog.status === "fulfilled" ? catalog.value : undefined);
      }),
  );

  server.registerTool(
    "detect_einvoice_profile",
    {
      title: "Detect e-invoice profile",
      description:
        "Identify which EU e-invoice format an XML document uses, offline and instantly: UBL 2.1 or " +
        "UN/CEFACT CII EN 16931, German XRechnung 3.0, ZUGFeRD 2.x, French Factur-X, Polish KSeF " +
        "FA(2)/FA(3), Spanish Facturae 3.2.x or Veri*factu. Returns the profile key (usable as the " +
        "validate_einvoice_xml profile), syntax, confidence, matched signals (root namespace, " +
        "CustomizationID / guideline ID) and the national mandate it serves. Set verify_remote to " +
        "also confirm with the server-side detector.",
      inputSchema: {
        xml: xmlInput,
        verify_remote: z
          .boolean()
          .optional()
          .describe("Also send the XML to the validator API to confirm detection (default false: nothing leaves this machine)"),
      },
      annotations: ANNOTATIONS,
    },
    ({ xml, verify_remote }) =>
      runTool(async () => {
        const checked = checkXml(xml);
        const local = detectProfile(checked);
        if (!verify_remote) return formatDetection(local);
        let remote: Record<string, unknown>;
        try {
          const result = await client.validate(checked, "auto");
          remote = {
            profile_key: result.profile_key ?? null,
            detected_profile: result.detected_profile ?? null,
            format_family: result.format_family ?? null,
            status: result.status,
            score: result.score ?? null,
            agrees_with_local: (result.profile_key ?? null) === local.profile_key,
          };
        } catch (error) {
          if (!(error instanceof EInvoiceApiError)) throw error;
          remote = { error: error.message };
        }
        return formatDetection(local, remote);
      }),
  );

  server.registerTool(
    "explain_einvoice_rule",
    {
      title: "Explain e-invoice validation rule",
      description:
        "Explain an e-invoice validation rule (e.g. BR-CO-15, IBAN-MOD97, XR-LEITWEG-01, KSEF-NIP-01): " +
        "what triggers it, how to fix it, and broken/fixed XML examples. Without rule_id, search the " +
        "rule catalog by profile, severity and keyword. A wildcard rule_id such as KSEF-* lists a " +
        "rule family. Every rule includes its documentation link.",
      inputSchema: {
        rule_id: z
          .string()
          .min(1)
          .max(MAX_RULE_ID_LENGTH)
          .optional()
          .describe('Rule ID such as "BR-CO-15", or a family wildcard such as "KSEF-*". Filters are ignored for an exact ID.'),
        profile: z.enum(PROFILE_KEYS).optional().describe("Only rules that apply to this profile"),
        severity: z.enum(SEVERITIES).optional().describe("Only rules with this severity"),
        query: z
          .string()
          .max(MAX_QUERY_LENGTH)
          .optional()
          .describe('Keywords matched against rule ID, title, business term, trigger and fix (e.g. "IBAN", "BT-10", "VAT total")'),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_RULE_LIMIT)
          .optional()
          .describe(`Maximum rules to return when searching (default ${DEFAULT_RULE_LIMIT}, max ${MAX_RULE_LIMIT})`),
      },
      annotations: ANNOTATIONS,
    },
    ({ rule_id, profile, severity, query, limit }) =>
      runTool(async () => {
        const ruleId = rule_id === undefined ? undefined : normalizeRuleId(rule_id);
        if (ruleId?.kind === "exact") return formatRule(await client.getRule(ruleId.id));
        const filters = {
          prefix: ruleId?.prefix,
          profile,
          severity,
          query: normalizeQuery(query),
          limit: normalizeLimit(limit),
        };
        return formatRuleSearch(await client.listRules(), filters);
      }),
  );

  return server;
}
