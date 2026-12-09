#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { ConfigError, EInvoiceClient, loadConfig } from "./client.js";
import { createServer } from "./server.js";

async function main(): Promise<void> {
  const server = createServer(new EInvoiceClient(loadConfig()));
  await server.connect(new StdioServerTransport());
}

main().catch((error: unknown) => {
  console.error(
    "eu-einvoice-mcp failed to start:",
    error instanceof ConfigError ? error.message : error instanceof Error ? error.name : "unknown error",
  );
  process.exit(1);
});
