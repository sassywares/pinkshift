import { isolatedHome } from "./isolated-home.ts";
isolatedHome();
import { test, expect } from "bun:test";
import { mkdirSync, mkdtempSync, existsSync, rmSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pinkshift, { createRoutingHost, routingCaps as CAPS } from "../src/index.ts";
import { DELEGATION_ENV } from "../src/delegation.ts";

const scratch = "/tmp/sassywares/scratch";

test("publishes scoped physical selections and effective thinking quietly, clearing on switches and resets", async () => {
  mkdirSync(scratch, { recursive: true });
  const dir = mkdtempSync(join(scratch, "usage-"));
  const old = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  const host = createRoutingHost({}, dir);
  try {
    const handlers = new Map<string, Function>();
    const commands = new Map<string, Function>();
    const routes = new Map<string, Function>();
    mkdirSync(join(dir, "pinkshift"));
    writeFileSync(join(dir, "pinkshift", "config.json"), JSON.stringify({ providers: ["openai-codex"] }));
    const model = { provider: "openai-codex", id: "gpt-6.3-astra", api: "fake", input: ["text"], contextWindow: 100000, maxTokens: 1000, cost: { input: 0, output: 0 }, reasoning: true };
    const excluded = { ...model, id: "tiny", contextWindow: 1000 };
    const deepseek = { ...model, provider: "deepseek", id: "deepseek-flash", thinkingLevelMap: { high: null } };
    const catalog = [model, excluded, deepseek];
    const registry = { getAll: () => catalog, getAvailable: () => catalog, hasConfiguredAuth: () => true, getAvailableOfType: async () => [] };
    const notifications: string[] = [];
    const selections: unknown[] = [];
    const events = { emit: (name: string, selection: unknown) => {
      if (name === "pinkshift:selection") selections.push(selection);
    } };
    pinkshift({ events, on: (name: string, handler: Function) => handlers.set(name, handler), registerCommand: (name: string, command: any) => commands.set(name, command.handler), registerVirtualModel: (entry: any) => routes.set(entry.id, entry.route), unregisterVirtualModel: () => routes.clear() } as never, host);
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const command = commands.get("pinkshift")!;
    let enrollmentOpened = 0;
    const context = { mode: "tui", hasUI: true, modelRegistry: registry, ui: {
      notify: (message: string) => notifications.push(message),
      custom: async () => { enrollmentOpened++; return undefined; },
    } };
    const expectNoExplanation = async () => {
      for (const args of ["explain", "explain full"]) {
        await command(args, context);
        expect(notifications.pop()).toBe("No Pinkshift route to explain yet.");
      }
    };
    await expectNoExplanation();
    const virtual = (id: string) => ({ provider: "sassywares", id, api: "pi-virtual" });
    const route = (id: string) => routes.get(id)!({
      model: virtual(id), messages: [{ role: "user", content: "Solve this reasoning task" }], reason: "direct", thinkingLevel: "high",
    }, { cwd: dir, modelRegistry: registry });
    expect(await route("pinkshift")).toEqual({ model, thinkingLevel: "high" });
    expect(selections).toEqual([{
      scope: "general", virtualProvider: "sassywares", virtualModel: "pinkshift",
      provider: "openai-codex", model: "gpt-6.3-astra", thinkingLevel: "high",
    }]);
    expect(notifications).toEqual([]);
    await command("", context);
    await command("enroll", context);
    expect(enrollmentOpened).toBe(2);
    expect(notifications).toEqual([]);
    await command("unknown", context);
    expect(notifications.pop()).toContain("/pinkshift feedback good|bad");
    for (const args of ["explain more", "explain full extra"]) {
      await command(args, context);
      expect(notifications.pop()).toContain("/pinkshift explain [full]");
    }
    // Assert content at the fixed RPC width; explanation.test.ts covers TUI wrapping.
    const explainContext = { ...context, mode: "rpc" };
    await command("explain", explainContext);
    const summary = notifications.pop()!;
    expect(summary).toContain("1 eligible · 2 excluded");
    expect(summary).not.toMatch(/tiny|deepseek|Classifier overhead|\x1b/);
    await command(" explain   full ", explainContext);
    const full = notifications.pop()!;
    for (const view of [summary, full]) {
      expect(view).toMatch(/Model +gpt-6.3-astra\nProvider +openai-codex\nThinking +high/);
      expect(view).not.toContain("Solve this reasoning task");
    }
    expect(full).toContain("openai-codex/tiny (context fit)");
    expect(full).toContain("deepseek/deepseek-flash (outside provider scope)");
    expect(full).toContain("Classifier overhead");
    expect(enrollmentOpened).toBe(2);
    expect(selections).toHaveLength(1);
    selections.length = 0;
    await handlers.get("model_select")!({ model: virtual("pinkshift-deepseek") }, context);
    expect(selections.splice(0)).toEqual([null]);
    for (const reset of ["model_select", "thinking_level_select", "session_tree", "session_shutdown"]) {
      expect(await route("pinkshift-deepseek")).toEqual({ model: deepseek, thinkingLevel: "medium" });
      expect(selections.splice(0)).toEqual([{
        scope: "provider", virtualProvider: "sassywares", virtualModel: "pinkshift-deepseek",
        provider: "deepseek", model: "deepseek-flash", thinkingLevel: "medium",
      }]);
      await command("explain", explainContext);
      expect(notifications.pop()).toMatch(/Model +deepseek-flash\nProvider +deepseek\nThinking +medium/);
      const pending = route("pinkshift-deepseek");
      await handlers.get(reset)!(reset === "model_select" ? { model } : {}, context);
      await pending;
      expect(selections.splice(0)).toEqual([null]);
      expect(notifications).toEqual([]);
      await expectNoExplanation();
      if (reset === "model_select") await handlers.get(reset)!({ model: virtual("pinkshift-deepseek") }, context);
    }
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
    const imageModel = { ...a, id: "image", input: ["text", "image"], contextWindow: 90000 };
    const b = { ...a, provider: "b" };
    let calls = 0;
    const registry = { getAll: () => [a, imageModel, b], getAvailable: () => [a, imageModel, b], hasConfiguredAuth: () => true,
      getAvailableOfType: async (_: string, p: string) => [{ provider: p, cost: { input: 1, output: 1 } }],
      classify: async () => { calls++; return { stopReason: "stop", answers: { difficulty: { type: "choice", choice: "simple" } }, usage: { cost: { total: 0.0001 } } }; } };
    pinkshift({ on: (n: string, f: Function) => handlers.set(n, f), registerCommand: () => {}, registerVirtualModel: (m: any) => routes.set(m.id, m.route) } as never, host);
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const request = (i: number) => ({ messages: [{ role: "user", content: `Consider several alternative approaches for task number ${i}` }], reason: "direct", thinkingLevel: "off" });
    await routes.get("pinkshift-a")!(request(0), { cwd: dir, modelRegistry: registry });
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
        await expect(childRoutes.get("pinkshift-b")!(request(i), { cwd: dir, modelRegistry: registry })).rejects.toThrow("delegated");
        const input = request(i + 1);
        if (i % 2) input.messages[0].content = [{ type: "text", text: `Image task ${i}` }, { type: "image", data: "fake", mimeType: "image/png" }] as any;
        return (await childRoutes.get("pinkshift-a")!(input, { cwd: join(dir, `child-${i}`), modelRegistry: registry })).model;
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
