import { test, expect } from "bun:test";
import { mkdirSync, mkdtempSync, existsSync, rmSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pinkshift, { createRoutingHost, routingCaps as CAPS } from "../src/index.ts";
import { DELEGATION_ENV } from "../src/delegation.ts";

const scratch = "/tmp/sassywares/scratch";

test("disposable Usage consumer renders one physical Auto label and clears on manual selection", async () => {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, "usage-"));
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  const host = createRoutingHost({}, dir);
  try {
    const handlers = new Map<string, Function>();
    const commands = new Map<string, Function>();
    const routes = new Map<string, Function>();
    const model = { provider: "fake", id: "reasoner", api: "fake", input: ["text"], contextWindow: 100000, maxTokens: 1000, cost: { input: 0, output: 0 }, reasoning: true };
    const excluded = { ...model, id: "tiny", contextWindow: 1000 };
    const registry = { getAll: () => [model, excluded], getAvailable: () => [model, excluded], hasConfiguredAuth: () => true, getAvailableOfType: async () => [] };
    const notifications: string[] = [];
    let label = "standard";
    const events = { emit: (name: string, selection: any) => {
      expect(name).toBe("pinkshift:selection");
      label = selection ? `auto (${selection.provider}/${selection.model}) • ${selection.thinkingLevel}` : "standard";
    } };
    pinkshift({ events, on: (name: string, handler: Function) => handlers.set(name, handler), registerCommand: (name: string, command: any) => commands.set(name, command.handler), registerVirtualModel: (entry: any) => routes.set(entry.id, entry.route) } as never, host);
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const command = commands.get("pinkshift")!;
    let enrollmentOpened = 0;
    const context = { mode: "tui", hasUI: true, modelRegistry: registry, ui: {
      notify: (message: string) => notifications.push(message),
      custom: async () => { enrollmentOpened++; return undefined; },
    } };
    await command("explain", context);
    expect(notifications.pop()).toContain("No Pinkshift route");
    const result = await routes.get("fake")!({ messages: [{ role: "user", content: "Solve this reasoning task" }], reason: "direct", thinkingLevel: "high" }, { cwd: dir, modelRegistry: registry });
    expect(result.model).toBe(model);
    expect(label).toBe("auto (fake/reasoner) • high");
    expect(label.match(/auto/g)).toHaveLength(1);
    expect(notifications).toEqual([]);
    await command("", context);
    await command("enroll", context);
    expect(enrollmentOpened).toBe(2);
    expect(notifications).toEqual([]);
    await command("unknown", context);
    expect(notifications.pop()).toContain("Use /pinkshift");
    expect(enrollmentOpened).toBe(2);
    await command("explain", context);
    expect(notifications[0]).toContain("Selected fake/reasoner");
    expect(notifications[0]).toContain("tiny (context fit)");
    expect(notifications[0]).toContain("Classifier overhead:");
    await handlers.get("model_select")!({ model }, { modelRegistry: registry });
    expect(label).toBe("standard");
    await command("explain", context);
    expect(notifications.at(-1)).toContain("No Pinkshift route");
  } finally {
    host.close();
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = old;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("real routes share a root budget, narrow scope, reject pins, and defer cleanup for children", async () => {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, "p5-"));
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  try {
    const host = createRoutingHost({}, dir);
    const handlers = new Map<string, Function>();
    const routes = new Map<string, Function>();
    const a = { provider: "a", id: "small", api: "fake", input: ["text"], contextWindow: 100000, maxTokens: 1000, cost: { input: 0, output: 0 }, reasoning: false };
    const imageModel = { ...a, id: "image", input: ["text", "image"] };
    const b = { ...a, provider: "b" };
    let calls = 0;
    const registry = { getAll: () => [a, imageModel, b], getAvailable: () => [a, imageModel, b], hasConfiguredAuth: () => true,
      getAvailableOfType: async (_: string, p: string) => [{ provider: p, cost: { input: 1, output: 1 } }],
      classify: async () => { calls++; return { stopReason: "stop", answers: { difficulty: { type: "choice", choice: "simple" } }, usage: { cost: { total: 0.0001 } } }; } };
    pinkshift({ on: (n: string, f: Function) => handlers.set(n, f), registerCommand: () => {}, registerVirtualModel: (m: any) => routes.set(m.id, m.route) } as never, host);
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const request = (i: number) => ({ messages: [{ role: "user", content: `Consider several alternative approaches for task number ${i}` }], reason: "direct", thinkingLevel: "off" });
    await routes.get("a")!(request(0), { cwd: dir, modelRegistry: registry });
    expect(() => host.prepareChild({ kind: "pin", pin: { provider: "b", model: "small" } })).toThrow("conflicts");
    // A failed launch releases its lease; the other leases represent running jobs.
    const failed = host.prepareChild({ kind: "auto" });
    try { throw new Error("synthetic launch failure"); } catch { failed.release(); }
    const children = Array.from({ length: 20 }, () => host.prepareChild({ kind: "auto" }, ["a", "b"]));
    expect(children[0].context.providers).toEqual(["a"]);
    const handle = JSON.parse(children[0].context.budgetHandle);
    const results = await Promise.all(children.map(async (child, i) => {
      const childHost = createRoutingHost(child.env, dir);
      const childHandlers = new Map<string, Function>();
      const childRoutes = new Map<string, Function>();
      pinkshift({ on: (n: string, f: Function) => childHandlers.set(n, f), registerCommand: () => {}, registerVirtualModel: (m: any) => childRoutes.set(m.id, m.route) } as never, childHost);
      try {
        await childHandlers.get("session_start")!({}, { modelRegistry: registry });
        await expect(childRoutes.get("b")!(request(i), { cwd: dir, modelRegistry: registry })).rejects.toThrow("delegated");
        const input = request(i + 1);
        if (i % 2) input.messages[0].content = [{ type: "text", text: `Image task ${i}` }, { type: "image", data: "fake", mimeType: "image/png" }] as any;
        return (await childRoutes.get("a")!(input, { cwd: join(dir, `child-${i}`), modelRegistry: registry })).model;
      } finally { childHost.close(); }
    }));
    expect(results).toHaveLength(20);
    expect(new Set(results.map(model => model.id))).toEqual(new Set(["small", "image"]));
    expect(results.every(model => model.provider === "a")).toBe(true);
    expect(calls).toBe(CAPS.calls);
    host.close();
    expect(existsSync(handle.directory)).toBe(true);
    for (const child of children.slice(0, -1)) child.release();
    expect(existsSync(handle.directory)).toBe(true); // final background child still running
    children.at(-1)!.release();
    expect(existsSync(handle.directory)).toBe(false);
    expect(() => createRoutingHost({ [DELEGATION_ENV]: "broken" }, dir)).toThrow();
  } finally { if (old === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = old; rmSync(dir, { recursive: true, force: true }); }
});

test("root workload fixes one inherited pool independently of fan-out", () => {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, "workload-"));
  const host = createRoutingHost({}, dir);
  try {
    const prompt = Array.from({ length: 12 }, (_, i) => `${i + 1}. implement a step`).join("\n");
    const handle = host.budget(prompt)!;
    host.setScope(["a"], dir, false);
    const children = Array.from({ length: 40 }, () => host.prepareChild({ kind: "auto" }));
    expect(JSON.parse(readFileSync(join(handle.directory, "state.json"), "utf8")).limits).toEqual({ calls: 12, costNanos: 24_000_000, latencyMs: 9600 });
    for (const child of children) {
      expect(JSON.parse(child.context.budgetHandle)).toEqual(handle);
      child.release();
    }
    expect(host.budget("x".repeat(15000))).toEqual(handle);
  } finally { host.close(); rmSync(dir, { recursive: true, force: true }); }
});
