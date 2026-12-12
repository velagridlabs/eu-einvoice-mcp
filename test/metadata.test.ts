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
  for (const { registryType } of JSON.parse(text("server.json")).packages) assert.equal(registryType, "oci");
  assert.doesNotMatch(text("server.json") + text("README.md"), /registry\.npmjs\.org|npmjs\.com|npx -y eu-einvoice-mcp/);
  assert.match(text("README.md"), /npx -y github:velagridlabs\/eu-einvoice-mcp/);
});

test("the OCI image matches in server.json, Dockerfile, README and package-lock.json", () => {
  const server = JSON.parse(text("server.json"));
  const pkg = JSON.parse(text("package.json"));
  const image = `ghcr.io/velagridlabs/${pkg.name}`;
  assert.equal(JSON.parse(text("package-lock.json")).version, pkg.version);

  // The registry rejects OCI packages that carry a separate version or registryBaseUrl.
  const [oci] = server.packages;
  assert.equal(oci.identifier, `${image}:${pkg.version}`);
  assert.equal(oci.version, undefined);
  assert.equal(oci.registryBaseUrl, undefined);

  const label = /io\.modelcontextprotocol\.server\.name="([^"]+)"/.exec(text("Dockerfile"));
  assert.equal(label?.[1], server.name);

  const documented = text("README.md").match(new RegExp(`${image}:[\\w.-]+`, "g")) ?? [];
  assert.ok(documented.length > 0, "README documents the image");
  assert.deepEqual([...new Set(documented)], [`${image}:${pkg.version}`]);
});

test("README covers FA(2) and FA(3) and keeps the Public Beta notice", () => {
  assert.match(text("README.md"), /KSeF FA\(2\) and FA\(3\)/);
  assert.match(text("README.md"), /\*\*Public Beta:\*\*/);
});
