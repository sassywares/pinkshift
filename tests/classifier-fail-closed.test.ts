import { isolatedHome } from "./isolated-home.ts";
isolatedHome();
import { test, expect } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pinkshift, { createRoutingHost } from "../src/index.ts";

for (const fault of ["marker-create", "state-write", "rename", "marker-cleanup"]) {
  for (const outcome of ["rejected", "overrun"]) test(`routed ${outcome} fails closed after ${fault} settlement failure`, async () => {
    const child = Bun.spawn([process.execPath, "test", join(import.meta.dir, "fixtures/settlement-fault.ts")], {
      env: { ...process.env, SETTLEMENT_FAULT: fault, CLASSIFIER_OUTCOME: outcome }, stdout: "pipe", stderr: "pipe",
    });
    const stdout = new Response(child.stdout).text(), stderr = new Response(child.stderr).text();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timedOut = false;
    try {
      timer = setTimeout(() => { timedOut = true; child.kill(); }, 15000);
      const [out, err, exit] = await Promise.all([stdout, stderr, child.exited]);
      expect({ timedOut, exit, output: out + err }).toEqual({ timedOut: false, exit: 0, output: expect.stringContaining("1 pass") });
    } finally {
      if (timer) clearTimeout(timer);
      child.kill();
      await Promise.all([child.exited, stdout, stderr]);
    }
  }, 20000);
}

for (const late of [false, true]) test(`routed ${late ? "late overrun" : "overflow"} blocks later classifier admission`, async () => {
  const dir = mkdtempSync("/tmp/sassywares/scratch/routed-budget-");
  const host = createRoutingHost({}, dir);
  try {
    const handlers = new Map<string, Function>(), routes = new Map<string, Function>();
    const model = { provider: "fake", id: "model", api: "fake", input: ["text"], contextWindow: 100000, maxTokens: 1000, cost: { input: 0, output: 0 }, reasoning: true };
    let calls = 0;
    let resolve!: (value: any) => void;
    const registry = { getAll: () => [model], getAvailable: () => [model], hasConfiguredAuth: () => true,
      getAvailableOfType: async () => [{ provider: "fake", cost: { input: 0, output: 0 } }],
      classify: async () => { calls++; return late ? await new Promise(r => { resolve = r; }) : { usage: { cost: { total: Number.MAX_VALUE } } }; } };
    pinkshift({ on: (name: string, fn: Function) => handlers.set(name, fn), registerCommand: () => {}, registerVirtualModel: (entry: any) => routes.set(entry.id, entry.route) } as never, host);
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const route = (text: string) => routes.get("pinkshift-fake")!({ messages: [{ role: "user", content: text }], reason: "direct", thinkingLevel: "off" }, { cwd: dir, modelRegistry: registry });
    expect((await route("Consider several possible approaches to this task" )).model).toBe(model);
    if (late) {
      resolve({ usage: { cost: { total: 1 } }, stopReason: "stop", answers: { difficulty: { type: "choice", choice: "complex" } } });
      await new Promise(r => setTimeout(r, 20));
    }
    expect((await route("Compare different possible methods for this task")).model).toBe(model);
    expect(calls).toBe(1);
    const state = JSON.parse(readFileSync(join(host.budget()!.directory, "state.json"), "utf8"));
    if (late) expect(state.spent.costNanos).toBe(1_000_000_000);
    else expect(Object.keys(state.pending)).toHaveLength(1);
  } finally { host.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("a rejected classifier retains its precharge but releases the pending obligation", async () => {
  const dir = mkdtempSync("/tmp/sassywares/scratch/rejected-budget-");
  const host = createRoutingHost({}, dir);
  try {
    const handlers = new Map<string, Function>(), routes = new Map<string, Function>();
    const model = { provider: "fake", id: "model", api: "fake", input: ["text"], contextWindow: 100000, maxTokens: 1000, cost: { input: 0, output: 0 }, reasoning: true };
    let calls = 0;
    const registry = { getAll: () => [model], getAvailable: () => [model], hasConfiguredAuth: () => true,
      getAvailableOfType: async () => [{ provider: "fake", cost: { input: 0.1, output: 0.1 } }],
      classify: async () => { calls++; throw new Error("unknown usage"); } };
    pinkshift({ on: (name: string, fn: Function) => handlers.set(name, fn), registerCommand: () => {}, registerVirtualModel: (entry: any) => routes.set(entry.id, entry.route) } as never, host);
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const route = (text: string) => routes.get("pinkshift-fake")!({ messages: [{ role: "user", content: text }], reason: "direct", thinkingLevel: "off" }, { cwd: dir, modelRegistry: registry });
    await route("Consider several possible approaches to this task");
    const state = JSON.parse(readFileSync(join(host.budget()!.directory, "state.json"), "utf8"));
    expect(state.spent.costNanos).toBeGreaterThan(0);
    expect(Object.keys(state.pending)).toHaveLength(0);
    await route("Compare different possible methods for this task");
    expect(calls).toBe(2);
  } finally { host.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("concurrent routed siblings overlap, but a later route waits for unresolved usage", async () => {
  const dir = mkdtempSync("/tmp/sassywares/scratch/routed-overlap-");
  const host = createRoutingHost({}, dir);
  try {
    const handlers = new Map<string, Function>(), routes = new Map<string, Function>();
    const model = { provider: "fake", id: "model", api: "fake", input: ["text"], contextWindow: 100000, maxTokens: 1000, cost: { input: 0, output: 0 }, reasoning: true };
    let calls = 0;
    const resolves: ((value: any) => void)[] = [];
    const registry = { getAll: () => [model], getAvailable: () => [model], hasConfiguredAuth: () => true,
      getAvailableOfType: async () => [{ provider: "fake", cost: { input: 0, output: 0 } }],
      classify: async () => { calls++; return await new Promise(r => resolves.push(r)); } };
    pinkshift({ on: (name: string, fn: Function) => handlers.set(name, fn), registerCommand: () => {}, registerVirtualModel: (entry: any) => routes.set(entry.id, entry.route) } as never, host);
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const route = (text: string) => routes.get("pinkshift-fake")!({ messages: [{ role: "user", content: text }], reason: "direct", thinkingLevel: "off" }, { cwd: dir, modelRegistry: registry });
    const first = route("Consider several possible approaches to this task");
    const second = route("Compare different possible methods for this task");
    await Bun.sleep(100);
    expect(calls).toBe(2);
    const third = route("Consider alternative possible solutions for this task");
    await Bun.sleep(100);
    expect(calls).toBe(2);
    resolves[0]({ usage: { cost: { total: 1 } } });
    resolves[1]({});
    await Promise.all([first, second, third]);
    expect(calls).toBe(2);
  } finally { host.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("dense escaped requests and higher price tiers are included in the precharge", async () => {
  const dir = mkdtempSync("/tmp/sassywares/scratch/dense-budget-");
  const host = createRoutingHost({}, dir);
  try {
    const handlers = new Map<string, Function>(), routes = new Map<string, Function>();
    const model = { provider: "fake", id: "model", api: "fake", input: ["text"], contextWindow: 100000, maxTokens: 1000, cost: { input: 0, output: 0 }, reasoning: true };
    let payload: any;
    const registry = { getAll: () => [model], getAvailable: () => [model], hasConfiguredAuth: () => true,
      getAvailableOfType: async () => [{ provider: "fake", cost: { input: 0.01, output: 0.01, tiers: [{ inputTokensAbove: 1, input: 0.1, output: 0.2 }] } }],
      classify: async (_model: any, request: any) => { payload = request; return {}; } };
    pinkshift({ on: (name: string, fn: Function) => handlers.set(name, fn), registerCommand: () => {}, registerVirtualModel: (entry: any) => routes.set(entry.id, entry.route) } as never, host);
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    await routes.get("pinkshift-fake")!({ messages: [{ role: "user", content: `Consider possible approaches ${'"\\😀'.repeat(100)}` }], reason: "direct", thinkingLevel: "off" }, { cwd: dir, modelRegistry: registry });
    expect(payload).toBeDefined();
    const state = JSON.parse(readFileSync(join(host.budget()!.directory, "state.json"), "utf8"));
    expect(state.spent.costNanos).toBeGreaterThanOrEqual(Math.ceil((Buffer.byteLength(JSON.stringify(payload)) * 0.1 + 512 * 0.2) * 1000));
  } finally { host.close(); rmSync(dir, { recursive: true, force: true }); }
});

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
    const registry = { getAll: () => [model], getAvailable: () => [model], hasConfiguredAuth: () => true,
      getAvailableOfType: async () => { discoveries++; return [{ provider: "fake", cost: { input: 0, output: 0 } }]; },
      classify: async () => { calls++; throw new Error("must not dispatch"); } };
    pinkshift({ on: (name: string, fn: Function) => handlers.set(name, fn), registerCommand: () => {}, registerVirtualModel: (entry: any) => routes.set(entry.id, entry.route) } as never, host);
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => routes.get("pinkshift-fake")!(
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
