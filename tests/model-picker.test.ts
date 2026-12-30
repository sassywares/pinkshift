import { isolatedHome } from "./isolated-home.ts";
isolatedHome();
import { expect, test } from "bun:test";
import { stripVTControlCharacters } from "node:util";
import { initTheme, ModelSelectorComponent } from "@earendil-works/pi-coding-agent";
import pinkshift from "../src/index.ts";

const physical = (provider: string, id = "model") => ({ provider, id, api: "fake", name: id });
type Model = ReturnType<typeof physical>;

function fixture(catalog: Model[], available: Model[], beforeStart?: (queued: Model[]) => Model | void) {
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
  const selected = beforeStart?.(virtual);
  emit("session_start", {}, selected || undefined);
  return { virtual, emit };
}

test("Pi 1.11 renders compact rows only for Auto and configured physical providers", () => {
  const available = [physical("openai-codex"), physical("openai-codex", "other"),
    physical("deepseek"), physical("unauthorized"), { ...physical("foreign"), api: "pi-virtual" }];
  const { virtual } = fixture([...available, physical("catalog-only")], available);
  expect(virtual.map(model => model.id)).toEqual(["pinkshift", "pinkshift-deepseek", "pinkshift-openai-codex"]);
  for (const model of virtual) expect(model.name).toBe(model.id);
  initTheme("dark");
  const runtime = {
    getAvailableSnapshot: () => [available[0], ...virtual, available[2]],
    refresh: async () => ({ errors: new Map() }), getError: () => undefined,
  };
  const selector = new ModelSelectorComponent({ requestRender() {} } as never, available[0] as never,
    runtime as never, [], () => {}, () => {});
  try {
    const rows = selector.render(120).map(line => stripVTControlCharacters(line).trim()).filter(line => line.includes("[sassywares]"));
    expect(rows).toEqual([
      "pinkshift [sassywares]",
      "pinkshift-deepseek [sassywares]",
      "pinkshift-openai-codex [sassywares]",
    ]);
  } finally { selector.dispose(); }
});

test("factory queues routers before restore; startup never claims a foreign replacement or a lost scope", () => {
  const codex = physical("openai-codex");
  const initial = fixture([codex], [codex]);
  initial.emit("session_shutdown");
  let foreign: Model;
  const { virtual, emit } = fixture([codex], [], queued => {
    expect(queued.map(m => `${m.provider}/${m.id}`)).toEqual([
      "sassywares/pinkshift", "sassywares/pinkshift-openai-codex",
      "pinkshift/pinkshift-auto", "pinkshift/pinkshift-openai-codex",
    ]);
    const index = queued.findIndex(m => m.provider === "sassywares" && m.id === "pinkshift");
    foreign = queued[index] = { ...queued[index], name: "Different router" };
  });
  expect(virtual.map(m => m.provider)).toEqual(["sassywares", "sassywares-general"]);
  expect(virtual.map(m => m.id)).toEqual(["pinkshift", "pinkshift"]);
  emit("session_shutdown");
  expect(virtual).toEqual([foreign!]);
});

for (const provider of ["sassywares", "pinkshift"]) test(`an identical-metadata foreign ${provider} router is never claimed`, async () => {
  const id = provider === "sassywares" ? "pinkshift" : "pinkshift-auto";
  const foreign = { provider, id, name: id, api: "pi-virtual", reasoning: true,
    input: ["text", "image"], route() { throw new Error("foreign route"); } };
  const { virtual, emit } = fixture([], [], queued => {
    const i = queued.findIndex(row => row.provider === provider && row.id === id);
    queued[i] = foreign;
    return foreign;
  });
  expect(await emit("session_before_compact", { reason: "threshold" }, foreign)).toBeUndefined();
  expect(virtual).toContain(foreign);
  emit("session_shutdown");
  expect(virtual).toEqual([foreign]);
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
  expect(virtual.map(model => model.id)).toEqual(["pinkshift", "pinkshift-openai-codex"]);
  const general = virtual[0];
  available.splice(0, 1, deepseek);
  emit("model_select", { model: codex });
  expect(virtual.map(model => model.id)).toEqual(["pinkshift", "pinkshift-deepseek"]);
  expect(virtual[0]).toBe(general);
  available.length = 0;
  emit("session_start");
  expect(virtual).toEqual([general]);
  const foreign = { ...general, name: "Other router" };
  virtual[0] = foreign;
  emit("session_start");
  expect(virtual.map(model => model.provider)).toEqual(["sassywares", "sassywares-general"]);
  emit("session_shutdown");
  expect(virtual).toEqual([foreign]);
});

test("reserved IDs and duplicate display names stay distinct as providers disconnect", () => {
  const available = ["auto", "provider-auto", "general", "pinkshift-auto", "lab-a", "lab-b"].map(id => physical(id));
  const { virtual, emit } = fixture([...available], available);
  expect(virtual.map(model => model.id)).toEqual([
    "pinkshift", "pinkshift-provider-auto", "pinkshift-general", "pinkshift-lab-a", "pinkshift-lab-b",
    "pinkshift-pinkshift-auto", "pinkshift-provider-provider-auto",
  ]);
  const original = virtual.slice();
  available.shift();
  emit("session_start");
  expect(virtual).toEqual(original.filter(model => model.id !== "pinkshift-provider-auto"));
});

test("a late catalog collision preserves the selected scope until it disconnects", async () => {
  const deepseek = physical("deepseek"), prefixed = physical("pinkshift-deepseek");
  const catalog = [deepseek], available = [deepseek];
  const { virtual, emit } = fixture(catalog, available);
  const selected = virtual[1];
  const refresh = () => emit("model_select", { model: selected }, selected);
  refresh();
  catalog.push(prefixed);
  refresh();
  expect(virtual[1]).toBe(selected);
  expect(selected.id).toBe("pinkshift-deepseek");
  expect(await emit("session_before_compact", { reason: "threshold" }, selected)).toEqual({ cancel: true });

  available.push(prefixed);
  refresh();
  expect(virtual[1]).toBe(selected);
  expect(virtual.map(model => model.id)).toEqual(["pinkshift", "pinkshift-deepseek", "pinkshift-pinkshift-deepseek"]);
  available.shift();
  refresh();
  expect(virtual[1]).toBe(selected);
  emit("model_select", { model: virtual[0] }, virtual[0]);
  expect(virtual.map(model => model.id)).toEqual(["pinkshift", "pinkshift-pinkshift-deepseek"]);
  available.push(deepseek);
  emit("session_start");
  expect(virtual.map(model => model.id)).toEqual(["pinkshift", "pinkshift-pinkshift-deepseek", "provider-pinkshift-deepseek"]);
});

test("a previous scoped ID never selects a different provider after a refresh", () => {
  const deepseek = physical("deepseek"), prefixed = physical("pinkshift-deepseek");
  const catalog = [deepseek, prefixed];
  const available = [deepseek];
  const { virtual, emit } = fixture(catalog, available);
  const ids = () => virtual.map(model => model.id);
  expect(ids()).toEqual(["pinkshift", "provider-pinkshift-deepseek"]);
  available.push(prefixed);
  emit("session_start");
  expect(ids()).toEqual(["pinkshift", "provider-pinkshift-deepseek", "pinkshift-pinkshift-deepseek"]);
  catalog.pop();
  available.pop();
  emit("session_start");
  expect(ids()).toEqual(["pinkshift", "provider-pinkshift-deepseek"]);
});
