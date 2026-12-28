import { test, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pinkshift, { createRoutingHost } from "../src/index.ts";

test("concurrent oversized routes never discover or dispatch an unbounded classifier", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pinkshift-classifier-"));
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  const host = createRoutingHost({}, dir);
  try {
    const handlers = new Map<string, Function>();
    const routes = new Map<string, Function>();
    const model = { provider: "fake", id: "model", api: "fake", input: ["text"], contextWindow: 10000000, maxTokens: 1000, cost: { input: 0, output: 0 }, reasoning: true };
    let discoveries = 0;
    let calls = 0;
    const registry = { getAll: () => [model], hasConfiguredAuth: () => true,
      getAvailableOfType: async () => { discoveries++; return [{ provider: "fake", cost: { input: 0, output: 0 } }]; },
      classify: async () => { calls++; throw new Error("must not dispatch"); } };
    pinkshift({ on: (name: string, fn: Function) => handlers.set(name, fn), registerCommand: () => {}, registerVirtualModel: (entry: any) => routes.set(entry.provider, entry.route) } as never, host);
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => routes.get("fake")!(
      { messages: [{ role: "user", content: `Consider multiple approaches ${i} ${"x".repeat(100000)}` }], reason: "direct", thinkingLevel: "off" },
      { cwd: dir, modelRegistry: registry },
    )));
    expect(results).toHaveLength(20);
    expect(results.every(result => result.model === model)).toBe(true);
    expect(discoveries).toBe(0);
    expect(calls).toBe(0);
  } finally {
    host.close();
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = old;
    rmSync(dir, { recursive: true, force: true });
  }
});
