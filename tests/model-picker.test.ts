import { expect, test } from "bun:test";
import { stripVTControlCharacters } from "node:util";
import { initTheme, ModelSelectorComponent } from "@earendil-works/pi-coding-agent";
import pinkshift from "../src/index.ts";

const physical = (provider: string, id = "model") => ({ provider, id, api: "fake", name: id });
type Model = ReturnType<typeof physical>;

function fixture(catalog: Model[], available: Model[]) {
  const handlers = new Map<string, Function>();
  const virtual: Model[] = [];
  const registry = {
    getAll: () => [...catalog, ...virtual],
    getAvailable: () => [...available, ...virtual],
    hasConfiguredAuth: (model: Model) => model.provider !== "unauthorized",
    getProviderDisplayName: (id: string) => id.startsWith("lab-") ? "Lab AI" : id,
    getProvider: (id: string) => registry.getAll().find(model => model.provider === id),
    find: (provider: string, id: string) => registry.getAll().find(model => model.provider === provider && model.id === id),
  };
  const unregisterVirtualModel = (provider: string, id: string) => {
    const index = virtual.findIndex(model => model.provider === provider && model.id === id);
    if (index >= 0) virtual.splice(index, 1);
  };
  pinkshift({
    on: (event: string, handler: Function) => handlers.set(event, handler),
    registerCommand() {},
    registerVirtualModel(model: Model) {
      unregisterVirtualModel(model.provider, model.id);
      virtual.push({ ...model, api: "pi-virtual" });
    },
    unregisterVirtualModel,
  } as never);
  const emit = (name: string, event = {}, model?: Model) => handlers.get(name)!(event, { modelRegistry: registry, model });
  emit("session_start");
  return { virtual, emit };
}

test("Pi 1.11 renders distinct IDs and friendly names together, ignoring catalog-only and unauthenticated entries", () => {
  const available = [physical("openai-codex"), physical("openai-codex", "other"), physical("anthropic"),
    physical("deepseek"), physical("unauthorized"), { ...physical("foreign"), api: "pi-virtual" }];
  const { virtual } = fixture([...available, physical("catalog-only")], available);
  expect(virtual.map(model => model.id)).toEqual(["general", "anthropic", "deepseek", "openai-codex"]);
  initTheme("dark");
  const runtime = {
    getAvailableSnapshot: () => [available[0], ...virtual, available[2]],
    refresh: async () => ({ errors: new Map() }), getError: () => undefined,
  };
  const selector = new ModelSelectorComponent({ requestRender() {} } as never, available[0] as never,
    runtime as never, [], () => {}, () => {});
  try {
    const rows = selector.render(120).map(line => stripVTControlCharacters(line).trim()).filter(line => line.includes("[pinkshift]"));
    expect(rows).toEqual([
      "general (Pinkshift) [pinkshift]",
      "anthropic (Pinkshift Claude) [pinkshift]",
      "deepseek (Pinkshift DeepSeek) [pinkshift]",
      "openai-codex (Pinkshift OpenAI Codex) [pinkshift]",
    ]);
  } finally { selector.dispose(); }
});

test("a virtual replacement before refresh owns its own threshold compaction", async () => {
  const { virtual, emit } = fixture([], []);
  const original = virtual[0];
  const compact = (model: Model) => emit("session_before_compact", { reason: "threshold" }, model);
  expect(await compact(original)).toEqual({ cancel: true });
  const replacement = { ...original };
  virtual[0] = replacement;
  expect(await compact(replacement)).toBeUndefined();
  expect(await compact(original)).toBeUndefined();
});

test("refresh removes disconnected scopes, keeps general and never unregisters a replacement", () => {
  const codex = physical("openai-codex"), deepseek = physical("deepseek");
  const available = [codex];
  const { virtual, emit } = fixture([codex, deepseek], available);
  expect(virtual.map(model => model.id)).toEqual(["general", "openai-codex"]);
  const general = virtual[0];
  available.splice(0, 1, deepseek);
  emit("model_select", { model: codex });
  expect(virtual.map(model => model.id)).toEqual(["general", "deepseek"]);
  expect(virtual[0]).toBe(general);
  available.length = 0;
  emit("session_start");
  expect(virtual).toEqual([general]);
  const foreign = { ...general, name: "Other router" };
  virtual[0] = foreign;
  emit("session_start");
  expect(virtual.map(model => model.provider)).toEqual(["pinkshift", "pinkshift-general"]);
  emit("session_shutdown");
  expect(virtual).toEqual([foreign]);
});

test("reserved IDs cannot change scope when a provider disappears; duplicate labels include the physical IDs", () => {
  const available = ["general", "provider-general", "pinkshift-auto", "lab-a", "lab-b"].map(id => physical(id));
  const { virtual, emit } = fixture([...available], available);
  expect(virtual.map(model => model.id)).toEqual(["general", "provider-general", "lab-a", "lab-b", "provider-pinkshift-auto", "provider-provider-general"]);
  expect(virtual.map(model => model.name)).toContain("Pinkshift Lab AI (lab-a)");
  expect(virtual.map(model => model.name)).toContain("Pinkshift Lab AI (lab-b)");
  available.shift();
  emit("session_start");
  expect(virtual.map(model => model.id)).not.toContain("provider-general");
  expect(virtual.map(model => model.id)).toContain("provider-provider-general");
});
