import { isolatedHome } from "./isolated-home.ts";
isolatedHome();
import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createAssistantMessageEventStream, type AssistantMessage } from "@earendil-works/pi-ai";
import pinkshift from "../src/index.ts";
import { checkpoint, estimateInput } from "../src/context.ts";
import { CAPS, counters, RouterLearning } from "../src/learning.ts";
import {
  createAgentSession,
  estimateTokens,
  DefaultResourceLoader,
  ModelRuntime,
  resolveCliModel,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";

// All requests terminate in this in-process provider; no API client or network is used.
const provider = "pinkshift-fixture";
const scopedId = "pinkshift-pinkshift-fixture";
const small = "fixture-272k";
const large = "fixture-1m";
const scratch = "/tmp/sassywares/scratch";
const extension = resolve(import.meta.dir, "../src/index.ts");
const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!();
});

function setEnv(key: string, value: string) {
  const previous = process.env[key];
  process.env[key] = value;
  cleanups.push(async () => {
    if (previous === undefined) delete process.env[key]; else process.env[key] = previous;
  });
}

async function scratchDir(existingDir?: string) {
  await mkdir(scratch, { recursive: true });
  const dir = existingDir ?? await mkdtemp(join(scratch, "pinkshift-sdk-"));
  if (!existingDir) cleanups.push(() => rm(dir, { recursive: true, force: true }));
  setEnv("PI_OFFLINE", "1");
  setEnv("PI_CODING_AGENT_DIR", dir);
  return dir;
}

async function fixture(enabled: boolean, existingDir?: string, compaction = {}, codex?: any[]) {
  const dir = await scratchDir(existingDir);
  const fixtureProvider = codex ? "openai-codex" : provider;
  const initialModel = codex ? codex.find(m => m.id === "gpt-6-luna")?.id ?? codex[0].id : small;
  const settingsPath = join(dir, "settings.json");
  const settings = JSON.stringify({ defaultProvider: fixtureProvider, defaultModel: initialModel, compaction: { enabled, ...compaction }, retry: { enabled: false } });
  await writeFile(settingsPath, settings);
  const requests: string[] = [];
  const payloads: any[] = [];
  let summaries = 0;
  let failNextRequest: string | undefined;
  let onSummary: ((message: AssistantMessage) => void) | undefined;
  let callToolNext = false;
  let toolExecutions = 0;
  let nextUsage = 1, toolOutput = "done", failAfterTool = false;
  let onTool: (() => Promise<void>) | undefined;
  let steerDuringTool: string | undefined;
  let custom: string | undefined;
  const runtime = await ModelRuntime.create({
    authPath: join(dir, "auth.json"), modelsPath: null, refreshOnCreate: false, allowModelNetwork: false,
  });
  cleanups.push(() => runtime.dispose());
  const model = (id: string, contextWindow: number) => ({
    id, name: id, reasoning: false, input: ["text"] as ("text" | "image")[],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow, maxTokens: 8192,
  });
  const register = (includeLarge: boolean) => runtime.registerProvider(fixtureProvider, {
    api: "openai-completions", baseUrl: "https://invalid.invalid", apiKey: "fixture-only",
    models: codex?.map(({ id, contextWindow, cost, maxTokens }) => ({ ...model(id, contextWindow), cost, maxTokens })) ??
      [model(small, 272_000), ...(includeLarge ? [model(large, 1_000_000)] : [])],
    streamSimple(model, context) {
      requests.push(model.id);
      payloads.push(context.messages);
      const stream = createAssistantMessageEventStream();
      const message = {
        role: "assistant" as const, content: [{ type: "text" as const, text: "fixture response" }],
        api: model.api, provider: model.provider, model: model.id,
        usage: { input: nextUsage - 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: nextUsage,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: "stop" as const, timestamp: Date.now(),
      };
      nextUsage = 1;
      if (onSummary && context.messages.some(m => m.role === "user" && JSON.stringify(m.content).includes("<conversation>"))) {
        const summary: AssistantMessage = message;
        onSummary(summary);
        if (summary.stopReason === "error" || summary.stopReason === "aborted") {
          stream.push({ type: "error", reason: summary.stopReason, error: summary });
        } else {
          stream.push({ type: "done", reason: summary.stopReason, message: summary });
        }
      } else if (failNextRequest) {
        const failure = { ...message, stopReason: "error" as const, errorMessage: failNextRequest };
        failNextRequest = undefined;
        stream.push({ type: "error", reason: "error", error: failure });
      } else if (callToolNext) {
        callToolNext = false;
        if (failAfterTool) failNextRequest = "fixture summary failure";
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
  await runtime.getAvailable(fixtureProvider);
  const physical = runtime.getModel(fixtureProvider, initialModel);
  if (!physical) throw new Error("fixture physical model was not registered");
  const settingsManager = SettingsManager.create(dir, dir);
  const loader = new DefaultResourceLoader({
    cwd: dir, agentDir: dir, settingsManager, additionalExtensionPaths: [extension],
    noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    extensionFactories: [(pi) => {
      pi.on("session_before_compact", async () => { summaries++; });
      pi.on("before_agent_start", () => custom ? { message: { customType: "fixture", content: custom, display: false } } : undefined);
      pi.registerTool({ name: "fixture_counted", label: "Counted fixture", description: "Counts executions", parameters: { type: "object", properties: {} } as never,
        execute: async () => {
          toolExecutions++;
          await onTool?.();
          if (steerDuringTool) await session.steer(steerDuringTool);
          return { content: [{ type: "text", text: toolOutput }], details: {} };
        } });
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
  const warnings: string[] = [];
  await session.bindExtensions({ onError: error => warnings.push(error.error) });
  return { dir, settingsPath, settings, settingsManager, runtime, history, session, requests, payloads, warnings,
    removeLarge() { runtime.unregisterProvider(fixtureProvider); register(false); },
    failNextRequest(error = "fixture summary failure") { failNextRequest = error; },
    onSummary(handler: (message: AssistantMessage) => void) { onSummary = handler; },
    callToolNext(steer?: string) { callToolNext = true; steerDuringTool = steer; },
    measureNext(tokens: number) { nextUsage = tokens; },
    countedTool(tokens: number, options: { failSummary?: boolean; onTool?: () => Promise<void>; outputTokens?: number } = {}) {
      callToolNext = true; nextUsage = tokens; toolOutput = "t".repeat((options.outputTokens ?? 209) * 4);
      failAfterTool = !!options.failSummary; onTool = options.onTool;
    },
    appendContext(text: string) { custom = text; },
    get toolExecutions() { return toolExecutions; }, get summaries() { return summaries; } };
}

function autoModel(runtime: ModelRuntime) {
  const auto = runtime.getModel("sassywares", scopedId);
  expect(auto?.api).toBe("pi-virtual");
  return auto!;
}

const race = "Investigate a race in a multi-process job queue. A worker can crash after a payment succeeds but before acknowledgement. Design a recovery protocol that prevents duplicate charges, give a counterexample to a naive solution, and specify a deterministic concurrency test. Do not modify any files.";

async function codexModels() {
  const file = resolve(import.meta.dir, "../node_modules/@earendil-works/pi-ai/dist/providers/data/openai-codex.json");
  return Object.values(JSON.parse(await readFile(file, "utf8"))["openai-codex-responses"]) as any[];
}

test("Pi session supplies user reason and physical predecessor: immediate remedy, then retain on a brief dip", async () => {
  // Use installed IDs and prices but the same offline fixture stream for every response.
  const f = await fixture(true, undefined, undefined, await codexModels());
  const auto = f.runtime.getModel("sassywares", "pinkshift-openai-codex")!;
  await f.session.setModel(auto);
  for (const prompt of ["Hello!", race, "Summarize that"]) await f.session.prompt(prompt);
  expect(f.requests).toEqual(["gpt-6-luna", "gpt-6.3-astra", "gpt-6.3-astra"]);
  expect(f.summaries).toBe(0);
});

test("Pi dispatches both explanation commands locally without prompting or adding history", async () => {
  const f = await fixture(false);
  const notices: string[] = [];
  f.session.extensionRunner.setUIContext({ notify: (text: string) => notices.push(text) } as never, "rpc");
  await f.session.setModel(autoModel(f.runtime));
  await f.session.prompt("/pinkshift explain full");
  expect(notices.pop()).toBe("No Pinkshift route to explain yet.");
  await f.session.prompt("Hello PRIVATE-PROMPT");
  expect(notices).toEqual([]);
  const entries = f.history.getEntries().length;
  await f.session.prompt("/pinkshift explain");
  await f.session.prompt("/pinkshift explain full");
  expect(notices).toHaveLength(2);
  for (const notice of notices) {
    expect(notice).toMatch(/Model +fixture-1m\nProvider +pinkshift-fixture/);
    expect(notice).not.toMatch(/PRIVATE-PROMPT|fixture-only|\x1b/);
  }
  expect(notices[0]).toContain("/pinkshift explain full");
  expect(notices[0]).not.toContain(small);
  expect(notices[1]).toContain("Candidates by provider");
  expect(notices[1]).toContain(small);
  expect(f.history.getEntries()).toHaveLength(entries);
  expect(f.requests).toEqual([large]);
});

test("SDK steering after a tool result stays bound until the response completes", async () => {
  const f = await fixture(true, undefined, undefined, await codexModels());
  await f.session.setModel(f.runtime.getModel("sassywares", "pinkshift-openai-codex")!);
  f.callToolNext(race);
  await f.session.prompt("Hello!");
  expect(f.toolExecutions).toBe(1);
  expect(f.payloads[1].slice(-2).map((m: any) => m.role)).toEqual(["toolResult", "user"]);
  expect(f.payloads[1].at(-1).content[0].text).toBe(race);
  expect(f.requests).toEqual(["gpt-6-luna", "gpt-6-luna"]);
  await f.session.prompt(race);
  expect(f.requests.at(-1)).toBe("gpt-6.3-astra");
  expect(f.summaries).toBe(0);
});

test("SDK appended extension context reaches the model but never the classifier or workload votes", async () => {
  const f = await fixture(true, undefined, undefined, await codexModels());
  await f.session.setModel(f.runtime.getModel("sassywares", "pinkshift-openai-codex")!);
  const payloads: unknown[] = [];
  Object.assign(f.runtime, {
    getAvailableOfType: async () => [{ provider: "openai-codex", cost: { input: 0, output: 0 } }],
    classify: async (_: unknown, payload: any) => {
      payloads.push(payload.state);
      return { stopReason: "stop", answers: { difficulty: { type: "choice", choice: "simple" } } };
    },
  });
  const sentinel = "PRIVATE EXTENSION SENTINEL: additional background context";
  const brief = "Consider several alternative approaches to this task";
  f.appendContext(sentinel);
  for (const prompt of ["Hello!", brief, "Investigate the import bug", "Now debug the API parser"]) await f.session.prompt(prompt);
  expect(f.payloads.map(messages => messages.at(-1).content[0].text)).toEqual(Array(4).fill(sentinel));
  expect(payloads).toEqual([{ task: brief }]);
  expect(f.requests).toEqual(["gpt-6-luna", "gpt-6-luna", "gpt-6-luna", "gpt-6.3-astra"]);
  expect(f.summaries).toBe(0);
});

test("Pi session switches for sustained changes, not generic spikes or brief follow-ups", async () => {
  const f = await fixture(true, undefined, undefined, await codexModels());
  await f.session.setModel(f.runtime.getModel("sassywares", "pinkshift-openai-codex")!);
  for (const prompt of ["Hello!", "This is complex", "Format the title", "Investigate a bug in the import function",
    "Now debug the API response parser", "Summarize that", "Format these labels", "Also rename the heading"]) {
    await f.session.prompt(prompt);
  }
  const luna = "gpt-6-luna", astra = "gpt-6.3-astra";
  expect(f.requests).toEqual([luna, luna, luna, luna, astra, astra, astra, luna]);
  expect(f.summaries).toBe(0);
});

test("public Auto routes distinguish all 11 Pi Codex entries and explain affinity quietly", async () => {
  const dir = await scratchDir();
  const installed = await codexModels();
  expect(installed).toHaveLength(11);
  let models = installed;
  const registry = { getAll: () => models, getAvailable: () => models, hasConfiguredAuth: () => true };
  const handlers = new Map<string, Function>();
  const notices: string[] = [];
  let route!: Function, command!: Function;
  pinkshift({ on: (name: string, f: Function) => handlers.set(name, f),
    registerCommand: (_: string, c: any) => { command = c.handler; }, unregisterVirtualModel() {},
    registerVirtualModel: (m: any) => { if (m.id === "pinkshift-openai-codex") route = m.route; },
  } as never);
  const ctx = { cwd: dir, modelRegistry: registry, ui: { notify: (s: string) => notices.push(s) } };
  await handlers.get("session_start")!({}, ctx);
  const run = (text: string, previous?: unknown) => {
    const messages = [{ role: "user", content: [{ type: "text", text }], timestamp: 0 }];
    return route({ reason: "user", previous, thinkingLevel: "high", messages }, projectedContext(ctx, messages));
  };
  const greeting = await run("Hello!");
  expect(greeting.model.id).toBe("gpt-6-luna");
  expect((await run(race)).model.id).toBe("gpt-6.3-astra");
  expect(notices).toEqual([]);
  await command("explain", ctx);
  const summary = notices.pop()!;
  expect(summary).toMatch(/Model +gpt-6.3-astra\nProvider +openai-codex\nThinking +high\nTask +demanding coding/);
  expect(summary).toContain("11 eligible · 0 excluded");
  expect(summary).not.toMatch(/payment|gpt-6-luna|Terminal-Bench|quality uncertain/);
  await command("explain full", ctx);
  expect(notices[0]).toContain("demanding coding");
  expect(notices[0]).toContain("remaining subscription capacity unknown");
  expect(notices[0]).toContain("Terminal-Bench 4.1 67.3%");
  expect(notices.pop()).not.toContain("payment");
  const demanding = await run("Now " + race, greeting);
  expect(demanding.model.id).toBe("gpt-6.3-astra");
  await command("explain", ctx);
  expect(notices.pop()).toMatch(/Decision +Switched from openai-codex\/gpt-6-luna\nReason +specific failure/);
  expect((await run("Summarize that", demanding)).model).toBe(demanding.model);
  await command("explain full", ctx);
  expect(notices[0]).toMatch(/Decision +Stayed\nReason +lighter work not sustained/);
  expect(notices.pop()).toMatch(/Previous +openai-codex\/gpt-6.3-astra\nWorkload +-0\.15/);
  expect((await run("This is complex", greeting)).model).toBe(greeting.model);
  await command("explain", ctx);
  expect(notices.pop()).toContain("insufficient evidence of sustained demanding work");
  models = installed.filter(model => ["gpt-6-luna", "gpt-6.2-sol"].includes(model.id));
  expect((await run(race, greeting)).model).toBe(greeting.model);
  await command("explain", ctx);
  expect(notices[0]).toContain("quality uncertain on retained route");
  expect(notices.pop()).toContain("no eligible proven quality match");
  expect((await run(race)).model.id).toBe("gpt-6.2-sol");
  expect(notices).toEqual([]);
  await command("explain", ctx);
  expect(notices.pop()).toContain("quality uncertain: no proven match; best eligible fallback");
  models = [{ ...greeting.model, id: "unlisted" }];
  expect((await run(race)).model.id).toBe("unlisted");
  await command("explain full", ctx);
  expect(notices[0]).toContain("no catalog coverage");
  expect(notices.pop()).toContain("quality uncertain");
  const learner = new RouterLearning(join(dir, "pinkshift"), dir);
  for (let i = 0; i < 10; i++) await learner.observe("openai-codex/unlisted", "coding:complex", "validated-good");
  models = [...installed, ...models];
  expect((await run(race)).model.id).toBe("unlisted");
  expect((await run("Hello!")).model.id).toBe("gpt-6-luna");
  await handlers.get("session_shutdown")!({}, ctx);
});

function projectedContext(ctx: object, messages: unknown[]) {
  return { ...ctx, sessionManager: { buildSessionProjection: () => ({ messages }) } };
}

describe("F6 route classifier integration", () => {
  test("classifier errors and timeouts fall back without blocking a new task", async () => {
    const f = await fixture(false);
    const physical = f.runtime.getModel(provider, small)!;
    const handlers = new Map<string, Function>();
    let route!: Function;
    pinkshift({ on: (name: string, handler: Function) => handlers.set(name, handler), registerCommand: () => {},
      registerVirtualModel: (model: any) => { if (model.id === scopedId) route = model.route; } } as never);
    let calls = 0;
    const registry = { getAll: () => [physical], getAvailable: () => [physical], hasConfiguredAuth: () => true,
      getAvailableOfType: async () => [{ provider, cost: { input: 1, output: 1 } }],
      classify: async (_model: any, _payload: any, options: any) => {
        calls++;
        if (calls === 1) throw new Error("classifier failed");
        if (calls === 2) return new Promise((resolve) => options.signal.addEventListener("abort", () => resolve(undefined)));
        return { stopReason: "stop", answers: { difficulty: { type: "choice", choice: "simple" } } };
      } };
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const run = (suffix: string) => {
      const messages = [{ role: "user", content: [{ type: "text", text: `Consider several alternative approaches for task ${suffix}` }] }];
      return route({ messages, thinkingLevel: "off", reason: "user" }, projectedContext({ cwd: f.dir, modelRegistry: registry }, messages));
    };
    const failures = counters.failures;
    expect((await run("alpha")).model.id).toBe(small);
    expect((await run("beta")).model.id).toBe(small);
    expect((await run("gamma")).model.id).toBe(small);
    // A timeout can consume slightly more than its reserved latency, exhausting
    // the shared pool before the third classifier is dispatched.
    expect(calls).toBeGreaterThanOrEqual(2);
    expect(calls).toBeLessThanOrEqual(3);
    expect(counters.failures - failures).toBeGreaterThanOrEqual(2);
  }, 5000);

  test("cold fallback, scoped classifier, bounded payload, history and budget attribution", async () => {
    const f = await fixture(false);
    const physical = f.runtime.getModel(provider, small)!;
    const handlers = new Map<string, Function>();
    let route!: Function, command!: Function;
    pinkshift({ on: (name: string, handler: Function) => handlers.set(name, handler), registerCommand: (_: string, c: any) => { command = c.handler; },
      registerVirtualModel: (model: any) => { if (model.id === scopedId) route = model.route; } } as never);
    const classifier = { provider, cost: { input: 1, output: 1 } };
    let available: any[] = [];
    const payloads: any[] = [];
    const registry = { getAll: () => [physical], getAvailable: () => [physical], hasConfiguredAuth: () => true,
      getAvailableOfType: async () => available,
      classify: async (_model: any, payload: any) => { payloads.push(payload); return { stopReason: "stop", answers: { difficulty: { type: "choice", choice: "complex" } }, usage: { cost: { total: 0.0002 } } }; } };
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const run = (text: string, history: any[] = [], cwd = f.dir) => {
      const messages = [...history, { role: "user", content: [{ type: "text", text }] }];
      return route({ messages, thinkingLevel: "off", reason: "user" }, projectedContext({ cwd, modelRegistry: registry }, messages));
    };
    const before = { calls: counters.calls, reported: counters.reportedDollars, writes: counters.storageWrites };
    await run("Consider several alternative approaches for this particular task zero", [], join(f.dir, "cold"));
    available = [{ ...classifier, provider: "excluded" }];
    await run("Consider several alternative approaches for this particular task one", [], join(f.dir, "excluded"));
    expect(payloads).toHaveLength(0);
    available = [classifier];
    const untrusted = { role: "user", content: [{ type: "text", text: "PRIVATE EXTENSION SENTINEL: additional background context" }] };
    const ctx = { cwd: f.dir, modelRegistry: registry };
    const unavailable = { ...ctx, sessionManager: { buildSessionProjection() { throw new Error("unavailable"); } } };
    for (const context of [ctx, unavailable, projectedContext(ctx, [{ ...untrusted }]), projectedContext(ctx, [{ role: "custom" }])]) {
      await route({ reason: "user", messages: [untrusted], thinkingLevel: "off" }, context);
    }
    expect(payloads).toHaveLength(0);
    const text = "Consider several alternative approaches for this particular task two";
    await run(text);
    await run("also consider another detail");
    expect(payloads).toHaveLength(1);
    expect(payloads[0].state).toEqual({ task: text });
    const notices: string[] = [];
    for (const args of ["explain", "explain full"]) await command(args, { ui: { notify: (s: string) => notices.push(s) } });
    // The latest local assessment didn't call the classifier. The totals include the earlier call.
    expect(notices[0]).toContain(`${before.calls + 1} call`);
    expect(notices[0]).toContain(`$${counters.estimatedDollars.toFixed(6)} estimated (cumulative)`);
    expect(notices[1]).toContain(`Reported    $${(before.reported + 0.0002).toFixed(6)}`);
    expect(notices.join("")).not.toMatch(/alternative approaches|another detail/);
    const learner = new RouterLearning(join(f.dir, "pinkshift"), f.dir);
    for (let i = 0; i < 10; i++) await learner.observe(`${provider}/${small}`, "complex", "validated-good");
    const seededWrites = counters.storageWrites;
    const prior = { role: "user", content: [{ type: "text", text: "private history ".repeat(500) }] };
    await run("Consider several alternative approaches for this particular task three", [prior]);
    expect(payloads).toHaveLength(2);
    expect(JSON.stringify(payloads[1])).not.toContain("private history");
    expect(JSON.stringify(payloads[1]).length).toBe(JSON.stringify(payloads[0]).length + 2);
    await run("Consider several alternative approaches for this particular task four");
    await run("Consider several alternative approaches for this particular task five");
    expect(payloads).toHaveLength(CAPS.calls);
    expect(counters.calls - before.calls).toBe(CAPS.calls);
    expect(counters.reportedDollars - before.reported).toBeCloseTo(0.0006);
    expect(seededWrites - before.writes).toBe(10);
    expect(counters.storageWrites).toBe(seededWrites);
  });
});

describe("P1 real Pi SDK with disposable fake catalog", () => {
  for (const cold of [true, false]) test(`startup resolves CLI and defaults before dynamic registration (cold snapshot: ${cold})`, async () => {
    const dir = await scratchDir();
    const config = {
      api: "openai-completions" as const, baseUrl: "https://invalid.invalid", apiKey: "fixture-only",
      models: [{ id: small, name: small, reasoning: false, input: ["text" as const],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 272_000, maxTokens: 8192 }],
    };
    // File providers start cold; registering a provider directly populates Pi's snapshot.
    const modelsPath = join(dir, "models.json");
    if (cold) await writeFile(modelsPath, JSON.stringify({ providers: { [provider]: config } }));
    const runtime = await ModelRuntime.create({
      authPath: join(dir, "auth.json"), modelsPath: cold ? modelsPath : null, refreshOnCreate: false, allowModelNetwork: false,
    });
    cleanups.push(() => runtime.dispose());
    if (!cold) runtime.registerProvider(provider, config);
    const settingsManager = SettingsManager.inMemory({ defaultProvider: "sassywares", defaultModel: cold ? scopedId : "pinkshift" });
    const loader = new DefaultResourceLoader({
      cwd: dir, agentDir: dir, settingsManager, additionalExtensionPaths: [extension],
      noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    });
    await loader.reload();
    expect(loader.getExtensions().errors).toEqual([]);
    expect(runtime.getAvailableSnapshot().some(model => model.provider === provider)).toBe(!cold);
    const cli = (cliModel: string) => resolveCliModel({ cliModel, modelRuntime: runtime });
    expect(cli(`${provider}/${small}`).model?.id).toBe(small);
    for (const id of ["pinkshift", scopedId]) {
      expect(cli(`sassywares/${id}`).error).toContain("not found");
    }
    const { session, modelFallbackMessage } = await createAgentSession({
      cwd: dir, agentDir: dir, modelRuntime: runtime, resourceLoader: loader,
      sessionManager: SessionManager.inMemory(dir), settingsManager, noTools: true,
    });
    cleanups.push(async () => { session.dispose(); });
    // Pi cannot resolve a dynamic default here. Do not override its fallback on bind.
    if (cold) expect(modelFallbackMessage).toContain("No models available");
    else expect(session.model?.id).toBe(small);
    const initial = session.model;
    await session.bindExtensions({});
    expect(session.model).toEqual(initial);
    for (const id of ["pinkshift", scopedId]) {
      const current = runtime.getModel("sassywares", id);
      expect(current?.api).toBe("pi-virtual");
      expect(cli(`sassywares/${id}`).model).toBe(current);
    }
    await session.setModel(autoModel(runtime));
    expect(session.model?.id).toBe(scopedId);
  });

  test("general Auto fails closed until enrollment and honors project restrictions", async () => {
    const f = await fixture(false);
    const general = f.runtime.getModel("sassywares", "pinkshift")!;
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
      registerVirtualModel: (model: { id: string; route: Function }) => routes.set(model.id, model.route) } as never);
    let authorized = true;
    const models = [first, second, third, { ...first, provider: "auto" }, { ...first, provider: "provider-auto" }];
    const registry = { getAll: () => models, getAvailable: () => models, hasConfiguredAuth: () => authorized };
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    await mkdir(join(f.dir, "pinkshift"), { recursive: true });
    await writeFile(join(f.dir, "pinkshift", "config.json"), JSON.stringify({ providers: [provider, "fixture-second"] }));
    await mkdir(join(f.dir, ".pi"), { recursive: true });
    await writeFile(join(f.dir, ".pi", "pinkshift.json"), JSON.stringify({ providers: [provider, "fixture-third", "auto"] }));
    const request = { messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }], thinkingLevel: "off" };
    const ctx = { cwd: f.dir, modelRegistry: registry };
    expect((await routes.get("pinkshift")!(request, ctx)).model.provider).toBe(provider);
    await expect(routes.get("pinkshift-fixture-second")!(request, ctx)).rejects.toThrow("prohibited");
    expect((await routes.get("pinkshift-fixture-third")!(request, ctx)).model.provider).toBe("fixture-third");
    expect((await routes.get("pinkshift-provider-auto")!(request, ctx)).model.provider).toBe("auto");
    await expect(routes.get("pinkshift-provider-provider-auto")!(request, ctx)).rejects.toThrow("prohibited");
    authorized = false;
    await expect(routes.get("pinkshift")!(request, ctx)).rejects.toThrow("no authenticated");
  });

  test("enrollment command saves explicitly and cancellation preserves files", async () => {
    const f = await fixture(false);
    let command: any;
    pinkshift({ on: () => {}, registerVirtualModel: () => {}, registerCommand: (name: string, options: unknown) => { if (name === "pinkshift") command = options; } } as never);
    const path = join(f.dir, "pinkshift", "config.json");
    const available = await f.runtime.getAvailable(provider);
    const keys = [" ", "\r"];
    const ctx = { mode: "tui", hasUI: true, modelRegistry: { getAll: () => available, getAvailable: () => available, hasConfiguredAuth: () => true },
      ui: {
        custom: (factory: Function) => new Promise(resolve => {
          const list = factory({ requestRender() {} }, {}, {}, resolve);
          for (const key of keys) list.handleInput(key);
        }),
        notify: () => {},
      } };
    await command.handler("", ctx);
    const saved = await readFile(path, "utf8");
    expect(JSON.parse(saved)).toEqual({ providers: [provider] });
    await f.session.reload();
    expect(f.runtime.getModel("sassywares", "pinkshift")).toBeDefined();
    expect(await readFile(path, "utf8")).toBe(saved);
    keys[1] = "\x1b";
    await command.handler("enroll", ctx);
    expect(await readFile(path, "utf8")).toBe(saved);
    const fresh = await fixture(false, f.dir);
    await fresh.session.setModel(fresh.runtime.getModel("sassywares", "pinkshift")!);
    await fresh.session.prompt("persisted enrollment");
    expect(fresh.requests).toEqual([large]);
    expect(await readFile(f.settingsPath, "utf8")).toBe(f.settings);
  });

  test("general Auto gets a free namespace when physical sassywares exists", async () => {
    const f = await fixture(false);
    const physical = { ...f.runtime.getModel(provider, small)!, provider: "sassywares" };
    const handlers = new Map<string, Function>();
    const registered: any[] = [];
    pinkshift({ on: (name: string, handler: Function) => handlers.set(name, handler), registerCommand: () => {},
      registerVirtualModel: (model: unknown) => registered.push(model) } as never);
    // This SDK stub does not apply the factory queue to its registry.
    registered.length = 0;
    const registry = { getAll: () => [physical, { ...physical, provider: "sassywares-general" }], getAvailable: () => [physical], hasConfiguredAuth: () => true };
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    expect(registered.map(model => [model.provider, model.id])).toEqual([["sassywares-general-2", "pinkshift"], ["sassywares-general-2", "pinkshift-sassywares"]]);
    const general = registered.find((model) => model.name === "pinkshift");
    expect(general.provider).toBe("sassywares-general-2");
    await mkdir(join(f.dir, "pinkshift"), { recursive: true });
    await writeFile(join(f.dir, "pinkshift", "config.json"), JSON.stringify({ providers: ["sassywares"] }));
    expect((await general.route({ messages: [], thinkingLevel: "off" }, { cwd: f.dir, modelRegistry: registry })).model.provider).toBe("sassywares");
  });

  for (const mode of ["enabled", "disabled", "failed", "override"] as const) {
    test(`500K/128K: compact before a measured tool continuation hits the dispatch limit (${mode})`, async () => {
      const id = "gpt-6-terra";
      const overrides = mode === "override" ? { modelOverrides: { "sassywares/pinkshift-openai-codex": { keepRecentTokens: 400_000 } } } : {};
      const f = await fixture(mode !== "disabled", undefined, overrides, [
        { id, contextWindow: 500_000, maxTokens: 128_000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
      ]);
      await f.session.setModel(f.runtime.getModel("sassywares", "pinkshift-openai-codex")!);
      f.session.extensionRunner.setUIContext({ notify: (text: string) => f.warnings.push(text) } as never, "rpc");
      // A response on the active branch measured the old prefix; the next input is 370649.
      await f.session.prompt("old".repeat(200_000));
      f.history.appendMessage({ role: "user", content: "recent".repeat(15_000), timestamp: 2 });
      f.history.appendMessage({ role: "assistant", content: [{ type: "text", text: "ok" }], api: "openai-completions",
        provider: "openai-codex", model: id, stopReason: "stop", timestamp: 3,
        usage: { input: 370_647, output: 1, totalTokens: 370_648, cacheRead: 0, cacheWrite: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
      f.countedTool(372_017, { failSummary: mode === "failed" });
      await f.session.prompt("tool");
      expect(f.toolExecutions).toBe(1);
      expect(estimateInput(f.payloads[1])).toBe(370_649);
      const entries = f.history.getEntries();
      const tool = entries.find(e => e.type === "message" && e.message.role === "toolResult");
      expect(tool?.type === "message" && estimateTokens(tool.message)).toBe(209);
      const checkpoints = entries.filter(e => e.type === "compaction");
      if (mode === "failed") expect(f.warnings.join(" ")).toContain("fixture summary failure");
      else expect(f.warnings).toEqual([]);
      if (mode === "enabled") {
        expect(checkpoints).toHaveLength(1);
        expect(f.requests).toEqual([id, id, id, id]); // old turn, tool call, summary, natural continuation
        expect(f.payloads[2].some((m: any) => m.role === "toolResult")).toBe(false);
        expect(f.payloads[3].some((m: any) => m.role === "toolResult")).toBe(true);
        expect(f.payloads[3].reduce((n: number, m: any) => n + estimateTokens(m), 0)).toBeLessThan(30_000);
        expect((f.session.messages.at(-1) as any).stopReason).toBe("stop");
      } else {
        expect(checkpoints).toHaveLength(0);
        expect(f.requests).toEqual(mode === "failed" ? [id, id, id] : [id, id]);
        const error = (f.session.messages.at(-1) as any).errorMessage;
        expect(error).toContain("372226");
        expect(error).toContain("500000");
        expect(error).toContain("128000");
        expect(error).toContain("/compact");
        expect(error).not.toContain("no authenticated");
      }
    });
  }

  for (const [label, window, output, measured, reserveTokens] of [
    ["exact strict equality", 500_000, 128_000, 371_999, 128_000],
    ["growing 20% reserve", 1_000_000, 8192, 830_000, 166_000],
    ["zero allowance at the last token", 500_000, 128_000, 371_999, 0],
  ] as const) test(`projects headroom through the next request: ${label}`, async () => {
    const id = "fixture-boundary";
    const f = await fixture(true, undefined, {
      modelOverrides: { "sassywares/pinkshift-openai-codex": { reserveTokens } },
    }, [{ id, contextWindow: window, maxTokens: output, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }]);
    await f.session.setModel(f.runtime.getModel("sassywares", "pinkshift-openai-codex")!);
    f.history.appendMessage({ role: "user", content: "old".repeat(30_000), timestamp: 1 });
    f.measureNext(measured);
    await f.session.prompt("recent".repeat(15_000));
    expect(f.history.getEntries().filter(e => e.type === "compaction")).toHaveLength(1);
    await f.session.prompt("x");
    expect(f.requests).toEqual([id, id, id]);
    expect(await readFile(f.settingsPath, "utf8")).toBe(f.settings);
  });

  for (const mode of ["accepted", "error", "aborted", "cancelled", "length", "empty", "malformed", "verbose", "revoked"] as const) {
    test(`one paid summary at overlapping native threshold, including discarded usage: ${mode}`, async () => {
      const f = await fixture(true);
      await f.session.setModel(autoModel(f.runtime));
      f.history.appendMessage({ role: "user", content: "old".repeat(40_000), timestamp: 1 });
      f.measureNext(990_000);
      f.onSummary(message => {
        message.usage.input = 123;
        message.usage.totalTokens = 124;
        message.usage.cost.input = message.usage.cost.total = 0.25;
        if (mode === "cancelled") f.session.agent.abort();
        if (mode === "revoked") f.removeLarge();
        if (mode === "length" || mode === "aborted" || mode === "error") message.stopReason = mode;
        if (mode === "empty") message.content = [{ type: "text", text: "  " }];
        if (mode === "malformed") message.content = [{ type: "text", text: 123 as never }];
        if (mode === "verbose") message.content = [{ type: "text", text: "x".repeat(130_000) }];
      });
      await f.session.prompt("recent".repeat(15_000));
      expect(f.requests).toEqual([large, large]);
      const entries = f.history.getEntries();
      expect(entries.filter(e => e.type === "compaction")).toHaveLength(mode === "accepted" ? 1 : 0);
      expect(entries.filter(e => e.type === "usage")).toHaveLength(mode === "accepted" ? 0 : 1);
      const stats = f.session.getSessionStats();
      expect(stats.tokens.total).toBe(990_124);
      expect(stats.cost).toBe(0.25);
      if (mode !== "accepted") expect(f.session.messages.some(m => m.role === "user" && m.content === "old".repeat(40_000))).toBe(true);
    });
  }

  test("a shorter summary still must fit together with the retained tail", async () => {
    const f = await fixture(true, undefined, { keepRecentTokens: 100_000 }, [
      { id: "fixture-tight", contextWindow: 200_000, maxTokens: 60_000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
    ]);
    await f.session.setModel(f.runtime.getModel("sassywares", "pinkshift-openai-codex")!);
    f.history.appendMessage({ role: "user", content: "old".repeat(60_000), timestamp: 1 });
    f.history.appendMessage({ role: "user", content: "x".repeat(360_000), timestamp: 2 });
    f.countedTool(141_000, { outputTokens: 24_000 });
    f.onSummary(message => { message.content = [{ type: "text", text: "y".repeat(120_000) }]; });
    await f.session.prompt("tool");
    expect(f.requests).toHaveLength(2);
    expect(f.toolExecutions).toBe(1);
    expect(f.history.getEntries().some(e => e.type === "compaction")).toBe(false);
    expect((f.session.messages.at(-1) as any).errorMessage).toContain("tool continuation");
  });

  test("editing the projected prefix invalidates old measurements, not later responses", async () => {
    const f = await fixture(false);
    await f.session.setModel(autoModel(f.runtime));
    f.measureNext(900_000);
    await f.session.prompt("x".repeat(500_000));
    const first = f.history.getBranch().find(e => e.type === "message" && e.message.role === "user")!;
    f.history.appendContextEdit(first.id, { content: "replacement" });
    f.measureNext(910_000);
    await f.session.prompt("continue");
    expect(f.requests).toEqual([large, large]);
    expect(f.payloads[1].some((m: any) => m.content === "replacement")).toBe(true);
    await f.session.prompt("another");
    expect(f.requests).toHaveLength(2);
    expect((f.session.messages.at(-1) as any).errorMessage).toContain("910002");
  });

  test("invalid ordinary or selection-specific settings never authorize a summary", async () => {
    const selection = { provider: "sassywares", id: scopedId };
    const key = `sassywares/${scopedId}`;
    for (const compaction of [
      { reserveTokens: -1, modelOverrides: { [key]: { reserveTokens: 1 } } },
      { keepRecentTokens: 0.5 },
      { modelOverrides: { [key]: [] } },
      { modelOverrides: { [key]: { reserveTokens: Number.MAX_SAFE_INTEGER + 1 } } },
      { modelOverrides: { [key]: { keepRecentTokens: "1" } } },
    ]) {
      const warnings: string[] = [];
      const pi = { getSettings: () => ({ compaction }) };
      const ctx = { ui: { notify: (message: string) => warnings.push(message) } };
      const event = { entries: [], context: { pendingMessages: [] } };
      expect(await checkpoint(pi as never, ctx as never, event as never, { selection } as never,
        () => { throw new Error("unexpected summary"); })).toBeUndefined();
      expect(warnings.join(" ")).toContain("Invalid compaction.");
    }
  });

  test("a transient continuation retries after a checkpoint without replaying the tool", async () => {
    const f = await fixture(true);
    f.settingsManager.applyOverrides({ retry: { enabled: true, baseDelayMs: 1, maxRetries: 1 } });
    await f.session.setModel(autoModel(f.runtime));
    f.history.appendMessage({ role: "user", content: "old".repeat(40_000), timestamp: 1 });
    f.history.appendMessage({ role: "user", content: "recent".repeat(15_000), timestamp: 2 });
    f.countedTool(830_000);
    f.onSummary(() => f.failNextRequest("HTTP 503 overloaded"));
    await f.session.prompt("tool");
    expect(f.requests).toEqual([large, large, large, large]);
    expect(f.toolExecutions).toBe(1);
    expect(f.history.getEntries().filter(e => e.type === "compaction")).toHaveLength(1);
    for (const payload of f.payloads.slice(2)) {
      expect(payload.filter((m: any) => m.role === "toolResult")).toHaveLength(1);
      expect(payload.some((m: any) => m.stopReason === "error")).toBe(false);
    }
    expect((f.session.messages.at(-1) as any).stopReason).toBe("stop");
    expect(await readFile(f.settingsPath, "utf8")).toBe(f.settings);
  });

  test("a completed answer can checkpoint without scheduling any extra turn", async () => {
    const f = await fixture(true);
    await f.session.setModel(autoModel(f.runtime));
    await f.session.prompt("old".repeat(80_000));
    // This model's 20% growth reserve dominates its 8K output limit.
    f.measureNext(830_000);
    await f.session.prompt("recent".repeat(15_000));
    expect(f.requests).toEqual([large, large, large]);
    expect(f.history.getEntries().filter(e => e.type === "compaction")).toHaveLength(1);
    await f.session.prompt("next");
    expect(f.requests).toHaveLength(4);
    expect(f.history.getEntries().filter(e => e.type === "compaction")).toHaveLength(1);
  });

  for (const mode of ["early", "small reserve", "physical", "revoked"] as const) {
    test(`200K/60K: conditional checkpoint before the next turn (${mode})`, async () => {
      const id = "fixture-200k";
      const settings = mode === "small reserve" ? { modelOverrides: { "sassywares/pinkshift-openai-codex": { reserveTokens: 2000 } } } : {};
      const f = await fixture(true, undefined, settings, [
        { id, contextWindow: 200_000, maxTokens: 60_000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } },
      ]);
      if (mode !== "physical") await f.session.setModel(f.runtime.getModel("sassywares", "pinkshift-openai-codex")!);
      f.history.appendMessage({ role: "user", content: "old".repeat(80_000), timestamp: 1 });
      f.history.appendMessage({ role: "user", content: "recent".repeat(15_000), timestamp: 2 });
      // Still routable, but another default-sized chunk would cross 140K.
      f.countedTool(130_000, mode === "revoked" ? { onTool: async () => {
        await mkdir(join(f.dir, ".pi"), { recursive: true });
        await writeFile(join(f.dir, ".pi", "pinkshift.json"), JSON.stringify({ providers: [] }));
      } } : {});
      const before = await readFile(f.settingsPath, "utf8");
      await f.session.prompt("tool");
      expect(await readFile(f.settingsPath, "utf8")).toBe(before);
      expect(f.toolExecutions).toBe(1);
      expect(f.history.getEntries().filter(e => e.type === "compaction")).toHaveLength(mode === "early" ? 1 : 0);
      expect(f.requests).toEqual(mode === "early" ? [id, id, id] : mode === "revoked" ? [id] : [id, id]);
      if (mode === "revoked") expect((f.session.messages.at(-1) as any).errorMessage).toContain("prohibited");
    });
  }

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
    expect(last && "errorMessage" in last ? last.errorMessage : "").toContain("estimated input");
  });

  for (const mode of ["short", "long", "failed", "disabled"] as const) test(`450K target loss requires deliberate recovery: ${mode}`, async () => {
    const f = await fixture(mode !== "disabled", undefined, { keepRecentTokens: mode === "long" ? 300_000 : 1_000 });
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
      expect((f.session.messages.at(-1) as any).errorMessage).toContain("estimated input");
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
      expect((f.session.messages.at(-1) as any).errorMessage).toContain("estimated input");
      const input = f.session.messages.reduce((sum, message) => sum + estimateTokens(message), 0);
      expect(input + Math.max(16384, 8192, Math.ceil(input * 0.2))).toBeGreaterThanOrEqual(272_000);
    }
    expect(f.summaries).toBe(1);
  });

  test("explicit recovery does not replay a completed SDK tool", async () => {
    const f = await fixture(true, undefined, { keepRecentTokens: 1_000 });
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
      registerVirtualModel: (model: { id: string; route: Function }) => { if (model.id === scopedId) route = model.route; } } as never);
    const smallModel = f.runtime.getModel(provider, small)!;
    const largeModel = f.runtime.getModel(provider, large)!;
    let models = [smallModel, largeModel];
    const registry = { getAll: () => models, getAvailable: () => models, hasConfiguredAuth: () => true };
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const ctx = { cwd: f.dir, modelRegistry: registry };
    const previous = { model: smallModel, thinkingLevel: "off" };
    const toolResult = { role: "toolResult", toolCallId: "completed-once", toolName: "fixture", content: [{ type: "text", text: "done" }], isError: false, timestamp: 0 };
    const request = { reason: "continuation", previous, thinkingLevel: "off", messages: [toolResult] };
    expect((await route(request, ctx)).model.id).toBe(small);
    models = [largeModel];
    await expect(route(request, ctx)).rejects.toThrow("tool continuation");
    await expect(route({ ...request, reason: "user", messages: [toolResult, { role: "user", content: race }] }, ctx))
      .rejects.toThrow("tool continuation");
    models = [smallModel, largeModel];
    const longTail = { ...request, messages: [{ role: "user", content: [{ type: "text", text: "x".repeat(1_800_000) }] }, toolResult] };
    await expect(route(longTail, ctx)).rejects.toThrow("tool continuation");
    await expect(route({ ...request, previous: undefined }, ctx)).rejects.toThrow("tool continuation");
    expect((await route({ ...longTail, messages: [longTail.messages[0]] }, ctx)).model.id).toBe(large);
    expect(request.messages).toEqual([toolResult]);
    expect(f.requests).toEqual([]);
    await mkdir(join(f.dir, ".pi"), { recursive: true });
    await writeFile(join(f.dir, ".pi", "pinkshift.json"), JSON.stringify({ providers: [] }));
    await expect(route(request, ctx)).rejects.toThrow("prohibited");
    expect(f.requests).toEqual([]);
  });

  test("retry bounds, transient failover, and tool-bearing retries use public route shapes", async () => {
    const f = await fixture(false);
    const handlers = new Map<string, Function>();
    let route!: Function, command!: Function;
    pinkshift({ on: (name: string, handler: Function) => handlers.set(name, handler),
      registerCommand: (_: string, options: any) => { command = options.handler; },
      registerVirtualModel: (model: { id: string; route: Function }) => { if (model.id === scopedId) route = model.route; } } as never);
    const smallModel = f.runtime.getModel(provider, small)!;
    const largeModel = f.runtime.getModel(provider, large)!;
    let models = [smallModel, largeModel];
    const registry = { getAll: () => models, getAvailable: () => models, hasConfiguredAuth: () => true };
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const ctx = { cwd: f.dir, modelRegistry: registry };
    const user = { role: "user", content: [{ type: "text", text: "hello" }], timestamp: 0 };
    const failed = { model: largeModel, thinkingLevel: "off", message: { errorMessage: "HTTP 503 overloaded" } };
    const request = { reason: "retry", messages: [user], thinkingLevel: "off", failed };
    await handlers.get("before_agent_start")!();
    expect((await route(request, ctx)).model.id).toBe(large);
    expect((await route(request, ctx)).model.id).toBe(small);
    const notices: string[] = [];
    await command("explain full", { ui: { notify: (message: string) => notices.push(message) } });
    expect(notices[0]).toContain(`Switched from ${provider}/${large}`);
    expect(notices[0]).toContain(`Candidates by provider · 1 eligible\nIn scope    ${provider}\nProvider    ${provider}\n• ${small}\n\nExclusions · 1\n• ${provider}/${large} (unhealthy after transient retries)`);
    expect(notices[0]).not.toContain("503");
    expect((await route(request, ctx)).model.id).toBe(small);
    await expect(route(request, ctx)).rejects.toThrow("recovery limit");
    await handlers.get("before_agent_start")!();
    const toolResult = { role: "toolResult", toolCallId: "once", toolName: "fixture", content: [{ type: "text", text: "done" }], isError: false, timestamp: 0 };
    const toolRequest = { ...request, messages: [user, toolResult] };
    expect((await route(toolRequest, ctx)).model.id).toBe(large);
    expect((await route(toolRequest, ctx)).model.id).toBe(large);
    models = [smallModel];
    await expect(route(toolRequest, ctx)).rejects.toThrow("tool continuation");
    expect(toolRequest.messages).toEqual([user, toolResult]);
    expect(f.requests).toEqual([]);
  });

  for (const rating of ["good", "bad"]) test(`feedback ${rating} is attributed once, retryable on failure, and expires on unrelated turns`, async () => {
    const f = await fixture(false);
    const handlers = new Map<string, Function>();
    const commands = new Map<string, Function>();
    let route!: Function;
    pinkshift({ on: (name: string, handler: Function) => handlers.set(name, handler),
      registerCommand: (name: string, command: { handler: Function }) => commands.set(name, command.handler),
      registerVirtualModel: (model: { id: string; route: Function }) => { if (model.id === scopedId) route = model.route; } } as never);
    const model = f.runtime.getModel(provider, small)!;
    const registry = { getAll: () => [model], getAvailable: () => [model], hasConfiguredAuth: () => true };
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const request = { reason: "direct", messages: [{ role: "user", content: "hello" }], thinkingLevel: "off" };
    const ctx = { cwd: f.dir, modelRegistry: registry };
    const end = { message: { provider, model: small, stopReason: "stop" } };
    const notices: string[] = [];
    expect(commands.has("pinkshift-feedback")).toBe(false);
    const command = commands.get("pinkshift")!;
    const ui = { ui: { notify: (message: string) => notices.push(message) } };
    const original = RouterLearning.prototype.observe;
    const writes: Parameters<typeof original>[] = [];
    let fail = false;
    RouterLearning.prototype.observe = async (...args) => { writes.push(args); return !fail; };
    try {
      await handlers.get("before_agent_start")!();
      await route(request, ctx);
      await handlers.get("agent_settled")!();
      await handlers.get("turn_end")!(end);
      expect(writes).toHaveLength(0);
      await route(request, ctx);
      await handlers.get("turn_end")!(end);
      expect(writes).toHaveLength(0);
      await handlers.get("before_agent_start")!();
      await route(request, ctx);
      await handlers.get("turn_end")!(end);
      const feedback = `feedback ${rating}`;
      const usage = "Use /pinkshift feedback good|bad";
      await command(feedback, ui);
      expect(notices.at(-1)).toContain(usage);
      await handlers.get("agent_settled")!();
      for (const invalid of ["feedback", "feedback okay", "feedback good bad"]) {
        await command(invalid, ui);
        expect(notices.at(-1)).toContain(usage);
      }
      expect(writes).toHaveLength(1);
      const expected = [`${provider}/${small}`, writes[0][1], `validated-${rating}`];
      fail = true;
      await command(feedback, ui);
      expect(notices.at(-1)).toContain("could not be saved");
      fail = false;
      await command(feedback, ui);
      expect(notices.at(-1)).toContain("recorded");
      await command(feedback, ui);
      expect(notices.at(-1)).toContain(usage);
      expect(writes.slice(1)).toEqual([expected, expected]);
      await handlers.get("before_agent_start")!();
      await route(request, ctx);
      await handlers.get("turn_end")!(end);
      await handlers.get("turn_end")!(end);
      await handlers.get("agent_settled")!();
      await command(feedback, ui);
      expect(notices.at(-1)).toContain(usage);
      expect(writes).toHaveLength(4);
    } finally { RouterLearning.prototype.observe = original; }
  });

  test("threshold cancellation is limited to the virtual Auto model", async () => {
    const handlers = new Map<string, Function>();
    const physical = { provider, id: small, api: "openai-completions" };
    const virtual = new Map<string, typeof physical>();
    pinkshift({ on: (name: string, handler: Function) => handlers.set(name, handler), registerCommand: () => {},
      registerVirtualModel(model: typeof physical) { virtual.set(model.id, { ...model, api: "pi-virtual" }); },
      unregisterVirtualModel(_provider: string, id: string) { virtual.delete(id); } } as never);
    const modelRegistry = { getAll: () => [physical], getAvailable: () => [physical], hasConfiguredAuth: () => true,
      find: (_provider: string, id: string) => virtual.get(id) };
    await handlers.get("session_start")!({}, { modelRegistry });
    const before = (reason: string, model?: typeof physical) => handlers.get("session_before_compact")!({ reason }, { model, modelRegistry });
    const auto = virtual.get(scopedId)!;
    expect(await before("threshold", virtual.get("pinkshift"))).toEqual({ cancel: true });
    expect(await before("threshold", auto)).toEqual({ cancel: true });
    await handlers.get("before_agent_start")!();
    expect(await before("threshold", auto)).toBeUndefined();
    await handlers.get("turn_end")!({ message: { stopReason: "error" } });
    expect(await before("threshold", auto)).toEqual({ cancel: true });
    await handlers.get("agent_settled")!();
    expect(await before("threshold", auto)).toEqual({ cancel: true });
    for (const reason of ["manual", "overflow"]) {
      expect(await before(reason, auto)).toBeUndefined();
    }
    for (const model of [physical, { ...auto, api: "openai-completions" }, { ...auto, provider: "foreign" }, { ...auto, id: "pinkshift" }, undefined]) {
      expect(await before("threshold", model)).toBeUndefined();
    }
  });

  test("project restrictions and image and auth eligibility fail closed", async () => {
    const f = await fixture(false);
    const handlers = new Map<string, Function>();
    let route: Function | undefined;
    pinkshift({ on: (name: string, handler: Function) => handlers.set(name, handler),
      registerCommand: () => {},
      registerVirtualModel: (model: { id: string; route: Function }) => { if (model.id === scopedId) route = model.route; } } as never);
    const physical = f.runtime.getModel(provider, small)!;
    const registry = { getAll: () => [physical], getAvailable: () => [physical], hasConfiguredAuth: () => true };
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const request = { messages: [{ role: "user", content: [{ type: "text", text: "hello" }] }], thinkingLevel: "off" };
    const ctx = { cwd: f.dir, modelRegistry: registry };
    expect((await route!(request, ctx)).model.id).toBe(small);
    const image = [{ type: "image", data: "AA==", mimeType: "image/png" }];
    const projected = projectedContext(ctx, [...request.messages, { role: "custom", content: image }]);
    await expect(route!({ ...request, reason: "user", messages: [...request.messages, { role: "user", content: image }] }, projected))
      .rejects.toThrow("image input is unsupported");
    const configDir = join(f.dir, ".pi");
    await mkdir(configDir, { recursive: true });
    await writeFile(join(configDir, "pinkshift.json"), JSON.stringify({ providers: [] }));
    await expect(route!(request, ctx)).rejects.toThrow("prohibited");
    await writeFile(join(configDir, "pinkshift.json"), "{invalid");
    await expect(route!(request, ctx)).rejects.toThrow("invalid .pi/pinkshift.json");
    await writeFile(join(configDir, "pinkshift.json"), JSON.stringify({ providers: provider }));
    await expect(route!(request, ctx)).rejects.toThrow("invalid .pi/pinkshift.json");
    await rm(join(configDir, "pinkshift.json"));
    await expect(route!({ ...request, messages: [{ role: "user", content: [{ type: "image", data: "AA==", mimeType: "image/png" }] }] }, ctx)).rejects.toThrow("image input is unsupported");
    await expect(route!(request, { ...ctx, modelRegistry: { ...registry, hasConfiguredAuth: () => false } })).rejects.toThrow("no authenticated");
  });

  test("a late physical provider can reclaim a pair Pi would otherwise hide", async () => {
    const f = await fixture(false);
    f.runtime.registerProvider("sassywares", {
      api: "openai-completions", baseUrl: "https://invalid.invalid", apiKey: "fixture-only",
      models: [{ id: "pinkshift", name: "Physical", reasoning: false, input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 272_000, maxTokens: 8192 }],
    });
    await f.session.setModel(f.runtime.getModel(provider, large)!);
    expect(f.runtime.getModel("sassywares", "pinkshift")?.name).toBe("Physical");
    expect(f.runtime.getModel("sassywares-general", "pinkshift")?.name).toBe("pinkshift");
    expect(f.session.model?.id).toBe(large);
    expect(f.requests).toEqual([]);
  });

  test("a hidden physical pair cannot replace selected Auto during a live refresh", async () => {
    const f = await fixture(false);
    const auto = f.runtime.getModel("sassywares", "pinkshift")!;
    const bypasses: string[] = [];
    f.runtime.registerProvider("sassywares", {
      api: "openai-completions", baseUrl: "https://invalid.invalid", apiKey: "fixture-only",
      models: [{ id: "pinkshift", name: "Physical", reasoning: false, input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 272_000, maxTokens: 8192 }],
      streamSimple(model) { bypasses.push(model.id); throw new Error("physical bypass"); },
    });
    // Pi sets the selected model before emitting model_select, which refreshes the picker.
    await f.session.setModel(auto);
    expect(f.session.model).toBe(auto);
    expect(f.runtime.getModel("sassywares", "pinkshift")).toBe(auto);
    await f.session.prompt("general Auto has no enrollment");
    expect(bypasses).toEqual([]);
    expect(f.requests).toEqual([]);
    await f.session.setModel(f.runtime.getModel("sassywares-general", "pinkshift")!);
    expect(f.runtime.getModel("sassywares", "pinkshift")?.name).toBe("Physical");
    expect(f.session.model?.api).toBe("pi-virtual");
  });

  test("SDK reload removes a disconnected provider's entry without leaving a second group", async () => {
    const f = await fixture(false);
    const entries = () => f.runtime.getModels().filter(model => model.api === "pi-virtual")
      .map(model => `${model.provider}/${model.id}`);
    expect(entries()).toEqual(["sassywares/pinkshift", `sassywares/${scopedId}`]);
    f.runtime.unregisterProvider(provider);
    await f.runtime.getAvailable();
    await f.session.reload();
    expect(entries()).toEqual(["sassywares/pinkshift"]);
    expect(f.requests).toEqual([]);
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
