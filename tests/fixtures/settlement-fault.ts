import { expect, mock, test } from "bun:test";
import * as fs from "node:fs";
import { join, basename } from "node:path";

const real = { ...fs };
const fault = process.env.SETTLEMENT_FAULT!;
const outcome = process.env.CLASSIFIER_OUTCOME!;
let armed = false, hits = 0;
const fail = (operation: string, path: fs.PathLike) => {
  const name = basename(String(path));
  if (armed && ((fault === "marker-create" && operation === "write" && name.startsWith("reconcile-")) ||
    (fault === "state-write" && operation === "write" && name === "state.tmp") ||
    (fault === "rename" && operation === "rename" && name === "state.tmp") ||
    (fault === "marker-cleanup" && operation === "remove" && name.startsWith("reconcile-")))) {
    hits++;
    throw new Error(`injected ${fault}`);
  }
};
mock.module("node:fs", () => ({ ...real,
  writeFileSync: (...args: Parameters<typeof fs.writeFileSync>) => { fail("write", args[0]); return real.writeFileSync(...args); },
  renameSync: (...args: Parameters<typeof fs.renameSync>) => { fail("rename", args[0]); return real.renameSync(...args); },
  rmSync: (...args: Parameters<typeof fs.rmSync>) => { fail("remove", args[0]); return real.rmSync(...args); },
}));
const { default: pinkshift, createRoutingHost } = await import("../../src/index.ts");

test(`${fault} on ${outcome} settlement fails closed after restoration`, async () => {
  for (const path of ["/tmp/sassywares", "/tmp/sassywares/scratch"]) {
    try { fs.mkdirSync(path); } catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
    const stat = fs.lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink() || stat.uid !== process.getuid!()) throw new Error(`unsafe scratch directory: ${path}`);
  }
  const dir = fs.mkdtempSync("/tmp/sassywares/scratch/settlement-fault-");
  const host = createRoutingHost({}, dir);
  try {
    const handlers = new Map<string, Function>(), routes = new Map<string, Function>();
    const model = { provider: "fake", id: "model", api: "fake", input: ["text"], contextWindow: 100000, maxTokens: 1000, cost: { input: 0, output: 0 }, reasoning: true };
    let calls = 0;
    const registry = { getAll: () => [model], getAvailable: () => [model], hasConfiguredAuth: () => true,
      getAvailableOfType: async () => [{ provider: "fake", cost: { input: 0, output: 0 } }],
      classify: async () => { calls++; armed = true; if (outcome === "rejected") throw new Error("unknown usage"); return { usage: { cost: { total: 1 } } }; } };
    pinkshift({ on: (name: string, fn: Function) => handlers.set(name, fn), registerCommand: () => {}, registerVirtualModel: (entry: any) => routes.set(entry.id, entry.route) } as never, host);
    await handlers.get("session_start")!({}, { modelRegistry: registry });
    const route = (text: string) => routes.get("pinkshift-fake")!({ messages: [{ role: "user", content: text }], reason: "direct", thinkingLevel: "off" }, { cwd: dir, modelRegistry: registry });
    expect((await route("Consider several possible approaches to this task")).model).toBe(model);
    expect(hits).toBe(1);
    armed = false;
    const budget = host.budget()!.directory;
    const state = JSON.parse(fs.readFileSync(join(budget, "state.json"), "utf8"));
    const markers = fs.readdirSync(budget).filter(name => name.startsWith("reconcile-"));
    expect(markers.length).toBe(fault === "marker-create" ? 0 : 1);
    expect(Object.keys(state.pending).length).toBe(fault === "marker-cleanup" ? 0 : 1);
    await Bun.sleep(40);
    expect((await route("Compare different possible methods for this task")).model).toBe(model);
    expect(calls).toBe(1);
    expect(hits).toBe(1);
  } finally { armed = false; host.close(); fs.rmSync(dir, { recursive: true, force: true }); }
}, 12000);
