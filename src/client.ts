/** HTTP client for the VelaGrid EU e-invoice validator REST API (`/api/v1/*`). */

export const VERSION = "1.0.0";
export const USER_AGENT = `eu-einvoice-mcp/${VERSION} (+https://github.com/velagridlabs/eu-einvoice-mcp)`;
export const DEFAULT_BASE_URL = "https://einvoice.velagridlabs.com/api/v1";
export const WEB_URL = "https://einvoice.velagridlabs.com";
export const DEFAULT_TIMEOUT_MS = 15_000;
export const MIN_TIMEOUT_MS = 1_000;
export const MAX_TIMEOUT_MS = 60_000;
export const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
/** Rule catalog is static per deployment; refetch at most once an hour. */
export const RULE_CACHE_TTL_MS = 60 * 60 * 1000;

const MAX_DETAIL_LENGTH = 300;

// Response types list only the fields this server reads. Parsed JSON is passed through
// untouched, so fields the API adds later reach the MCP client unchanged.

export interface Diagnostic {
  rule_id: string;
  severity: string;
  title?: string;
  message?: string;
  bt?: string | null;
  location?: string | null;
  expected?: string | null;
  actual?: string | null;
  url?: string;
  [key: string]: unknown;
}

export interface ValidationResult {
  valid: boolean;
  score?: number;
  status: string;
  detected_profile?: string | null;
  profile_key?: string | null;
  format_family?: string | null;
  summary?: string;
  checks_passed?: number;
  passed_rules?: string[];
  errors: Diagnostic[];
  warnings?: Diagnostic[];
  info?: string[];
  document?: {
    id?: string | null;
    issue_date?: string | null;
    currency?: string | null;
    seller?: string | null;
    buyer?: string | null;
    payable?: string | null;
    [key: string]: unknown;
  } | null;
  elapsed_ms?: number;
  [key: string]: unknown;
}

export interface Rule {
  id: string;
  title: string;
  severity: string;
  cluster?: string;
  scopes?: string[];
  bt?: string;
  trigger?: string;
  fix?: string;
  broken?: string;
  fixed?: string;
  url?: string;
  [key: string]: unknown;
}

export interface RuleCatalog {
  count: number;
  clusters?: Record<string, string>;
  rules: Rule[];
  [key: string]: unknown;
}

export type ApiErrorKind =
  | "validation"
  | "unauthorized"
  | "not_found"
  | "too_large"
  | "rate_limited"
  | "redirect"
  | "upstream"
  | "timeout"
  | "network"
  | "invalid_response";

export class EInvoiceApiError extends Error {
  override name = "EInvoiceApiError";

  constructor(
    readonly kind: ApiErrorKind,
    message: string,
    readonly status?: number,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

export interface ClientConfig {
  baseUrl: string;
  apiKey?: string;
  timeoutMs: number;
}

function isTruthyFlag(value: string | undefined): boolean {
  return /^(1|true|yes)$/i.test(value?.trim() ?? "");
}

/**
 * Accepts https URLs only. Plain http is accepted for localhost / 127.0.0.1 when
 * `allowLocalHttp` is set (EINVOICE_ALLOW_LOCAL_HTTP=1), never for other hosts.
 * Error messages never echo the value, which could contain credentials.
 */
export function parseBaseUrl(raw: string, allowLocalHttp = false): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new ConfigError("EINVOICE_API_BASE_URL is not a valid URL.");
  }
  const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol === "http:" && isLocal && !allowLocalHttp) {
    throw new ConfigError(
      "EINVOICE_API_BASE_URL uses http://. Set EINVOICE_ALLOW_LOCAL_HTTP=1 to allow http:// for localhost or 127.0.0.1 during local testing.",
    );
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal)) {
    throw new ConfigError(
      "EINVOICE_API_BASE_URL must use https:// (http:// is allowed only for localhost or 127.0.0.1 with EINVOICE_ALLOW_LOCAL_HTTP=1).",
    );
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new ConfigError(
      "EINVOICE_API_BASE_URL must not contain credentials, a query string, or a fragment.",
    );
  }
  return url.origin + url.pathname.replace(/\/+$/, "");
}

function parseTimeoutMs(raw: string | undefined): number {
  const text = raw?.trim();
  if (!text || !/^[0-9]+$/.test(text)) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Number(text)));
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ClientConfig {
  const apiKey = env.EINVOICE_API_KEY?.trim() || undefined;
  // fetch() puts an invalid header value into its error message, so reject it here instead.
  if (apiKey && !/^[\x21-\x7e]+$/.test(apiKey)) {
    throw new ConfigError("EINVOICE_API_KEY contains characters that are not allowed in a header.");
  }
  return {
    baseUrl: parseBaseUrl(
      env.EINVOICE_API_BASE_URL?.trim() || DEFAULT_BASE_URL,
      isTruthyFlag(env.EINVOICE_ALLOW_LOCAL_HTTP),
    ),
    apiKey,
    timeoutMs: parseTimeoutMs(env.EINVOICE_TIMEOUT_MS),
  };
}

function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const text = header.trim();
  if (/^[0-9]+$/.test(text)) return Number(text);
  const date = Date.parse(text);
  return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - Date.now()) / 1000));
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Extracts `detail` / `summary` (a string, or a FastAPI-style list of validation issues). */
function errorDetail(body: unknown): string | undefined {
  if (!isObject(body)) return undefined;
  const raw = body.detail ?? body.summary;
  const text = Array.isArray(raw)
    ? raw
        .map((issue) => (isObject(issue) ? issue.msg : undefined))
        .filter((msg): msg is string => typeof msg === "string")
        .join("; ")
    : raw;
  if (typeof text !== "string" || !text) return undefined;
  return text.replace(/[\p{Cc}\p{Cf}]/gu, " ").slice(0, MAX_DETAIL_LENGTH);
}

function httpError(response: Response, body: unknown, notFoundMessage?: string): EInvoiceApiError {
  const { status } = response;
  const detail = errorDetail(body);

  if (status >= 300 && status < 400) {
    return new EInvoiceApiError(
      "redirect",
      `The e-invoice API answered with a redirect (HTTP ${status}), which this server does not follow. ` +
        "Check EINVOICE_API_BASE_URL (it must be the exact https:// API base, e.g. https://einvoice.velagridlabs.com/api/v1).",
      status,
    );
  }
  if (status === 400 || status === 422) {
    return new EInvoiceApiError(
      "validation",
      `The e-invoice API rejected the request: ${detail ?? "invalid input."}`,
      status,
    );
  }
  if (status === 401 || status === 403) {
    return new EInvoiceApiError(
      "unauthorized",
      `The e-invoice API refused the request (HTTP ${status}). Check EINVOICE_API_KEY if set.`,
      status,
    );
  }
  if (status === 404) {
    return notFoundMessage
      ? new EInvoiceApiError("not_found", notFoundMessage, status)
      : new EInvoiceApiError(
          "upstream",
          "E-invoice API endpoint not found (HTTP 404). Check EINVOICE_API_BASE_URL.",
          status,
        );
  }
  if (status === 413) {
    return new EInvoiceApiError(
      "too_large",
      "The e-invoice API rejected the payload as too large (HTTP 413). The limit is 1 MB of XML.",
      status,
    );
  }
  if (status === 429) {
    const retryAfter = parseRetryAfter(response.headers.get("retry-after"));
    const wait = retryAfter === undefined ? "about a minute" : `${retryAfter} second(s)`;
    return new EInvoiceApiError(
      "rate_limited",
      `E-invoice API rate limit reached (HTTP 429). Wait ${wait} before retrying.`,
      status,
      retryAfter,
    );
  }
  if (status >= 500) {
    return new EInvoiceApiError(
      "upstream",
      `The e-invoice API is temporarily unavailable (HTTP ${status}). Retry shortly.`,
      status,
    );
  }
  return new EInvoiceApiError("upstream", `Unexpected response from the e-invoice API (HTTP ${status}).`, status);
}

async function readBounded(response: Response): Promise<string> {
  const tooLarge = () =>
    new EInvoiceApiError(
      "invalid_response",
      "E-invoice API response exceeded the size limit and was discarded.",
      response.status,
    );

  if (Number(response.headers.get("content-length")) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw tooLarge();
  }
  if (!response.body) return "";

  const chunks: Uint8Array[] = [];
  let size = 0;
  // Leaving the loop early cancels the stream.
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > MAX_RESPONSE_BYTES) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A full validation report (also sent with HTTP 400/422 when the invoice itself is rejected). */
export function isValidationResult(value: unknown): value is ValidationResult {
  return (
    isObject(value) &&
    typeof value.valid === "boolean" &&
    typeof value.status === "string" &&
    Array.isArray(value.errors) &&
    value.errors.every(isObject) &&
    "score" in value
  );
}

function isRule(value: unknown): value is Rule {
  return isObject(value) && typeof value.id === "string" && typeof value.title === "string";
}

function unexpectedShape(): EInvoiceApiError {
  return new EInvoiceApiError("invalid_response", "The e-invoice API returned JSON in an unexpected format.");
}

interface RawResponse {
  status: number;
  ok: boolean;
  response: Response;
  body: unknown;
}

export class EInvoiceClient {
  private ruleCache?: { at: number; catalog: RuleCatalog };

  constructor(
    private readonly config: ClientConfig,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  /** POST /validate. Invoice-level rejections (HTTP 400/422 with a report body) are returned, not thrown. */
  async validate(xml: string, profile = "auto"): Promise<ValidationResult> {
    const raw = await this.request("/validate", { body: { xml, profile } });
    if (isValidationResult(raw.body) && (raw.ok || raw.status === 400 || raw.status === 422)) {
      return raw.body;
    }
    if (!raw.ok) throw httpError(raw.response, raw.body);
    throw unexpectedShape();
  }

  /** GET /rules (cached in memory for RULE_CACHE_TTL_MS). */
  async listRules(): Promise<RuleCatalog> {
    if (this.ruleCache && this.now() - this.ruleCache.at < RULE_CACHE_TTL_MS) {
      return this.ruleCache.catalog;
    }
    const raw = await this.request("/rules");
    if (!raw.ok) throw httpError(raw.response, raw.body);
    const body = raw.body;
    if (!isObject(body) || !Array.isArray(body.rules) || !body.rules.every(isRule)) {
      throw unexpectedShape();
    }
    const catalog = body as unknown as RuleCatalog;
    this.ruleCache = { at: this.now(), catalog };
    return catalog;
  }

  /** GET /rules/{id}. `ruleId` must already be validated with `normalizeRuleId`. */
  async getRule(ruleId: string): Promise<Rule> {
    const raw = await this.request(`/rules/${encodeURIComponent(ruleId)}`);
    if (!raw.ok) {
      throw httpError(
        raw.response,
        raw.body,
        `Unknown rule '${ruleId}'. Call explain_einvoice_rule without rule_id (optionally with query/profile) to search the catalog.`,
      );
    }
    if (!isRule(raw.body)) throw unexpectedShape();
    return raw.body;
  }

  private async request(path: string, options: { body?: unknown } = {}): Promise<RawResponse> {
    const { baseUrl, apiKey, timeoutMs } = this.config;
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    };
    if (apiKey) headers["X-API-Key"] = apiKey;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";

    let response: Response;
    let text: string;
    try {
      response = await this.fetchImpl(`${baseUrl}${path}`, {
        method: options.body === undefined ? "GET" : "POST",
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        // Following a redirect could forward X-API-Key (and the invoice) to another host.
        redirect: "manual",
        // Covers both the response headers and the body download.
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await readBounded(response);
    } catch (error) {
      if (error instanceof EInvoiceApiError) throw error;
      if (error instanceof Error && error.name === "TimeoutError") {
        throw new EInvoiceApiError(
          "timeout",
          `The e-invoice API did not respond within ${timeoutMs} ms. Retry shortly.`,
        );
      }
      throw new EInvoiceApiError(
        "network",
        "Could not reach the e-invoice API. Check network access and EINVOICE_API_BASE_URL.",
      );
    }

    // "manual" redirects surface as 3xx (Node) or an opaque status-0 response (browsers).
    if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400)) {
      throw httpError(response.status === 0 ? new Response(null, { status: 302 }) : response, undefined);
    }

    const body = parseJson(text);
    if (response.ok && body === undefined) {
      throw new EInvoiceApiError(
        "invalid_response",
        "The e-invoice API returned a response that is not valid JSON.",
        response.status,
      );
    }
    return { status: response.status, ok: response.ok, response, body };
  }
}
