import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const text = (name: string): string => readFileSync(new URL(`../../${name}`, import.meta.url), "utf8");

test("server.json and package.json describe the same server", () => {
  const server = JSON.parse(text("server.json"));
  const pkg = JSON.parse(text("package.json"));
  assert.equal(server.name, pkg.mcpName);
  assert.equal(server.version, pkg.version);
  assert.ok(server.description.length <= 100, "MCP registry limit");
  assert.match(server.description, /KSeF FA\(2\)\/\(3\)/);
  assert.match(pkg.description, /KSeF FA\(2\) and FA\(3\)/);
});

test("nothing points to an npm package that does not exist", () => {
  assert.equal(JSON.parse(text("server.json")).packages, undefined);
  assert.doesNotMatch(text("server.json") + text("README.md"), /registry\.npmjs\.org|npmjs\.com|npx -y eu-einvoice-mcp/);
  assert.match(text("README.md"), /npx -y github:velagridlabs\/eu-einvoice-mcp/);
});

test("README covers FA(2) and FA(3) and keeps the Public Beta notice", () => {
  assert.match(text("README.md"), /KSeF FA\(2\) and FA\(3\)/);
  assert.match(text("README.md"), /\*\*Public Beta:\*\*/);
});
