import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import pinkshift from "../src/index.ts";
import {
  createAgentSession,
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

async function fixture(compaction: boolean) {
  await mkdir(scratch, { recursive: true });
  const dir = await mkdtemp(join(scratch, "pinkshift-sdk-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const settingsPath = join(dir, "settings.json");
  const settings = JSON.stringify({ defaultProvider: provider, defaultModel: small, compaction: { enabled: compaction }, retry: { enabled: false } });
  await writeFile(settingsPath, settings);
  const requests: string[] = [];
  let summaries = 0;
  const runtime = await ModelRuntime.create({
    authPath: join(dir, "auth.json"), modelsPath: null, refreshOnCreate: false, allowModelNetwork: false,
  });
  cleanups.push(() => runtime.dispose());
  const model = (id: string, contextWindow: number) => ({
    id, name: id, reasoning: false, input: ["text"] as ("text" | "image")[],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow, maxTokens: 8192,
  });
  runtime.registerProvider(provider, {
    api: "openai-completions", baseUrl: "https://invalid.invalid", apiKey: "fixture-only",
    models: [model(small, 272_000), model(large, 1_000_000)],
    streamSimple(model) {
      requests.push(model.id);
      const stream = createAssistantMessageEventStream();
      const message = {
        role: "assistant" as const, content: [{ type: "text" as const, text: "fixture response" }],
        api: model.api, provider: model.provider, model: model.id,
        usage: { input: 0, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 1,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: "stop" as const, timestamp: Date.now(),
      };
      stream.push({ type: "done", reason: "stop", message });
      stream.end();
      return stream;
    },
  });
  await runtime.getAvailable(provider);
  const physical = runtime.getModel(provider, small);
  if (!physical) throw new Error("fixture physical model was not registered");
  const settingsManager = SettingsManager.create(dir, dir);
  const loader = new DefaultResourceLoader({
    cwd: dir, agentDir: dir, settingsManager, additionalExtensionPaths: [extension],
    noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    extensionFactories: [(pi) => { pi.on("session_before_compact", async () => { summaries++; }); }],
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
  return { dir, settingsPath, settings, runtime, history, session, requests, get summaries() { return summaries; } };
}

function autoModel(runtime: ModelRuntime) {
  const auto = runtime.getModels(provider).find((m) => m.api === "pi-virtual");
  expect(auto).toBeDefined();
  return auto!;
}

describe("P1 real Pi SDK with disposable fake catalog", () => {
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

  test("threshold cancellation is limited to the virtual Auto model", async () => {
    const handlers = new Map<string, Function>();
    pinkshift({ on: (name: string, handler: Function) => handlers.set(name, handler) } as never);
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
      registerVirtualModel: (model: { route: Function }) => { route = model.route; } } as never);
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
