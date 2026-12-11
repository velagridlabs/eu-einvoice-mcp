// Live end-to-end check: spawns the built server and talks to it over real MCP stdio,
// against the live API (or EINVOICE_API_BASE_URL). Run with `npm run test:live`.
// Not part of `npm test`, because it needs the network.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

// The transport passes only a safe default environment, so forward our settings explicitly.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith("EINVOICE_")));
const baseUrl = (process.env.EINVOICE_API_BASE_URL || "https://einvoice.velagridlabs.com/api/v1").replace(/\/+$/, "");
const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
const client = new Client({ name: "live-smoke", version: "1.0.0" });

const firstLines = (text, n) => text.split("\n").slice(0, n).join("\n");

async function sample(id) {
  const response = await fetch(`${baseUrl}/samples/${id}`, { redirect: "manual", signal: AbortSignal.timeout(15_000) });
  assert.equal(response.status, 200, `sample ${id}: HTTP ${response.status}`);
  const body = await response.json();
  assert.equal(typeof body.xml, "string");
  return body.xml;
}

async function call(name, args, { expectError = false } = {}) {
  const result = await client.callTool({ name, arguments: args });
  const shown = Object.fromEntries(Object.entries(args).map(([k, v]) => [k, k === "xml" ? `<${v.length} chars>` : v]));
  console.log(`\n=== ${name} ${JSON.stringify(shown)}`);
  console.log(firstLines(result.content[0].text, 16));
  assert.equal(Boolean(result.isError), expectError, `${name}: ${result.content[0].text}`);
  return result.structuredContent;
}

try {
  const [validXml, brokenXml, ksefXml] = await Promise.all([
    sample("xrechnung-valid"),
    sample("facturx-broken"),
    sample("ksef-broken"),
  ]);

  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [entry], env: { ...env, PATH: process.env.PATH ?? "" } }),
  );
  console.log("server:", JSON.stringify(client.getServerVersion()));

  const { tools } = await client.listTools();
  console.log("\n=== listTools");
  for (const tool of tools) {
    console.log(tool.name, Object.keys(tool.inputSchema.properties ?? {}).join(", "));
    assert.equal(tool.inputSchema.type, "object");
  }
  assert.deepEqual(tools.map((tool) => tool.name).sort(), [
    "detect_einvoice_profile",
    "explain_einvoice_rule",
    "validate_einvoice_xml",
  ]);

  const pass = await call("validate_einvoice_xml", { xml: validXml });
  assert.equal(pass.valid, true);
  assert.equal(pass.status, "PASS");
  assert.equal(pass.profile_key, "xrechnung");

  const fail = await call("validate_einvoice_xml", { xml: brokenXml, profile: "facturx" });
  assert.equal(fail.valid, false);
  assert.ok(fail.errors.some((error) => error.rule_id === "BR-CO-15" && error.doc_url && error.fix));

  const mismatch = await call("validate_einvoice_xml", { xml: validXml, profile: "ksef" });
  assert.ok(mismatch.errors.some((error) => error.rule_id === "PROFILE-01"));

  await call("validate_einvoice_xml", { xml: "<!DOCTYPE x><Invoice/>" }, { expectError: true });

  const local = await call("detect_einvoice_profile", { xml: ksefXml });
  assert.equal(local.local.profile_key, "ksef");
  assert.equal(local.remote, undefined);

  for (const xml of [validXml, brokenXml, ksefXml]) {
    const remote = await call("detect_einvoice_profile", { xml, verify_remote: true });
    assert.equal(remote.remote.error, undefined);
    assert.equal(remote.remote.agrees_with_local, true, `local ${remote.local.profile_key} vs server ${remote.remote.profile_key}`);
  }

  const rule = await call("explain_einvoice_rule", { rule_id: "BR-CO-15" });
  assert.equal(rule.rule.id, "BR-CO-15");
  assert.equal(rule.rule.doc_url, "https://einvoice.velagridlabs.com/rules/BR-CO-15");

  await call("explain_einvoice_rule", { rule_id: "NOPE-404" }, { expectError: true });
  await call("explain_einvoice_rule", { rule_id: "../health" }, { expectError: true });

  const search = await call("explain_einvoice_rule", { profile: "ksef", severity: "error", query: "NIP", limit: 5 });
  assert.ok(search.rules.length >= 1 && search.rules.length <= 5);
  assert.ok(search.rules.every((item) => item.severity === "error" && item.scopes.includes("KSeF FA(2)/FA(3)")));

  const family = await call("explain_einvoice_rule", { rule_id: "KSEF-*" });
  assert.ok(family.rules.length >= 1 && family.rules.every((item) => item.id.startsWith("KSEF-")));

  console.log("\nLIVE SMOKE TEST PASSED");
} finally {
  await client.close();
}
