import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { type TestContext, test } from "node:test";

import {
  ConfigError,
  DEFAULT_BASE_URL,
  EInvoiceApiError,
  EInvoiceClient,
  MAX_RESPONSE_BYTES,
  RULE_CACHE_TTL_MS,
  USER_AGENT,
  VERSION,
  loadConfig,
  parseBaseUrl,
} from "../src/client.js";
import { BASE, CONFIG, apiRoutes, catalogFixture, failResult, json, mockFetch, passResult } from "./helpers.js";

test("base URL allows https, and local http only when explicitly permitted", () => {
  assert.equal(parseBaseUrl("https://einvoice.velagridlabs.com/api/v1"), BASE);
  assert.equal(parseBaseUrl("https://einvoice.velagridlabs.com/api/v1///"), BASE);
  assert.equal(parseBaseUrl(" https://example.com/proxy/ "), "https://example.com/proxy");
  assert.equal(parseBaseUrl("http://127.0.0.1:8000/api/v1/", true), "http://127.0.0.1:8000/api/v1");
  assert.equal(parseBaseUrl("http://localhost:8000", true), "http://localhost:8000");
  assert.throws(() => parseBaseUrl("http://127.0.0.1:8000"), /EINVOICE_ALLOW_LOCAL_HTTP/);
  assert.throws(() => parseBaseUrl("http://localhost:8000"), ConfigError);
});

test("base URL rejects unsafe values, even with local http permitted", () => {
  for (const bad of [
    "file:///etc/passwd",
    "ftp://einvoice.velagridlabs.com",
    "javascript:alert(1)",
    "data:text/plain,x",
    "http://einvoice.velagridlabs.com/api/v1",
    "http://evil.com",
    "http://localhost.evil.com",
    "http://127.0.0.1.evil.com",
    "http://localhost@evil.com",
    "http://0.0.0.0",
    "http://10.0.0.1",
    "https://user:secret@einvoice.velagridlabs.com",
    "https://einvoice.velagridlabs.com/api/v1?x=1",
    "https://einvoice.velagridlabs.com/api/v1#x",
    "not a url",
  ]) {
    assert.throws(() => parseBaseUrl(bad, true), ConfigError, bad);
  }
  assert.throws(
    () => parseBaseUrl("https://user:hunter2@einvoice.velagridlabs.com"),
    (error: Error) => !error.message.includes("hunter2"),
  );
});

test("configuration defaults, env overrides and timeout bounds", () => {
  assert.equal(DEFAULT_BASE_URL, "https://einvoice.velagridlabs.com/api/v1");
  assert.deepEqual(loadConfig({}), { baseUrl: BASE, apiKey: undefined, timeoutMs: 15000 });
  assert.equal(loadConfig({ EINVOICE_API_BASE_URL: "https://proxy.example/v1/" }).baseUrl, "https://proxy.example/v1");
  assert.equal(
    loadConfig({ EINVOICE_API_BASE_URL: "http://127.0.0.1:9/api/v1", EINVOICE_ALLOW_LOCAL_HTTP: "1" }).baseUrl,
    "http://127.0.0.1:9/api/v1",
  );
  assert.throws(() => loadConfig({ EINVOICE_API_BASE_URL: "http://127.0.0.1:9", EINVOICE_ALLOW_LOCAL_HTTP: "0" }), ConfigError);
  assert.throws(() => loadConfig({ EINVOICE_API_BASE_URL: "http://evil.com", EINVOICE_ALLOW_LOCAL_HTTP: "1" }), ConfigError);
  const timeout = (value: string) => loadConfig({ EINVOICE_TIMEOUT_MS: value }).timeoutMs;
  assert.equal(timeout("5000"), 5000);
  assert.equal(timeout("1"), 1000);
  assert.equal(timeout("999999"), 60000);
  assert.equal(timeout("abc"), 15000);
});

test("a malformed API key is rejected without being echoed", () => {
  assert.throws(
    () => loadConfig({ EINVOICE_API_KEY: "sekret\nX-Evil: 1" }),
    (error: Error) => error instanceof ConfigError && !error.message.includes("sekret"),
  );
});

test("validate posts JSON with headers, redirect manual and a timeout signal", async () => {
  const { impl, calls } = mockFetch(() => json(passResult()));
  const result = await new EInvoiceClient(CONFIG, impl).validate("<Invoice/>", "xrechnung");
  assert.equal(result.status, "PASS");
  const call = calls[0];
  assert.equal(call?.url, `${BASE}/validate`);
  assert.equal(call?.init.method, "POST");
  assert.equal(call?.init.redirect, "manual");
  assert.ok(call?.init.signal instanceof AbortSignal);
  assert.deepEqual(JSON.parse(String(call?.init.body)), { xml: "<Invoice/>", profile: "xrechnung" });
  const headers = call?.init.headers as Record<string, string>;
  assert.equal(headers["Content-Type"], "application/json");
  assert.equal(headers.Accept, "application/json");
  assert.equal(headers["User-Agent"], USER_AGENT);
  assert.equal(headers["X-API-Key"], undefined);
});

test("API key is sent as X-API-Key and never appears in errors", async () => {
  const { impl, calls } = mockFetch(() => json({ detail: "denied" }, 403));
  const config = loadConfig({ EINVOICE_API_KEY: "ei_test_key" });
  await assert.rejects(
    new EInvoiceClient(config, impl).validate("<a/>"),
    (error: Error) => error instanceof EInvoiceApiError && error.kind === "unauthorized" && !error.message.includes("ei_test_key"),
  );
  assert.equal((calls[0]?.init.headers as Record<string, string>)["X-API-Key"], "ei_test_key");
});

test("invoice-level rejections (HTTP 400/422 with a report) are returned as results", async () => {
  for (const status of [400, 422]) {
    const body = { ...failResult(), score: 0, errors: [{ rule_id: "XML-SEC-01", severity: "error" }] };
    const result = await new EInvoiceClient(CONFIG, mockFetch(() => json(body, status)).impl).validate("<a/>");
    assert.equal(result.errors[0]?.rule_id, "XML-SEC-01");
  }
});

async function failure(
  response: () => Response | Promise<Response>,
  run: (c: EInvoiceClient) => Promise<unknown> = (c) => c.validate("<a/>"),
) {
  try {
    await run(new EInvoiceClient(CONFIG, mockFetch(response).impl));
  } catch (error) {
    assert.ok(error instanceof EInvoiceApiError);
    return error;
  }
  return assert.fail("expected the request to fail");
}

test("request errors without a report map to validation errors", async () => {
  const missing = await failure(() =>
    json({ valid: false, status: "FAIL", summary: "JSON body must contain a non-empty string field 'xml'.", detail: "JSON body must contain a non-empty string field 'xml'.", errors: [] }, 422),
  );
  assert.equal(missing.kind, "validation");
  assert.ok(missing.message.includes("non-empty string field"));
  const list = await failure(() => json({ detail: [{ msg: "Field required" }] }, 422));
  assert.ok(list.message.includes("Field required"));
});

test("maps 404, 413, 429 and 5xx", async () => {
  assert.match((await failure(() => json({ detail: "Not Found" }, 404))).message, /EINVOICE_API_BASE_URL/);
  assert.equal((await failure(() => json({}, 413))).kind, "too_large");
  const limited = await failure(() => json({}, 429, { "retry-after": "42" }));
  assert.equal(limited.kind, "rate_limited");
  assert.equal(limited.retryAfterSeconds, 42);
  assert.ok(limited.message.includes("Wait 42 second(s)"));
  assert.ok((await failure(() => json({}, 429))).message.includes("about a minute"));
  for (const status of [500, 502, 503]) {
    const error = await failure(() => json({ detail: "Traceback (most recent call last): secret" }, status));
    assert.equal(error.kind, "upstream");
    assert.ok(!error.message.includes("Traceback"));
  }
});

test("does not follow redirects and does not leak the Location", async () => {
  for (const status of [301, 302, 307, 308]) {
    const error = await failure(() => new Response(null, { status, headers: { location: "https://evil.example/steal" } }));
    assert.equal(error.kind, "redirect");
    assert.equal(error.status, status);
    assert.ok(!error.message.includes("evil.example"));
  }
});

test("rejects invalid JSON and unexpected shapes", async () => {
  assert.equal((await failure(() => new Response("<html>challenge</html>", { status: 200 }))).kind, "invalid_response");
  assert.equal((await failure(() => json({ hello: "world" }))).kind, "invalid_response");
  assert.equal((await failure(() => json(null))).kind, "invalid_response");
  assert.equal((await failure(() => json({ rules: [{ nope: 1 }] }), (c) => c.listRules())).kind, "invalid_response");
  assert.equal((await failure(() => json({ id: 5 }), (c) => c.getRule("BR-01"))).kind, "invalid_response");
});

test("rejects oversized responses, declared or streamed", async () => {
  const declared = await failure(() => new Response("{}", { headers: { "content-length": String(MAX_RESPONSE_BYTES + 1) } }));
  assert.ok(declared.message.includes("size limit"));
  const streamed = await failure(() => new Response(new Uint8Array(MAX_RESPONSE_BYTES + 1)));
  assert.ok(streamed.message.includes("size limit"));
});

test("maps network failures without echoing the cause", async () => {
  const error = await failure(async () => {
    throw new TypeError("fetch failed: getaddrinfo ENOTFOUND internal-host.corp");
  });
  assert.equal(error.kind, "network");
  assert.ok(!error.message.includes("internal-host"));
});

test("getRule encodes the ID and maps 404 to not_found", async () => {
  const { impl, calls } = mockFetch(apiRoutes());
  const client = new EInvoiceClient(CONFIG, impl);
  assert.equal((await client.getRule("BR-CO-15")).id, "BR-CO-15");
  assert.equal(calls[0]?.url, `${BASE}/rules/BR-CO-15`);
  await assert.rejects(client.getRule("NOPE-1"), (error: Error) => error instanceof EInvoiceApiError && error.kind === "not_found" && /Unknown rule 'NOPE-1'/.test(error.message));
});

test("listRules caches the catalog for an hour", async () => {
  let now = 1_000;
  const { impl, calls } = mockFetch(() => json(catalogFixture()));
  const client = new EInvoiceClient(CONFIG, impl, () => now);
  await client.listRules();
  await client.listRules();
  assert.equal(calls.length, 1);
  now += RULE_CACHE_TTL_MS;
  await client.listRules();
  assert.equal(calls.length, 2);
});

/** Local server, so real fetch, redirect and AbortSignal behaviour is exercised offline. */
async function localServer(t: TestContext, handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

test("real fetch: a redirect is not followed, so X-API-Key never reaches the target", async (t) => {
  let targetHits = 0;
  const target = await localServer(t, (_request, response) => {
    targetHits++;
    response.end(JSON.stringify(passResult()));
  });
  const origin = await localServer(t, (_request, response) => {
    response.writeHead(307, { location: `${target}/validate` });
    response.end();
  });
  const client = new EInvoiceClient({ baseUrl: origin, apiKey: "ei_secret", timeoutMs: 2000 });
  await assert.rejects(client.validate("<a/>"), { kind: "redirect" });
  assert.equal(targetHits, 0);
});

test("real fetch: times out when headers never arrive", async (t) => {
  const baseUrl = await localServer(t, () => {});
  await assert.rejects(new EInvoiceClient({ baseUrl, timeoutMs: 100 }).validate("<a/>"), { kind: "timeout" });
});

test("real fetch: times out when the body stalls", async (t) => {
  const baseUrl = await localServer(t, (_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.write('{"valid":');
  });
  await assert.rejects(new EInvoiceClient({ baseUrl, timeoutMs: 200 }).listRules(), { kind: "timeout" });
});

test("real fetch: works end to end against a local server", async (t) => {
  const baseUrl = await localServer(t, (request, response) => {
    assert.equal(request.url, "/api/v1/rules/BR-CO-15");
    response.end(JSON.stringify(catalogFixture().rules[1]));
  });
  const client = new EInvoiceClient(loadConfig({ EINVOICE_API_BASE_URL: `${baseUrl}/api/v1/`, EINVOICE_ALLOW_LOCAL_HTTP: "true" }));
  assert.equal((await client.getRule("BR-CO-15")).id, "BR-CO-15");
});

test("version and names match package.json and server.json", () => {
  const read = (name: string) => JSON.parse(readFileSync(new URL(`../../${name}`, import.meta.url), "utf8"));
  const pkg = read("package.json");
  const manifest = read("server.json");
  assert.equal(pkg.version, VERSION);
  assert.equal(manifest.version, VERSION);
  assert.equal(manifest.packages[0].version, VERSION);
  assert.equal(manifest.packages[0].identifier, pkg.name);
  assert.equal(manifest.name, pkg.mcpName);
  assert.equal(manifest.name, "io.github.velagridlabs/eu-einvoice-mcp");
  assert.equal(pkg.bin["eu-einvoice-mcp"], "./dist/index.js");
});
