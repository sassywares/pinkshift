import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import pinkshift, { createRoutingHost } from "../src/index.js";

const pin = (provider: string) => ({ kind: "pin" as const, pin: { provider, model: "model" } });

test("child preparation rechecks parent enrollment and both project restrictions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pinkshift-live-"));
  const parent = join(dir, "parent"), child = join(dir, "child"), agent = join(dir, "agent");
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agent;
  const host = createRoutingHost({}, dir);
  const config = (cwd: string, providers: string[]) => {
    mkdirSync(join(cwd, ".pi"), { recursive: true });
    writeFileSync(join(cwd, ".pi", "pinkshift.json"), JSON.stringify({ providers }));
  };
  const enroll = (providers: string[]) => {
    mkdirSync(join(agent, "pinkshift"), { recursive: true });
    writeFileSync(join(agent, "pinkshift", "config.json"), JSON.stringify({ providers }));
  };
  try {
    enroll(["a", "b"]);
    const models = ["a", "b"].map(provider => ({ provider, id: "model", api: "fake", input: ["text"], contextWindow: 100000, maxTokens: 1000, cost: { input: 0, output: 0 }, reasoning: false }));
    const registry = { getAll: () => models, getAvailable: () => models, hasConfiguredAuth: () => true, getAvailableOfType: async () => [] };
    const handlers = new Map<string, Function>(), routes = new Map<string, Function>();
    pinkshift({ on: (n: string, f: Function) => handlers.set(n, f), registerCommand: () => {}, registerVirtualModel: (m: any) => routes.set(m.id, m.route) } as never, host);
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    await routes.get("general")!({ messages: [{ role: "user", content: "hello" }], reason: "direct", thinkingLevel: "off" }, { cwd: parent, modelRegistry: registry });
    enroll(["a"]);
    expect(() => host.prepareChild(pin("b"), ["a", "b"], child)).toThrow("conflicts");
    enroll(["a", "b"]);
    config(parent, ["a"]);
    expect(() => host.prepareChild(pin("b"), ["a", "b"], child)).toThrow("conflicts");
    config(parent, ["a", "b"]);
    config(child, ["b"]);
    expect(() => host.prepareChild(pin("a"), ["a", "b"], child)).toThrow("conflicts");
    const prepared = host.prepareChild({ kind: "auto" }, ["a", "b"], child);
    expect(prepared.context.providers).toEqual(["b"]);
    prepared.release();
  } finally {
    host.close();
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = old;
    rmSync(dir, { recursive: true, force: true });
  }
});
