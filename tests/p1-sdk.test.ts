import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import pinkshift from "../src/index.ts";
import {
  createAgentSession,
  estimateTokens,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";

// All requests terminate in this in-process provider; no API client or network is used.
const provider = "pinkshift-fixture";
const small = "fixture-272k";
const large = "fixture-1m";
const scratch = "/tmp/sassywares/scratch";
const extension = resolve(import.meta.dir, "../src/index.ts");
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

async function fixture(compaction: boolean, existingDir?: string, keepRecentTokens?: number) {
  await mkdir(scratch, { recursive: true });
  const dir = existingDir ?? await mkdtemp(join(scratch, "pinkshift-sdk-"));
  if (!existingDir) cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const priorAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  cleanups.push(async () => { if (priorAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = priorAgentDir; });
  const settingsPath = join(dir, "settings.json");
  const settings = JSON.stringify({ defaultProvider: provider, defaultModel: small, compaction: { enabled: compaction, ...(keepRecentTokens === undefined ? {} : { keepRecentTokens }) }, retry: { enabled: false } });
  await writeFile(settingsPath, settings);
  const requests: string[] = [];
  const payloads: any[] = [];
  let summaries = 0;
  let failNextRequest = false;
  let callToolNext = false;
  let toolExecutions = 0;
  const runtime = await ModelRuntime.create({
    authPath: join(dir, "auth.json"), modelsPath: null, refreshOnCreate: false, allowModelNetwork: false,
  });
  cleanups.push(() => runtime.dispose());
  const model = (id: string, contextWindow: number) => ({
    id, name: id, reasoning: false, input: ["text"] as ("text" | "image")[],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow, maxTokens: 8192,
  });
  const register = (includeLarge: boolean) => runtime.registerProvider(provider, {
    api: "openai-completions", baseUrl: "https://invalid.invalid", apiKey: "fixture-only",
    models: [model(small, 272_000), ...(includeLarge ? [model(large, 1_000_000)] : [])],
    streamSimple(model, context) {
      requests.push(model.id);
      payloads.push(context.messages);
      const stream = createAssistantMessageEventStream();
      const message = {
        role: "assistant" as const, content: [{ type: "text" as const, text: "fixture response" }],
        api: model.api, provider: model.provider, model: model.id,
        usage: { input: 0, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 1,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: "stop" as const, timestamp: Date.now(),
      };
      if (failNextRequest) {
        failNextRequest = false;
        const failure = { ...message, stopReason: "error" as const, errorMessage: "fixture summary failure" };
        stream.push({ type: "error", reason: "error", error: failure });
      } else if (callToolNext) {
        callToolNext = false;
        const toolMessage = { ...message, content: [{ type: "toolCall" as const, id: "fixture-once", name: "fixture_counted", arguments: {} }], stopReason: "toolUse" as const };
        stream.push({ type: "done", reason: "toolUse", message: toolMessage });
      } else {
        stream.push({ type: "done", reason: "stop", message });
      }
      stream.end();
      return stream;
    },
  });
  register(true);
  await runtime.getAvailable(provider);
  const physical = runtime.getModel(provider, small);
  if (!physical) throw new Error("fixture physical model was not registered");
  const settingsManager = SettingsManager.create(dir, dir);
  const loader = new DefaultResourceLoader({
    cwd: dir, agentDir: dir, settingsManager, additionalExtensionPaths: [extension],
    noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    extensionFactories: [(pi) => {
      pi.on("session_before_compact", async () => { summaries++; });
      pi.registerTool({ name: "fixture_counted", label: "Counted fixture", description: "Counts executions", parameters: { type: "object", properties: {} } as never,
        execute: async () => { toolExecutions++; return { content: [{ type: "text", text: "done" }], details: {} }; } });
    }],
  });
  await loader.reload();
  expect(loader.getExtensions().errors).toEqual([]);
  const history = SessionManager.inMemory(dir);
  const { session } = await createAgentSession({
    cwd: dir, agentDir: dir, modelRuntime: runtime, model: physical, thinkingLevel: "off",
    resourceLoader: loader, sessionManager: history, settingsManager, noTools: true,
  });
  cleanups.push(async () => { session.dispose(); });
  await session.bindExtensions({});
  return { dir, settingsPath, settings, runtime, history, session, requests, payloads,
    removeLarge() { runtime.unregisterProvider(provider); register(false); },
    failNextRequest() { failNextRequest = true; }, callToolNext() { callToolNext = true; },
    get toolExecutions() { return toolExecutions; }, get summaries() { return summaries; } };
}

function autoModel(runtime: ModelRuntime) {
  const auto = runtime.getModels(provider).find((m) => m.api === "pi-virtual");
  expect(auto).toBeDefined();
  return auto!;
}

describe("P1 real Pi SDK with disposable fake catalog", () => {
  test("general Auto fails closed until enrollment and honors project restrictions", async () => {
    const f = await fixture(false);
    const general = f.runtime.getModel("pinkshift", "pinkshift-auto")!;
    expect(general).toBeDefined();
    await f.session.setModel(general);
    await f.session.prompt("empty enrollment");
    expect(f.requests).toEqual([]);
    expect((f.session.messages.at(-1) as any).errorMessage).toContain("Run /pinkshift");
    await mkdir(join(f.dir, "pinkshift"), { recursive: true });
    await writeFile(join(f.dir, "pinkshift", "config.json"), JSON.stringify({ providers: [provider] }));
    await f.session.prompt("enrolled");
    expect(f.requests).toEqual([large]);
    await mkdir(join(f.dir, ".pi"), { recursive: true });
    await writeFile(join(f.dir, ".pi", "pinkshift.json"), JSON.stringify({ providers: ["not-enrolled"] }));
    await f.session.prompt("denied");
    expect(f.requests).toEqual([large]);
    expect((f.session.messages.at(-1) as any).errorMessage).toContain("no enrolled providers are permitted");
    await f.session.setModel(f.runtime.getModel(provider, small)!);
    await f.session.prompt("manual selection remains available");
    expect(f.requests).toEqual([large, small]);
  });

  test("general and provider Auto intersect permissions and recheck authorization", async () => {
    const f = await fixture(false);
    const first = f.runtime.getModel(provider, small)!;
    const second = { ...first, provider: "fixture-second", id: "second" };
    const third = { ...first, provider: "fixture-third", id: "third", contextWindow: 2_000_000 };
    const handlers = new Map<string, Function>();
    const routes = new Map<string, Function>();
    pinkshift({ on: (name: string, handler: Function) => handlers.set(name, handler), registerCommand: () => {},
      registerVirtualModel: (model: { provider: string; route: Function }) => routes.set(model.provider, model.route) } as never);
    let authorized = true;
    const registry = { getAll: () => [first, second, third], hasConfiguredAuth: () => authorized };
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    await mkdir(join(f.dir, "pinkshift"), { recursive: true });
    await writeFile(join(f.dir, "pinkshift", "config.json"), JSON.stringify({ providers: [provider, "fixture-second"] }));
    await mkdir(join(f.dir, ".pi"), { recursive: true });
    await writeFile(join(f.dir, ".pi", "pinkshift.json"), JSON.stringify({ providers: [provider, "fixture-third"] }));
    const request = { messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }], thinkingLevel: "off" };
    const ctx = { cwd: f.dir, modelRegistry: registry };
    expect(routes.get("pinkshift")!(request, ctx).model.provider).toBe(provider);
    expect(() => routes.get("fixture-second")!(request, ctx)).toThrow("prohibited");
    expect(routes.get("fixture-third")!(request, ctx).model.provider).toBe("fixture-third");
    authorized = false;
    expect(() => routes.get("pinkshift")!(request, ctx)).toThrow("no authenticated");
  });

  test("enrollment command saves explicitly and cancellation preserves files", async () => {
    const f = await fixture(false);
    let command: any;
    pinkshift({ on: () => {}, registerCommand: (_name: string, options: unknown) => { command = options; } } as never);
    const path = join(f.dir, "pinkshift", "config.json");
    const selections = [`[ ] ${provider}`, "Save"];
    const ctx = { hasUI: true, modelRegistry: { getAll: () => [f.runtime.getModel(provider, small)!] },
      ui: { select: async () => selections.shift(), confirm: async () => true, notify: () => {} } };
    await command.handler("", ctx);
    const saved = await readFile(path, "utf8");
    expect(JSON.parse(saved)).toEqual({ providers: [provider] });
    await f.session.reload();
    expect(f.runtime.getModel("pinkshift", "pinkshift-auto")).toBeDefined();
    expect(await readFile(path, "utf8")).toBe(saved);
    await command.handler("", { ...ctx, ui: { ...ctx.ui, select: async () => undefined } });
    await command.handler("", { ...ctx, ui: { ...ctx.ui, select: async () => "Save", confirm: async () => false } });
    expect(await readFile(path, "utf8")).toBe(saved);
    const fresh = await fixture(false, f.dir);
    await fresh.session.setModel(fresh.runtime.getModel("pinkshift", "pinkshift-auto")!);
    await fresh.session.prompt("persisted enrollment");
    expect(fresh.requests).toEqual([large]);
    expect(await readFile(f.settingsPath, "utf8")).toBe(f.settings);
  });
  test("stale concurrent enrollment cannot restore a revoked provider", async () => {
    const f = await fixture(false);
    const path = join(f.dir, "pinkshift", "config.json");
    await mkdir(join(f.dir, "pinkshift"), { recursive: true });
    await writeFile(path, JSON.stringify({ providers: [provider] }));
    let command: any;
    pinkshift({ on: () => {}, registerCommand: (_: string, options: unknown) => { command = options; } } as never);
    let resume!: (value: boolean) => void;
    let ready!: () => void;
    const waiting = new Promise<void>((resolve) => { ready = resolve; });
    const notices: string[] = [];
    const ctx = { hasUI: true, modelRegistry: { getAll: () => [f.runtime.getModel(provider, small)!] },
      ui: { select: async () => "Save", confirm: () => { ready(); return new Promise<boolean>((resolve) => { resume = resolve; }); }, notify: (message: string) => notices.push(message) } };
    const stale = command.handler("", ctx);
    await waiting;
    const selections = [`[x] ${provider}`, "Save"];
    await command.handler("", { ...ctx, ui: { ...ctx.ui, select: async () => selections.shift(), confirm: async () => true } });
    resume(true);
    await stale;
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({ providers: [] });
    expect(notices.some((message) => message.includes("changed while this dialog was open"))).toBe(true);
  });

  test("general Auto gets a free namespace when physical pinkshift exists", async () => {
    const f = await fixture(false);
    const physical = { ...f.runtime.getModel(provider, small)!, provider: "pinkshift" };
    const handlers = new Map<string, Function>();
    const registered: any[] = [];
    pinkshift({ on: (name: string, handler: Function) => handlers.set(name, handler), registerCommand: () => {},
      registerVirtualModel: (model: unknown) => registered.push(model) } as never);
    const registry = { getAll: () => [physical, { ...physical, provider: "pinkshift-general" }], hasConfiguredAuth: () => true };
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    expect(registered.find((model) => model.provider === "pinkshift")?.name).toBe("Pinkshift Auto");
    const general = registered.find((model) => model.name === "Pinkshift General Auto");
    expect(general.provider).toBe("pinkshift-general-2");
    await mkdir(join(f.dir, "pinkshift"), { recursive: true });
    await writeFile(join(f.dir, "pinkshift", "config.json"), JSON.stringify({ providers: ["pinkshift"] }));
    expect(general.route({ messages: [], thinkingLevel: "off" }, { cwd: f.dir, modelRegistry: registry }).model.provider).toBe("pinkshift");
  });

  for (const enabled of [true, false]) {
    test(`450K retained context never downshifts or summarizes (compaction ${enabled ? "on" : "off"})`, async () => {
      const f = await fixture(enabled);
      await f.session.prompt("start on the small physical model");
      await f.session.setModel(autoModel(f.runtime));
      await f.session.prompt("x".repeat(1_800_000));
      await f.session.prompt("continue with retained context");
      expect(f.requests).toEqual([small, large, large]);
      expect(f.summaries).toBe(0);
    });
  }

  for (const enabled of [true, false]) test(`an unsafe no-fit request dispatches neither a physical request nor a summary (compaction ${enabled})`, async () => {
    const f = await fixture(enabled);
    await f.session.setModel(autoModel(f.runtime));
    await f.session.prompt("x".repeat(4_200_000));
    expect(f.requests).toEqual([]);
    expect(f.summaries).toBe(0);
    const last = f.session.messages.at(-1);
    expect(last?.role).toBe("assistant");
    expect(last && "errorMessage" in last ? last.errorMessage : "").toContain("no authenticated");
  });

  for (const mode of ["short", "long", "failed", "disabled"] as const) test(`450K target loss requires deliberate recovery: ${mode}`, async () => {
    const f = await fixture(mode !== "disabled", undefined, mode === "long" ? 300_000 : 1_000);
    await f.session.setModel(autoModel(f.runtime));
    // Multiple turns let Pi compact older entries while optionally retaining a large tail.
    for (let i = 0; i < 3; i++) await f.session.prompt(`${i}:` + "x".repeat(600_000));
    expect(f.requests).toEqual([large, large, large]);
    expect(f.payloads.at(-1).reduce((sum: number, message: any) => sum + estimateTokens(message), 0)).toBeGreaterThan(400_000);
    expect(f.summaries).toBe(0);
    f.removeLarge();
    const before = f.requests.length;
    await f.session.prompt("failed action");
    expect(f.requests.length).toBe(before);
    expect(f.summaries).toBe(0);
    expect((f.session.messages.at(-1) as any).errorMessage).toContain("/compact");
    if (mode === "disabled") {
      await f.session.prompt("deliberate retry without compaction");
      expect(f.requests.length).toBe(before);
      expect(f.summaries).toBe(0);
      expect((f.session.messages.at(-1) as any).errorMessage).toContain("no authenticated");
      return;
    }
    // The explicitly selected physical model supplies the fake summary path.
    await f.session.setModel(f.runtime.getModel(provider, small)!);
    if (mode === "failed") f.failNextRequest();
    if (mode === "failed") await expect(f.session.compact()).rejects.toThrow("fixture summary failure");
    else await f.session.compact();
    expect(f.summaries).toBe(1);
    expect(f.requests.length).toBe(before + 1); // summary only, never the failed action
    await f.session.setModel(autoModel(f.runtime));
    if (mode === "short") {
      await mkdir(join(f.dir, ".pi"), { recursive: true });
      await writeFile(join(f.dir, ".pi", "pinkshift.json"), JSON.stringify({ providers: [] }));
      await f.session.prompt("retry with revoked permission");
      expect(f.requests.length).toBe(before + 1);
      expect((f.session.messages.at(-1) as any).errorMessage).toContain("prohibited");
      await rm(join(f.dir, ".pi", "pinkshift.json"));
    }
    await f.session.prompt("deliberate retry");
    if (mode === "short") {
      expect(f.requests.length).toBe(before + 2);
      expect(f.requests.at(-1)).toBe(small);
      const input = f.payloads.at(-1).reduce((sum: number, message: any) => sum + estimateTokens(message), 0);
      expect(input + Math.max(16384, 8192, Math.ceil(input * 0.2))).toBeLessThan(272_000);
    } else {
      expect(f.requests.length).toBe(before + 1);
      expect((f.session.messages.at(-1) as any).errorMessage).toContain("no authenticated");
      const input = f.session.messages.reduce((sum, message) => sum + estimateTokens(message), 0);
      expect(input + Math.max(16384, 8192, Math.ceil(input * 0.2))).toBeGreaterThanOrEqual(272_000);
    }
    expect(f.summaries).toBe(1);
  });

  test("explicit recovery does not replay a completed SDK tool", async () => {
    const f = await fixture(true, undefined, 1_000);
    await f.session.setModel(autoModel(f.runtime));
    f.callToolNext();
    await f.session.prompt("execute the fixture tool");
    expect(f.toolExecutions).toBe(1);
    expect(f.session.messages.some((message) => message.role === "toolResult" && message.toolCallId === "fixture-once")).toBe(true);
    expect(f.requests).toEqual([large, large]);
    for (let i = 0; i < 3; i++) await f.session.prompt(`${i}:` + "x".repeat(600_000));
    expect(f.payloads.at(-1).reduce((sum: number, message: any) => sum + estimateTokens(message), 0)).toBeGreaterThan(400_000);
    f.removeLarge();
    const before = f.requests.length;
    await f.session.prompt("failed action");
    expect(f.requests.length).toBe(before);
    expect((f.session.messages.at(-1) as any).errorMessage).toContain("/compact");
    expect(f.toolExecutions).toBe(1);
    expect(f.summaries).toBe(0);
    await f.session.setModel(f.runtime.getModel(provider, small)!);
    await f.session.compact();
    expect(f.requests.length).toBe(before + 1);
    expect(f.summaries).toBe(1);
    expect(f.toolExecutions).toBe(1);
    await f.session.setModel(autoModel(f.runtime));
    await f.session.prompt("deliberate retry");
    expect(f.requests.length).toBe(before + 2);
    expect(f.requests.at(-1)).toBe(small);
    expect(f.toolExecutions).toBe(1);
    expect(f.summaries).toBe(1);
  });

  test("failed manual summary preserves history and does not resume the request", async () => {
    const f = await fixture(true);
    await f.session.prompt("first " + "x".repeat(100_000));
    await f.session.prompt("second " + "y".repeat(100_000));
    await f.session.setModel(autoModel(f.runtime));
    const before = f.session.messages.slice();
    const requestsBefore = f.requests.length;
    f.failNextRequest();
    await expect(f.session.compact()).rejects.toThrow("fixture summary failure");
    expect(f.summaries).toBe(1);
    expect(f.requests.length).toBe(requestsBefore + 1);
    expect(f.session.messages).toEqual(before);
    expect(f.history.getEntries().filter((entry) => entry.type === "compaction")).toEqual([]);
  });

  test("continuation rechecks retained context and permissions without replaying a tool", async () => {
    const f = await fixture(false);
    const handlers = new Map<string, Function>();
    let route!: Function;
    pinkshift({ on: (name: string, handler: Function) => handlers.set(name, handler), registerCommand: () => {},
      registerVirtualModel: (model: { provider: string; route: Function }) => { if (model.provider === provider) route = model.route; } } as never);
    const smallModel = f.runtime.getModel(provider, small)!;
    const largeModel = f.runtime.getModel(provider, large)!;
    let models = [smallModel, largeModel];
    const registry = { getAll: () => models, hasConfiguredAuth: () => true };
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const ctx = { cwd: f.dir, modelRegistry: registry };
    const previous = { model: smallModel, thinkingLevel: "off" };
    const toolResult = { role: "toolResult", toolCallId: "completed-once", toolName: "fixture", content: [{ type: "text", text: "done" }], isError: false, timestamp: 0 };
    const request = { reason: "continuation", previous, thinkingLevel: "off", messages: [toolResult] };
    expect(route(request, ctx).model.id).toBe(small);
    models = [largeModel];
    expect(() => route(request, ctx)).toThrow("tool continuation");
    models = [smallModel, largeModel];
    const longTail = { ...request, messages: [{ role: "user", content: [{ type: "text", text: "x".repeat(1_800_000) }] }, toolResult] };
    expect(() => route(longTail, ctx)).toThrow("tool continuation");
    expect(() => route({ ...request, previous: undefined }, ctx)).toThrow("tool continuation");
    expect(route({ ...longTail, messages: [longTail.messages[0]] }, ctx).model.id).toBe(large);
    expect(request.messages).toEqual([toolResult]);
    expect(f.requests).toEqual([]);
    await mkdir(join(f.dir, ".pi"), { recursive: true });
    await writeFile(join(f.dir, ".pi", "pinkshift.json"), JSON.stringify({ providers: [] }));
    expect(() => route(request, ctx)).toThrow("prohibited");
    expect(f.requests).toEqual([]);
  });

  test("retry bounds, transient failover, and tool-bearing retries use public route shapes", async () => {
    const f = await fixture(false);
    const handlers = new Map<string, Function>();
    let route!: Function;
    pinkshift({ on: (name: string, handler: Function) => handlers.set(name, handler), registerCommand: () => {},
      registerVirtualModel: (model: { provider: string; route: Function }) => { if (model.provider === provider) route = model.route; } } as never);
    const smallModel = f.runtime.getModel(provider, small)!;
    const largeModel = f.runtime.getModel(provider, large)!;
    let models = [smallModel, largeModel];
    const registry = { getAll: () => models, hasConfiguredAuth: () => true };
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const ctx = { cwd: f.dir, modelRegistry: registry };
    const user = { role: "user", content: [{ type: "text", text: "hello" }], timestamp: 0 };
    const failed = { model: largeModel, thinkingLevel: "off", message: { errorMessage: "HTTP 503 overloaded" } };
    const request = { reason: "retry", messages: [user], thinkingLevel: "off", failed };
    await handlers.get("before_agent_start")!();
    expect(route(request, ctx).model.id).toBe(large);
    expect(route(request, ctx).model.id).toBe(small);
    expect(route(request, ctx).model.id).toBe(small);
    expect(() => route(request, ctx)).toThrow("recovery limit");
    await handlers.get("before_agent_start")!();
    const toolResult = { role: "toolResult", toolCallId: "once", toolName: "fixture", content: [{ type: "text", text: "done" }], isError: false, timestamp: 0 };
    const toolRequest = { ...request, messages: [user, toolResult] };
    expect(route(toolRequest, ctx).model.id).toBe(large);
    expect(route(toolRequest, ctx).model.id).toBe(large);
    models = [smallModel];
    expect(() => route(toolRequest, ctx)).toThrow("tool continuation");
    expect(toolRequest.messages).toEqual([user, toolResult]);
    expect(f.requests).toEqual([]);
  });

  test("threshold cancellation is limited to the virtual Auto model", async () => {
    const handlers = new Map<string, Function>();
    pinkshift({ on: (name: string, handler: Function) => handlers.set(name, handler), registerCommand: () => {} } as never);
    const before = handlers.get("session_before_compact")!;
    const auto = { id: "pinkshift-auto", api: "pi-virtual" };
    expect(await before({ reason: "threshold" }, { model: auto })).toEqual({ cancel: true });
    await handlers.get("before_agent_start")!();
    expect(await before({ reason: "threshold" }, { model: auto })).toBeUndefined();
    await handlers.get("turn_end")!({ message: { stopReason: "error" } });
    expect(await before({ reason: "threshold" }, { model: auto })).toEqual({ cancel: true });
    await handlers.get("agent_settled")!();
    expect(await before({ reason: "threshold" }, { model: auto })).toEqual({ cancel: true });
    for (const reason of ["manual", "overflow"]) {
      expect(await before({ reason }, { model: auto })).toBeUndefined();
    }
    for (const model of [{ id: small, api: "openai-completions" }, { id: "pinkshift-auto", api: "openai-completions" }, undefined]) {
      expect(await before({ reason: "threshold" }, { model })).toBeUndefined();
    }
  });

  test("project restrictions and image and auth eligibility fail closed", async () => {
    const f = await fixture(false);
    const handlers = new Map<string, Function>();
    let route: Function | undefined;
    pinkshift({ on: (name: string, handler: Function) => handlers.set(name, handler),
      registerCommand: () => {},
      registerVirtualModel: (model: { provider: string; route: Function }) => { if (model.provider === provider) route = model.route; } } as never);
    const physical = f.runtime.getModel(provider, small)!;
    const registry = { getAll: () => [physical], hasConfiguredAuth: () => true };
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const request = { messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }], thinkingLevel: "off" };
    const ctx = { cwd: f.dir, modelRegistry: registry };
    expect(route!(request, ctx).model.id).toBe(small);
    const configDir = join(f.dir, ".pi");
    await mkdir(configDir, { recursive: true });
    await writeFile(join(configDir, "pinkshift.json"), JSON.stringify({ providers: [] }));
    expect(() => route!(request, ctx)).toThrow("prohibited");
    await writeFile(join(configDir, "pinkshift.json"), "{invalid");
    expect(() => route!(request, ctx)).toThrow("invalid .pi/pinkshift.json");
    await writeFile(join(configDir, "pinkshift.json"), JSON.stringify({ providers: provider }));
    expect(() => route!(request, ctx)).toThrow("invalid .pi/pinkshift.json");
    await rm(join(configDir, "pinkshift.json"));
    expect(() => route!({ ...request, messages: [{ role: "user", content: [{ type: "image", data: "AA==", mimeType: "image/png" }] }] }, ctx)).toThrow("no authenticated");
    expect(() => route!(request, { ...ctx, modelRegistry: { ...registry, hasConfiguredAuth: () => false } })).toThrow("no authenticated");
  });

  test("loading and reloading is opt-in and leaves the physical selection and settings alone", async () => {
    const f = await fixture(true);
    autoModel(f.runtime);
    expect(f.session.model?.id).toBe(small);
    expect(f.requests).toEqual([]);
    await f.session.reload();
    expect(f.session.model?.id).toBe(small);
    autoModel(f.runtime);
    expect(await readFile(f.settingsPath, "utf8")).toBe(f.settings);
    expect(f.requests).toEqual([]);
    await f.session.prompt("hello");
    expect(f.requests).toEqual([small]);
    expect(f.session.model?.id).toBe(small);
    expect(await readFile(f.settingsPath, "utf8")).toBe(f.settings);
    await expect(readFile(join(f.dir, "pinkshift", "config.json"), "utf8")).rejects.toThrow();
  });
});
