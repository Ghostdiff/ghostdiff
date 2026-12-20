import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import server from "./server.js";

let client: Client;

afterEach(async () => {
  await server.close();
  await client.close();
});

async function connect() {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: "test", version: "1.0" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

describe("MCP server", () => {
  it("lists ghostdiff_run and ghostdiff_explain tools", async () => {
    const c = await connect();
    const { tools } = await c.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(["ghostdiff_explain", "ghostdiff_run"]);
  });

  it("ghostdiff_explain returns clean for empty report", async () => {
    const c = await connect();
    const result = await c.callTool({ name: "ghostdiff_explain", arguments: { report: "" } });
    const content = result.content as Array<{ type: string; text: string }>;
    expect(content?.[0]?.text).toContain("looks clean");
  });

  it("ghostdiff_explain flags network findings", async () => {
    const c = await connect();
    const result = await c.callTool({
      name: "ghostdiff_explain",
      arguments: { report: "New network host: evil.example.com" },
    });
    const content = result.content as Array<{ type: string; text: string }>;
    expect(content?.[0]?.text).toContain("New network access");
  });

  it("ghostdiff_explain flags untested code", async () => {
    const c = await connect();
    const result = await c.callTool({
      name: "ghostdiff_explain",
      arguments: { report: "fetch() added in src/api.ts:5 is not exercised by tests" },
    });
    const content = result.content as Array<{ type: string; text: string }>;
    expect(content?.[0]?.text).toContain("Untested code");
  });

  it("ghostdiff_explain flags young dependencies", async () => {
    const c = await connect();
    const result = await c.callTool({
      name: "ghostdiff_explain",
      arguments: { report: "New dependency evil-pkg, 2 days old, has install scripts" },
    });
    const content = result.content as Array<{ type: string; text: string }>;
    expect(content?.[0]?.text).toContain("published recently");
    expect(content?.[0]?.text).toContain("install scripts");
  });
});
