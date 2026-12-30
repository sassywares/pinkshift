import { isolatedHome } from "./isolated-home.ts";
isolatedHome();
import { expect, spyOn, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DELEGATION_ENV } from "../src/delegation.js";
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
    const events = new EventEmitter();
    const catalog: any[] = [...models];
    const registry = { getAll: () => catalog, getAvailable: () => catalog, hasConfiguredAuth: () => true, getAvailableOfType: async () => [],
      find: (p: string, id: string) => catalog.find(m => m.provider === p && m.id === id) };
    const handlers = new Map<string, Function>();
    pinkshift({ events, on: (n: string, f: Function) => handlers.set(n, f), registerCommand: () => {},
      unregisterVirtualModel: (provider: string, id: string) => catalog.splice(catalog.indexOf(registry.find(provider, id)), 1),
      registerVirtualModel: (m: any) => catalog.push({ ...m, api: "pi-virtual" }) } as never, host);
    const ctx = { modelRegistry: registry, model: undefined as any };
    await handlers.get("session_start")!({}, ctx);
    const general = ctx.model = registry.find("sassywares", "pinkshift");
    const request = (model: any, selection: any = { kind: "auto" }) => {
      let result: any;
      events.emit("pinkshift:prepare-child", { model, selection, cwd: child, reply: (value: any) => { result = value; } });
      return result;
    };
    expect(request(general).error).toContain("no active Auto");
    await general.route({ model: general, messages: [{ role: "user", content: "hello" }], reason: "direct", thinkingLevel: "off" }, { cwd: parent, modelRegistry: registry });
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
    const reply = request(general);
    expect(JSON.parse(reply.context)).toEqual({ providers: ["b"], budgetHandle: prepared.context.budgetHandle, launch: { provider: reply.provider } });
    reply.release();
    expect(request(general, pin("a")).error).toContain("conflicts");
    expect(request(general, { kind: "pin", pin: { provider: "b", model: "missing" } }).error).toContain("exact physical pin");
    ctx.model = models[0];
    expect(request(ctx.model)).toBeUndefined();
    expect(request(general).error).toContain("changed");
    ctx.model = registry.find("sassywares", "pinkshift-b");
    expect(request(ctx.model).error).toContain("no active Auto");
    ctx.model = general;
    catalog[catalog.indexOf(general)] = { ...general };
    expect(request(general).error).toContain("changed");
    expect(request(registry.find("sassywares", "pinkshift"))).toBeUndefined();
  } finally {
    host.close();
    if (old === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = old;
    rmSync(dir, { recursive: true, force: true });
  }
});

function pinnedChild(cwd: string) {
  const provider = "pinkshift-child-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
  const launch = { provider, scope: "a", pin: { provider: "a", model: "fixed" } };
  const host = createRoutingHost({ [DELEGATION_ENV]: JSON.stringify({ providers: ["a"], budgetHandle: "opaque", launch }) }, cwd);
  const target = { provider: "a", id: "fixed", api: "fake", input: ["text"], reasoning: true, contextWindow: 20000, maxTokens: 1000 };
  const alternate = { ...target, id: "alternate", input: ["text", "image"], contextWindow: 100000 };
  const catalog: any[] = [target, alternate];
  const handlers = new Map<string, Function>();
  const settings = { modelThinkingLevels: { "a/fixed": "off" } };
  pinkshift({
    on: (n: string, f: Function) => handlers.set(n, f), registerCommand() {}, registerFlag() {},
    getFlag: (name: string) => name === provider, getSettings: () => settings,
    registerVirtualModel: (m: any) => catalog.push({ ...m, api: "pi-virtual" }),
  } as never, host);
  const registry = {
    getAll: () => catalog, getAvailable: () => catalog, hasConfiguredAuth: () => true,
    find: (p: string, id: string) => catalog.find(m => m.provider === p && m.id === id),
  };
  const model = registry.find(provider, "auto");
  const ctx = { cwd, model, modelRegistry: registry };
  const route = (overrides = {}) => model.route({ model, messages: [{ role: "user", content: "hello" }],
    reason: "user", thinkingLevel: "high", ...overrides }, ctx);
  return { ctx, route, handlers, target, alternate, host };
}

test("a delegated route refuses a stale selection or aborted request before routing", async () => {
  const { ctx, route, handlers, host } = pinnedChild(tmpdir());
  const warning = spyOn(console, "error").mockImplementation(() => {});
  try {
    await expect(route({ signal: AbortSignal.abort() })).rejects.toThrow();
    const original = ctx.model;
    ctx.model = { ...original };
    let aborted = false;
    handlers.get("agent_start")!({}, { ...ctx, abort: () => { aborted = true; } });
    expect(aborted).toBe(true);
    await expect(route()).rejects.toThrow("refusing child prompt");
    await expect(route({ model: ctx.model })).rejects.toThrow("refusing child prompt");
  } finally { warning.mockRestore(); host.close(); }
});

test("exact pins require compatible input, authentication and headroom and cannot fail over on retry", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pinkshift-pin-"));
  const { ctx, route, target, alternate, host } = pinnedChild(dir);
  try {
    expect(await route()).toEqual({ model: target, thinkingLevel: "off" });
    await expect(route({ messages: [{ role: "user", content: [{ type: "image", data: "fake", mimeType: "image/png" }] }] })).rejects.toThrow("safely fits");
    await expect(route({ messages: [{ role: "user", content: "x".repeat(20000) }] })).rejects.toThrow("safely fits");
    await expect(route({ messages: [{ role: "assistant", content: [], usage: { totalTokens: 3616 } }] })).rejects.toThrow("safely fits");
    ctx.modelRegistry.hasConfiguredAuth = () => false;
    await expect(route()).rejects.toThrow("safely fits");
    ctx.modelRegistry.hasConfiguredAuth = () => true;
    await expect(route({ reason: "continuation", previous: { model: alternate },
      messages: [{ role: "toolResult", content: [] }] })).rejects.toThrow("tool continuation");
    const retry = { reason: "retry", failed: { model: target, message: { errorMessage: "HTTP 503" } } };
    for (let i = 0; i < 3; i++) expect((await route(retry)).model).toBe(target);
    await expect(route(retry)).rejects.toThrow("recovery limit");
  } finally { host.close(); rmSync(dir, { recursive: true, force: true }); }
});
