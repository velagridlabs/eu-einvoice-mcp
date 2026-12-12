/**
 * Fast, deterministic, offline e-invoice profile detection.
 *
 * Reads only the root start tag, its namespace declarations and a few well-known
 * identifier elements (UBL CustomizationID, CII GuidelineSpecifiedDocumentContextParameter,
 * KSeF KodFormularza, Facturae SchemaVersion). It is not a schema validator: use
 * validate_einvoice_xml for the full rule check. Callers must run `checkXml` first, so the
 * input is bounded and contains no DTD.
 */
import type { ProfileKey } from "./validation.js";

export type Confidence = "high" | "medium" | "low" | "none";

export interface MandateContext {
  country: string;
  programme: string;
  summary: string;
}

export interface LocalDetection {
  profile_key: ProfileKey | null;
  profile_label: string | null;
  syntax: string | null;
  document_type: string | null;
  root_element: { name: string; local_name: string; namespace: string | null } | null;
  specification_id: string | null;
  confidence: Confidence;
  signals: string[];
  notes: string[];
  mandate: MandateContext | null;
  supported_by_validator: boolean;
}

export const PROFILE_LABELS: Record<ProfileKey, string> = {
  "en16931-ubl": "EN 16931 · UBL 2.1",
  "en16931-cii": "EN 16931 · UN/CEFACT CII",
  xrechnung: "XRechnung 3.0 (UBL or CII)",
  zugferd: "ZUGFeRD 2.x (CII)",
  facturx: "Factur-X 1.0 (CII)",
  ksef: "KSeF FA(2)/FA(3) · Poland",
  facturae: "Facturae 3.2.x · Spain",
  verifactu: "Veri*factu RegistroAlta · Spain",
};

const EU_MANDATE: MandateContext = {
  country: "EU",
  programme: "EN 16931 (Directive 2014/55/EU)",
  summary:
    "European e-invoicing core standard. Mandatory for B2G invoicing across the EU and the semantic basis of national B2B mandates and ViDA cross-border e-invoicing.",
};

export const MANDATES: Record<ProfileKey, MandateContext> = {
  "en16931-ubl": EU_MANDATE,
  "en16931-cii": EU_MANDATE,
  xrechnung: {
    country: "DE",
    programme: "XRechnung (KoSIT) · German B2G and B2B e-invoicing",
    summary:
      "Required for invoices to German public authorities (Leitweg-ID in BT-10). Accepted for the German B2B mandate: receipt obligatory since 1 Jan 2025, issuance phased in 2027-2028.",
  },
  zugferd: {
    country: "DE",
    programme: "ZUGFeRD 2.x · German hybrid PDF/A-3 + CII",
    summary:
      "Hybrid invoice (PDF with embedded CII XML). Profiles EN 16931 and above satisfy the German B2B e-invoice mandate; MINIMUM and BASIC WL do not.",
  },
  facturx: {
    country: "FR",
    programme: "Factur-X 1.0 · French e-invoicing reform",
    summary:
      "Franco-German hybrid PDF/A-3 + CII format and one of the base formats of the French B2B reform (exchange via approved platforms, rollout from Sep 2026). Also used for Chorus Pro B2G.",
  },
  ksef: {
    country: "PL",
    programme: "KSeF · Krajowy System e-Faktur (FA schema)",
    summary:
      "Polish national clearance system; structured invoices must be issued through KSeF. Mandatory e-invoicing phased in from 2026 (largest taxpayers first).",
  },
  facturae: {
    country: "ES",
    programme: "Facturae 3.2.x · Spanish B2G via FACe",
    summary:
      "Mandatory format for invoices to Spanish public administrations (FACe). Also one of the formats accepted for B2B e-invoicing under RD 238/2026, mandatory from 6 Oct 2027 for turnover above EUR 8 million and from 6 Oct 2028 for everyone else.",
  },
  verifactu: {
    country: "ES",
    programme: "Veri*factu · AEAT invoicing-system records (RD 1007/2023)",
    summary:
      "Invoicing software must produce chained, hashed RegistroAlta records and may send them to AEAT. Taxpayers in scope must have compliant software before 6 Oct 2028, a date set by Real Decreto-ley 43/2026 and subject to a vote in Congress.",
  },
};

const NS = {
  ublInvoice: "urn:oasis:names:specification:ubl:schema:xsd:Invoice-2",
  ublCreditNote: "urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2",
  cii: "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100",
  zugferd1: "urn:ferd:CrossIndustryDocument:invoice:1p0",
};

const VERIFACTU_ROOTS = new Set(["RegistroAlta", "RegistroFacturacionAlta", "RegFactuSistemaFacturacion"]);
const MAX_VALUE_LENGTH = 200;

interface RootTag {
  name: string;
  prefix: string | null;
  local: string;
  attributes: Map<string, string>;
}

/** Index just past the prolog (BOM, whitespace, XML declaration, comments, PIs). */
function skipProlog(xml: string): number {
  let i = xml.charCodeAt(0) === 0xfeff ? 1 : 0;
  for (;;) {
    while (i < xml.length && /\s/.test(xml[i] ?? "")) i++;
    if (xml.startsWith("<?", i)) {
      const end = xml.indexOf("?>", i + 2);
      if (end < 0) return -1;
      i = end + 2;
    } else if (xml.startsWith("<!--", i)) {
      const end = xml.indexOf("-->", i + 4);
      if (end < 0) return -1;
      i = end + 3;
    } else {
      return i;
    }
  }
}

function readRootTag(xml: string): RootTag | null {
  const start = skipProlog(xml);
  if (start < 0 || xml[start] !== "<") return null;
  // Find the closing '>' of the start tag, ignoring '>' inside quoted attribute values.
  let quote: string | null = null;
  let end = -1;
  for (let i = start + 1; i < xml.length; i++) {
    const ch = xml[i];
    if (quote) {
      if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  const tag = xml.slice(start + 1, end);
  const nameMatch = /^([A-Za-z_][\w.-]*)(?::([A-Za-z_][\w.-]*))?/.exec(tag);
  if (!nameMatch) return null;
  const [name, first, second] = nameMatch as unknown as [string, string, string | undefined];
  const attributes = new Map<string, string>();
  for (const m of tag.slice(name.length).matchAll(/([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    attributes.set(m[1] ?? "", m[2] ?? m[3] ?? "");
  }
  return second === undefined
    ? { name, prefix: null, local: first, attributes }
    : { name, prefix: first, local: second, attributes };
}

function clip(value: string): string {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length > MAX_VALUE_LENGTH ? `${flat.slice(0, MAX_VALUE_LENGTH)}…` : flat;
}

/** Text content of the first element with this local name (any prefix), or null. */
function firstText(xml: string, localName: string, from = 0): string | null {
  const re = new RegExp(`<(?:[A-Za-z_][\\w.-]*:)?${localName}(?:\\s[^>]*)?>([^<]*)<`, "g");
  re.lastIndex = from;
  const m = re.exec(xml);
  return m ? clip(m[1] ?? "") : null;
}

function attributeOf(xml: string, localName: string, attribute: string): string | null {
  const m = new RegExp(`<(?:[A-Za-z_][\\w.-]*:)?${localName}\\s[^>]*\\b${attribute}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(xml);
  return m ? clip(m[1] ?? m[2] ?? "") : null;
}

function result(
  profile: ProfileKey | null,
  fields: Partial<LocalDetection> & Pick<LocalDetection, "confidence" | "signals">,
): LocalDetection {
  return {
    profile_key: profile,
    profile_label: profile ? PROFILE_LABELS[profile] : null,
    syntax: null,
    document_type: null,
    root_element: null,
    specification_id: null,
    notes: [],
    mandate: profile ? MANDATES[profile] : null,
    supported_by_validator: profile !== null,
    ...fields,
  };
}

function detectUbl(xml: string, base: Partial<LocalDetection>, signals: string[]): LocalDetection {
  const customization = firstText(xml, "CustomizationID");
  const notes: string[] = [];
  const fields = { ...base, syntax: "UBL 2.1", specification_id: customization };
  if (!customization) {
    signals.push("No CustomizationID (BT-24) found");
    notes.push("Without BT-24 the specification cannot be identified; assuming plain EN 16931 UBL.");
    return result("en16931-ubl", { ...fields, confidence: "low", signals, notes });
  }
  signals.push(`CustomizationID (BT-24) = ${customization}`);
  const lower = customization.toLowerCase();
  if (lower.includes("xrechnung")) {
    return result("xrechnung", { ...fields, confidence: "high", signals, notes });
  }
  if (lower.includes("peppol")) notes.push("Peppol BIS Billing 3.0 CIUS of EN 16931.");
  if (lower.startsWith("urn:cen.eu:en16931:2017")) {
    return result("en16931-ubl", { ...fields, confidence: "high", signals, notes });
  }
  notes.push("CustomizationID does not reference urn:cen.eu:en16931:2017; validating as EN 16931 UBL may raise BT-24 issues.");
  return result("en16931-ubl", { ...fields, confidence: "low", signals, notes });
}

function detectCii(xml: string, base: Partial<LocalDetection>, signals: string[]): LocalDetection {
  const contextAt = xml.search(/GuidelineSpecifiedDocumentContextParameter/);
  const guideline = contextAt >= 0 ? firstText(xml, "ID", contextAt) : null;
  const notes: string[] = [];
  const fields = { ...base, syntax: "UN/CEFACT CII D16B", specification_id: guideline };
  if (!guideline) {
    signals.push("No GuidelineSpecifiedDocumentContextParameter/ID (BT-24) found");
    notes.push("Without BT-24 the specification cannot be identified; assuming plain EN 16931 CII.");
    return result("en16931-cii", { ...fields, confidence: "low", signals, notes });
  }
  signals.push(`GuidelineSpecifiedDocumentContextParameter/ID (BT-24) = ${guideline}`);
  const lower = guideline.toLowerCase();
  if (lower.includes("xrechnung")) {
    return result("xrechnung", { ...fields, confidence: "high", signals, notes });
  }
  if (lower.includes("zugferd")) {
    return result("zugferd", { ...fields, confidence: "high", signals, notes });
  }
  if (lower.includes("factur-x.eu")) {
    const level = /factur-x\.eu:1p0:([a-z]+)/.exec(lower)?.[1];
    if (level) signals.push(`Factur-X / ZUGFeRD profile level: ${level.toUpperCase()}`);
    notes.push("ZUGFeRD 2.1+ uses the same factur-x.eu URNs; the XML is identical for both. Use profile zugferd for German recipients.");
    if (level === "minimum" || level === "basicwl") {
      notes.push(`${level.toUpperCase()} is not a full EN 16931 invoice and does not satisfy B2B e-invoice mandates.`);
    }
    return result("facturx", { ...fields, confidence: "high", signals, notes });
  }
  if (lower === "urn:cen.eu:en16931:2017") {
    // Same ID as the ZUGFeRD 2.x / Factur-X EN 16931 (COMFORT) profile. Like the server-side
    // detector, use the seller's country (BT-40) to pick the national flavour.
    const sellerAt = xml.search(/SellerTradeParty/);
    const country = sellerAt >= 0 ? firstText(xml, "CountryID", sellerAt) : null;
    const national: ProfileKey | undefined = country === "FR" ? "facturx" : country === "DE" ? "zugferd" : undefined;
    if (country) signals.push(`Seller country (BT-40) = ${country}`);
    if (national) {
      notes.push(
        `EN 16931 (COMFORT) profile ID with a ${country} seller: treated as ${PROFILE_LABELS[national]}. ` +
          "Validate with profile en16931-cii if this is a standalone CII invoice rather than a hybrid PDF/A-3.",
      );
      return result(national, { ...fields, confidence: "medium", signals, notes });
    }
    notes.push(
      "This is also the ID of the ZUGFeRD 2.x / Factur-X EN 16931 (COMFORT) profile. If the XML comes from a PDF/A-3 hybrid invoice, validate with profile zugferd or facturx.",
    );
    return result("en16931-cii", { ...fields, confidence: "high", signals, notes });
  }
  if (lower.startsWith("urn:cen.eu:en16931:2017")) {
    return result("en16931-cii", { ...fields, confidence: "medium", signals, notes });
  }
  notes.push("Guideline ID does not reference urn:cen.eu:en16931:2017.");
  return result("en16931-cii", { ...fields, confidence: "low", signals, notes });
}

function detectKsef(xml: string, base: Partial<LocalDetection>, signals: string[], namespace: string): LocalDetection {
  const formCode = attributeOf(xml, "KodFormularza", "kodSystemowy");
  const variant = firstText(xml, "WariantFormularza");
  const notes: string[] = [];
  if (formCode) signals.push(`KodFormularza kodSystemowy = ${formCode}`);
  if (variant) signals.push(`WariantFormularza = ${variant}`);
  const compact = formCode?.replace(/\s+/g, "") ?? "";
  let confidence: Confidence = "medium";
  let syntax = "KSeF FA";
  if (compact === "FA(2)" || namespace.includes("2023/06/29/12648")) {
    confidence = "high";
    syntax = "KSeF FA(2)";
  } else if (compact === "FA(3)" || namespace.includes("2025/06/25/13775")) {
    confidence = "high";
    syntax = "KSeF FA(3)";
  }
  return result("ksef", { ...base, syntax, specification_id: formCode, confidence, signals, notes });
}

/** Detects the e-invoice profile of an XML string that already passed `checkXml`. */
export function detectProfile(xml: string): LocalDetection {
  const root = readRootTag(xml);
  if (!root) {
    return result(null, {
      confidence: "none",
      signals: [],
      notes: ["Could not find a root element. The document is not well-formed XML (rule XML-WF-01)."],
      supported_by_validator: false,
    });
  }
  const namespace = root.attributes.get(root.prefix ? `xmlns:${root.prefix}` : "xmlns") ?? null;
  const signals = [`Root element <${root.name}>`, `Root namespace ${namespace ?? "(none)"}`];
  const base: Partial<LocalDetection> = {
    root_element: { name: root.name, local_name: root.local, namespace },
    document_type: root.local,
  };
  const ns = namespace ?? "";
  const nsLower = ns.toLowerCase();

  if (
    (root.local === "Invoice" && ns === NS.ublInvoice) ||
    (root.local === "CreditNote" && ns === NS.ublCreditNote)
  ) {
    return detectUbl(xml, base, signals);
  }
  if (root.local === "CrossIndustryInvoice" && ns === NS.cii) {
    return detectCii(xml, base, signals);
  }
  if (root.local === "CrossIndustryDocument" && ns === NS.zugferd1) {
    return result("zugferd", {
      ...base,
      syntax: "ZUGFeRD 1.0 (CII D13B)",
      confidence: "low",
      signals,
      notes: ["ZUGFeRD 1.0 predates EN 16931 and is not supported by the validator. Re-export as ZUGFeRD 2.x / Factur-X."],
      supported_by_validator: false,
    });
  }
  if (root.local === "Faktura" && nsLower.includes("crd.gov.pl/wzor")) {
    return detectKsef(xml, base, signals, ns);
  }
  if (root.local === "Facturae" && nsLower.includes("facturae")) {
    const version = firstText(xml, "SchemaVersion");
    if (version) signals.push(`SchemaVersion = ${version}`);
    const is32 = version ? /^3\.2(\.\d+)?$/.test(version) : /v?3\.?2/.test(nsLower);
    return result("facturae", {
      ...base,
      syntax: version ? `Facturae ${version}` : "Facturae 3.2.x",
      specification_id: version,
      confidence: is32 ? "high" : "medium",
      signals,
      notes: is32 ? [] : ["Facturae version is not 3.2.x; the validator targets 3.2.x."],
    });
  }
  const aeatNamespace = nsLower.includes("aeat") || nsLower.includes("suministrolr") || nsLower.includes("suministroinformacion");
  if (VERIFACTU_ROOTS.has(root.local) || (aeatNamespace && /RegistroAlta/.test(xml))) {
    const notes: string[] = [];
    if (root.local === "RegFactuSistemaFacturacion") notes.push("AEAT submission envelope; RegistroAlta records are validated inside it.");
    if (!/RegistroAlta|RegistroFacturacionAlta/.test(xml)) notes.push("No RegistroAlta record found.");
    return result("verifactu", {
      ...base,
      syntax: "Veri*factu RegistroAlta (AEAT)",
      specification_id: firstText(xml, "IDVersion"),
      confidence: VERIFACTU_ROOTS.has(root.local) && aeatNamespace ? "high" : "medium",
      signals,
      notes,
    });
  }

  return result(null, {
    ...base,
    confidence: "none",
    signals,
    notes: [
      `Unrecognised root element <${root.name}>; expected UBL Invoice/CreditNote, CII CrossIndustryInvoice, KSeF Faktura, Facturae or Veri*factu RegistroAlta (rule XML-FMT-01). Check the namespace URI for typos.`,
    ],
    supported_by_validator: false,
  });
}
