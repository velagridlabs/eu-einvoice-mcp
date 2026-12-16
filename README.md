# eu-einvoice-mcp

[![eu-einvoice-mcp MCP server](https://glama.ai/mcp/servers/velagridlabs/eu-einvoice-mcp/badges/score.svg)](https://glama.ai/mcp/servers/velagridlabs/eu-einvoice-mcp)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-velagridlabs-eu-einvoice-mcp-5e4eb280/badge.svg)](https://www.tensorblock.co/mcp/servers/github-velagridlabs-eu-einvoice-mcp-5e4eb280)

> **Public Beta:** Verify critical outputs independently while active hardening is underway.

Open-source MCP server for EuroInvoice Shield by VelaGrid Labs (<https://einvoice.velagridlabs.com>).

Connect Claude, Cursor, and autonomous finance/ERP agents to EuroInvoice Shield's hosted deterministic European e-invoice validation engine in 30 seconds: validate XML invoices against EN 16931 and national rules, detect which e-invoice profile a document uses, and explain any rule with fix guidance and broken/fixed examples. Grounded in deterministic EN 16931 and national compliance specifications for auditable verdicts with zero LLM hallucinations and zero validation infrastructure to maintain. All three tools are read-only.

Validation results are an automated aid. They do not replace the official schematron/XSD artefacts
of each national authority or tax advice. Test invoices with your receiving platform before go-live.

## Supported formats and EU mandates

| Profile key   | Format | Country / mandate |
| ------------- | ------ | ----------------- |
| `en16931-ubl` | EN 16931 · UBL 2.1 (incl. Peppol BIS Billing 3.0) | EU B2G (Directive 2014/55/EU) |
| `en16931-cii` | EN 16931 · UN/CEFACT CII D16B | EU B2G (Directive 2014/55/EU) |
| `xrechnung`   | XRechnung 3.0 (UBL or CII) | Germany: B2G, and the B2B e-invoice mandate (receipt since 2025) |
| `zugferd`     | ZUGFeRD 2.x (CII, hybrid PDF/A-3) | Germany: B2B mandate (EN 16931 profile and above) |
| `facturx`     | Factur-X 1.0 (CII, hybrid PDF/A-3) | France: B2B e-invoicing reform from Sep 2026, Chorus Pro |
| `ksef`        | KSeF FA(2) and FA(3) | Poland: Krajowy System e-Faktur |
| `facturae`    | Facturae 3.2.x | Spain: B2G via FACe |
| `verifactu`   | Veri\*factu RegistroAlta | Spain: AEAT invoicing-system records |

Rules cover XML safety, EN 16931 structure and business terms, exact decimal VAT and total math,
identifier checksums (IBAN, BIC, EU VAT IDs, Polish NIP, Spanish NIF) and national profile rules.
Browse the full catalog at <https://einvoice.velagridlabs.com/rules>.

## Quickstart

The package is not on the npm registry: the `npx` snippets install straight from this GitHub
repository and require Node.js 20 or newer. To run without Node.js, use the [Docker image](#docker).

### Claude Code

```bash
claude mcp add eu-einvoice -- npx -y github:velagridlabs/eu-einvoice-mcp
```

### Claude Desktop

Add this to `claude_desktop_config.json` (Settings > Developer > Edit Config), then restart:

```json
{
  "mcpServers": {
    "eu-einvoice": {
      "command": "npx",
      "args": ["-y", "github:velagridlabs/eu-einvoice-mcp"]
    }
  }
}
```

### Cursor

Add this to `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project):

```json
{
  "mcpServers": {
    "eu-einvoice": {
      "command": "npx",
      "args": ["-y", "github:velagridlabs/eu-einvoice-mcp"]
    }
  }
}
```

### From a local clone

```bash
git clone https://github.com/velagridlabs/eu-einvoice-mcp.git
cd eu-einvoice-mcp
npm install
npm run build
```

Then use `"command": "node"` with `"args": ["/absolute/path/to/eu-einvoice-mcp/dist/index.js"]`.

### Docker

The image is published to the GitHub Container Registry and runs the server as the unprivileged
`node` user (uid 1000).

```bash
claude mcp add eu-einvoice -- docker run -i --rm ghcr.io/velagridlabs/eu-einvoice-mcp:1.0.1
```

For Claude Desktop and Cursor:

```json
{
  "mcpServers": {
    "eu-einvoice": {
      "command": "docker",
      "args": ["run", "-i", "--rm", "ghcr.io/velagridlabs/eu-einvoice-mcp:1.0.1"]
    }
  }
}
```

To set a [configuration variable](#configuration), add `"-e", "NAME=value"` before the image name.

## Example prompts

- "Validate this XRechnung and tell me exactly which fields to fix before I send it to the Bund portal."
- "Here is the CII XML our ERP exports. Is it Factur-X or plain EN 16931, and does it pass?"
- "Why does my invoice fail BR-CO-15? Show me a fixed example."
- "List all KSeF rules about NIP numbers."
- "Detect the format of every XML file in `./invoices` and validate the ones that are Facturae."
- "Our generator fails IBAN-MOD97. Write a unit test and patch the IBAN formatting code."

## Tools

Each successful call returns a Markdown summary, the same data as JSON text, and
`structuredContent`. Failures return `isError: true` with a plain message that never contains
secrets or stack traces.

| Tool | What it does | Network |
| ---- | ------------ | ------- |
| `validate_einvoice_xml` | Full rule validation: PASS/FAIL, 0-100 score, detected profile, invoice metadata, errors and warnings with rule ID, business term, expected vs actual, fix and docs link | `POST /validate` (+ cached `GET /rules` for fix text) |
| `detect_einvoice_profile` | Fast offline format detection with confidence, signals and mandate context | none, unless `verify_remote: true` |
| `explain_einvoice_rule` | One rule with trigger, fix and broken/fixed XML, or a filtered catalog search | `GET /rules/{id}` or `GET /rules` |

### `validate_einvoice_xml`

| Parameter | Type   | Required | Rules |
| --------- | ------ | -------- | ----- |
| `xml`     | string | yes      | Complete invoice XML, at most 1 MB as UTF-8. `<!DOCTYPE` / `<!ENTITY` are refused locally before anything is sent. |
| `profile` | string | no       | `auto` (default), `en16931-ubl`, `en16931-cii`, `xrechnung`, `zugferd`, `facturx`, `ksef`, `facturae`, `verifactu`. |

Live output for the synthetic `facturx-broken` sample:

```text
## INVALID e-invoice: FAIL · 40/100 · Factur-X 1.0 · EN 16931 (facturx, UN/CEFACT CII D16B)
Invoice FA-2026-0137 · issued 20260122 · payable 1318.20 EUR
Seller: Atelier Numérique Lumière SAS (Synthetic) → Buyer: Coopérative Exemple Bordeaux (Synthetic)
3 error(s), 0 warning(s), 22 check(s) passed.

Errors:
1. [IBAN-MOD97] BT-84: IBAN FR1420041010050500013M02607 is invalid: mod-97 checksum does not equal 1
   Expected: n/a | Actual: FR1420041010050500013M02607
   Location: PayeePartyCreditorFinancialAccount/IBANID
   Fix: Re-copy the IBAN from the bank statement. One wrong digit always breaks the checksum.
   Docs: https://einvoice.velagridlabs.com/rules/IBAN-MOD97
2. [BR-CO-15] BT-112: Total with VAT BT-112 (MonetarySummation/GrandTotalAmount) is 1318.20 but 1151.00 + 230.20 = 1381.20 (off by 63.00)
   Expected: 1381.20 | Actual: 1318.20
   ...
```

JSON shape (shortened): the API report unchanged, plus `requested_profile`, `web_validator_url`,
and `doc_url` / `fix` on each diagnostic.

```json
{
  "valid": false, "score": 40, "status": "FAIL",
  "detected_profile": "Factur-X 1.0 · EN 16931", "profile_key": "facturx", "format_family": "UN/CEFACT CII D16B",
  "checks_passed": 22,
  "errors": [{ "rule_id": "BR-CO-15", "severity": "error", "bt": "BT-112", "expected": "1381.20", "actual": "1318.20",
               "message": "...", "fix": "...", "doc_url": "https://einvoice.velagridlabs.com/rules/BR-CO-15" }],
  "warnings": [],
  "document": { "id": "FA-2026-0137", "issue_date": "20260122", "currency": "EUR", "payable": "1318.20" },
  "requested_profile": "auto",
  "web_validator_url": "https://einvoice.velagridlabs.com"
}
```

### `detect_einvoice_profile`

| Parameter       | Type    | Required | Rules |
| --------------- | ------- | -------- | ----- |
| `xml`           | string  | yes      | Same limits as above. |
| `verify_remote` | boolean | no       | Default `false`: detection runs locally and the XML never leaves your machine. `true` also asks the API's detector and reports whether it agrees. |

Detection reads the root element and namespace, the UBL `CustomizationID`, the CII
`GuidelineSpecifiedDocumentContextParameter/ID`, KSeF `KodFormularza`, Facturae `SchemaVersion` and
Veri\*factu record roots. A CII invoice with the bare `urn:cen.eu:en16931:2017` ID (the ZUGFeRD /
Factur-X EN 16931 profile) is classified by seller country, like the server: FR → `facturx`,
DE → `zugferd`, otherwise `en16931-cii`. The returned `profile_key` can be passed straight to
`validate_einvoice_xml`.

```text
## Detected: KSeF FA(2)/FA(3) · Poland (ksef) · confidence high
Syntax: KSeF FA(2) · Document: Faktura

Signals:
- Root element <Faktura>
- Root namespace http://crd.gov.pl/wzor/2023/06/29/12648/
- KodFormularza kodSystemowy = FA (2)
- WariantFormularza = 2

Mandate (PL): KSeF · Krajowy System e-Faktur (FA schema). ...
```

### `explain_einvoice_rule`

| Parameter  | Type    | Required | Rules |
| ---------- | ------- | -------- | ----- |
| `rule_id`  | string  | no       | A rule ID such as `BR-CO-15`, `IBAN-MOD97`, `XR-LEITWEG-01` (letters, digits, `-`, `_`; case-insensitive), or a family wildcard such as `KSEF-*`. Anything else, including `../`, is refused. With an exact ID the filters below are ignored. |
| `profile`  | string  | no       | Only rules that apply to this profile key. |
| `severity` | string  | no       | `error` or `warning`. |
| `query`    | string  | no       | Keywords (all must match) over rule ID, title, business term, trigger and fix, e.g. `"BT-10"`, `"VAT total"`. |
| `limit`    | integer | no       | 1-50, default 20. |

Every rule includes a documentation link `https://einvoice.velagridlabs.com/rules/{rule_id}`.

## Configuration

All variables are optional.

| Variable                    | Default | Meaning |
| --------------------------- | ------- | ------- |
| `EINVOICE_API_BASE_URL`     | `https://einvoice.velagridlabs.com/api/v1` | API base URL. Must be `https://`. Trailing slashes are removed. No credentials, query or fragment. |
| `EINVOICE_ALLOW_LOCAL_HTTP` | unset   | Set to `1` to allow `http://localhost` / `http://127.0.0.1` for local testing. Other `http://` hosts are always refused. |
| `EINVOICE_API_KEY`          | unset   | Sent as `X-API-Key` and never logged. The public API does not require a key today. |
| `EINVOICE_TIMEOUT_MS`       | `15000` | Request timeout, clamped to 1000-60000. |

## Security

- Invoice XML is size-checked (1 MB) and refused if it contains `<!DOCTYPE` or `<!ENTITY`, before
  local parsing or any request. Local detection never expands entities or loads external resources.
- Requests use `redirect: "manual"`: a redirect is reported as an error and never followed, so the
  API key and invoice cannot be forwarded to another host. Responses are capped at 5 MB.
- Text taken from invoices and API messages is flattened and Markdown-escaped in summaries, so a
  crafted invoice cannot inject headings, links or instructions into the agent's context.
- `validate_einvoice_xml` and `detect_einvoice_profile` with `verify_remote: true` send the invoice
  to the configured API. Use synthetic or redacted data where your policy requires it.

## Rate limits

The API limits requests per client IP. When you hit the limit the tool returns an error that
includes the `Retry-After` wait. This server does not retry on its own.

## Development

```bash
npm install        # also builds dist/
npm run typecheck
npm test           # offline unit tests (mocked HTTP + local servers)
npm run test:live  # builds, then drives the server over MCP stdio against the live API
npm run test:docker  # builds the image and checks it over `docker run -i`
```

## Glama MCP directory

You can look at `eu-einvoice-mcp` on [Glama](https://glama.ai/mcp/servers/velagridlabs/eu-einvoice-mcp) before installing it:

- Browse the three tools (`validate_einvoice_xml`, `detect_einvoice_profile`, `explain_einvoice_rule`) and the quality score
- Test the server online with the [Glama MCP Inspector](https://glama.ai/mcp/inspector)

## Links

- Web validator: <https://einvoice.velagridlabs.com>
- Rule catalog: <https://einvoice.velagridlabs.com/rules>
- API: <https://einvoice.velagridlabs.com/api/v1/health>

## License

MIT, VelaGrid Labs. See [LICENSE](LICENSE).
