import { afterEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const managed = join(homedir(), ".pi/agent/bin/pi");
const cli = existsSync(managed) ? managed : resolve(import.meta.dir, "../node_modules/.bin/pi");
const entry = resolve(import.meta.dir, "../src/index.ts");
const fake = resolve(import.meta.dir, "fixtures/pinkshift-child.ts");
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "pinkshift-resume-"));
  dirs.push(cwd);
  const agent = join(cwd, "agent");
  const cache = join(cwd, ".sassywares/pinkshift");
  const session = join(cwd, "saved.jsonl");
  const settings = join(agent, "settings.json");
  mkdirSync(join(agent, "pinkshift"), { recursive: true });
  const enroll = () => writeFileSync(join(agent, "pinkshift/config.json"), JSON.stringify({ providers: ["fixture"] }));
  // The selected alias initially hides an exact physical pair. Removing it
  // before switching would let Pi dispatch the physical model directly.
  writeFileSync(join(cwd, "late.ts"), `
    export default function(pi) {
      pi.on("session_start", () => pi.registerProvider("pinkshift", {
        api: "openai-completions", baseUrl: "https://invalid.invalid", apiKey: "fixture-only",
        models: [{ id: "pinkshift-fixture", name: "Physical", reasoning: false, input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 4096 }],
        streamSimple() { throw new Error("physical bypass"); },
      }));
    }`);
  // A legacy producer stands in for the previous extension, not a rewritten transcript.
  writeFileSync(join(cwd, "observe.ts"), `
    import { appendFileSync } from "node:fs";
    export default function(pi) {
      const select = process.env.SELECT;
      const provider = process.env.FIXTURE_COLLISION;
      if (process.env.OLD) pi.registerVirtualModel({ provider: "pinkshift", id: "pinkshift-" + provider, name: "old",
        route: (_, ctx) => ({ model: ctx.modelRegistry.find(provider, "small"), thinkingLevel: "off" }) });
      pi.on("session_start", async (_, ctx) => {
        if (select && !await pi.setModel(ctx.modelRegistry.find(...select.split("/")))) throw Error("fixture selection failed");
      });
      pi.events.on("pinkshift:selection", route => { if (route) appendFileSync("routes", JSON.stringify(route) + "\\n"); });
      pi.on("before_agent_start", (_, ctx) => appendFileSync("selected", JSON.stringify({
        current: ctx.model.provider + "/" + ctx.model.id,
        thinking: pi.getThinkingLevel(),
        rows: ctx.modelRegistry.getAll().filter(m => m.api === "pi-virtual").map(m => m.provider + "/" + m.id).sort()
      }) + "\\n"));
    }`);
  function run({ select = "", extra = [], old = false, profile = agent, disconnected = false,
    provider = disconnected ? "other" : "fixture", hideLegacy = false }: { select?: string; extra?: string[]; old?: boolean;
      profile?: string; disconnected?: boolean; provider?: string; hideLegacy?: boolean } = {}) {
    const result = spawnSync(cli, ["--offline", "--no-extensions", "--no-tools", "--no-skills", "--no-themes",
      "--no-prompt-templates", "--no-context-files", "--session", session, "-p", "-e", fake,
      ...hideLegacy ? ["-e", "./late.ts"] : [], ...old ? [] : ["-e", entry], "-e", "./observe.ts", ...extra, "hello private prompt"], {
      cwd, timeout: 20000, killSignal: "SIGKILL", encoding: "utf8", env: { HOME: cwd, TMPDIR: cwd, PATH: process.env.PATH,
        PI_CODING_AGENT_DIR: profile, PI_OFFLINE: "1", PI_SUBAGENT_TELEMETRY: "off", SELECT: select, OLD: old ? "1" : "",
        FIXTURE_COLLISION: provider },
    });
    expect(result.error).toBeUndefined();
    expect(result.stdout + result.stderr).not.toMatch(/could not restore|not found|falling back|failed to restore|extension error/i);
    if (disconnected) {
      expect(result.stdout + result.stderr).toMatch(/not registered|unavailable|no authenticated|not available/i);
      return records("selected").at(-1);
    }
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("fixture response");
    return records("selected").at(-1);
  }
  const records = (file: string) => readFileSync(join(cwd, file), "utf8").trim().split("\n").map(line => JSON.parse(line));
  return { run, records, cache, settings, cwd, enroll };
}

const general = "sassywares/pinkshift";
const scoped = "sassywares/pinkshift-fixture";
const rows = [general, scoped];

test("stock CLI resumes a scoped router after a physical answer; explicit physical override wins", () => {
  const { run, records, cache } = fixture();
  expect(run({ select: scoped })).toEqual({ current: scoped, rows, thinking: expect.any(String) });
  const branch = records("saved.jsonl");
  expect(branch.some(e => e.type === "model_change" && e.provider === "sassywares" && e.modelId === "pinkshift-fixture")).toBe(true);
  expect(branch.at(-1).message).toMatchObject({ role: "assistant", provider: "fixture", model: "small" });
  const files = readdirSync(cache);
  expect(files).toHaveLength(1);
  const path = join(cache, files[0]);
  expect(statSync(cache).mode & 0o077).toBe(0);
  expect(statSync(path).mode & 0o077).toBe(0);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(["fixture"]);
  const modified = statSync(path).mtimeMs;
  expect(run()).toEqual({ current: scoped, rows, thinking: expect.any(String) });
  expect(statSync(path).mtimeMs).toBe(modified);
  expect(run({ extra: ["--model", "fixture/large"] }).current).toBe("fixture/large");
  expect(records("routes").map(r => [r.scope, r.virtualModel, r.provider])).toEqual(Array(2).fill(["provider", "pinkshift-fixture", "fixture"]));
  expect(records("fixture.jsonl").map(r => r.model)).toEqual(["small", "small", "large"]);
}, 65000);

test("losing the cached provider does not dispatch to a different provider", () => {
  const { run, records, cache } = fixture();
  run({ select: scoped });
  for (let restart = 0; restart < 2; restart++) {
    expect(run({ disconnected: true })).toEqual({ current: scoped, rows: [...rows, "sassywares/pinkshift-other"], thinking: expect.any(String) });
    expect(records("fixture.jsonl")).toHaveLength(1);
  }
  expect(JSON.parse(readFileSync(join(cache, readdirSync(cache)[0]), "utf8"))).toEqual(["fixture", "other"]);
}, 65000);

for (const provider of ["fixture", "openai-codex"]) test(`stock CLI restores legacy pinkshift/pinkshift-${provider} cold and preserves --thinking`, () => {
  const { run, records, cache, settings } = fixture();
  const id = `pinkshift-${provider}`;
  const current = `sassywares/${id}`;
  const saved = { defaultProvider: "pinkshift", defaultModel: id, defaultThinkingLevel: "low", modelThinkingLevels: { [current]: "off" } };
  writeFileSync(settings, JSON.stringify(saved));
  run({ select: `pinkshift/${id}`, provider, old: true });
  expect(records("saved.jsonl").at(-1).message).toMatchObject({ role: "assistant", provider, model: "small" });
  expect(existsSync(cache)).toBe(false);
  expect(run({ provider, extra: ["--thinking", "high"] })).toEqual({ current, rows: [general, current], thinking: "high" });
  expect(records("routes").at(-1)).toMatchObject({ scope: "provider", virtualProvider: "sassywares", virtualModel: id, provider });
  // The previous physical response has its own sticky level; the assertion above
  // checks the user's effective Pi level before the router makes that decision.
  expect(JSON.parse(readFileSync(settings, "utf8"))).toMatchObject(saved);
}, 45000);

test("a selected legacy alias migrates before a late same-pair physical provider is exposed", () => {
  const { run, settings, records } = fixture();
  writeFileSync(settings, JSON.stringify({ defaultProvider: "pinkshift", defaultModel: "pinkshift-fixture" }));
  const selected = run({ hideLegacy: true });
  expect(selected.current).toBe(scoped);
  expect(selected.rows).not.toContain("pinkshift/pinkshift-fixture");
  expect(records("routes").at(-1)).toMatchObject({ scope: "provider", virtualProvider: "sassywares", provider: "fixture" });
}, 25000);

test("an exact saved canonical collision alias restores cold without speculative aliases", () => {
  const { run, settings, records } = fixture();
  writeFileSync(settings, JSON.stringify({ defaultProvider: "sassywares-general-2", defaultModel: "provider-pinkshift-fixture",
    defaultThinkingLevel: "low", modelThinkingLevels: { [scoped]: "off" } }));
  expect(run({ extra: ["--thinking", "high"] })).toEqual({ current: scoped, rows, thinking: "high" });
  expect(records("fixture.jsonl").at(-1).thinking).toBe("high");
}, 25000);

test("general resume survives corrupt hints and removes stale scopes; profiles do not share hints", () => {
  const { run, records, cache, cwd, enroll } = fixture();
  enroll();
  expect(run({ select: general }).current).toBe(general);
  const path = join(cache, readdirSync(cache)[0]);
  for (const content of ["[not json", '["disconnected"]']) {
    writeFileSync(path, content);
    expect(run()).toEqual({ current: general, rows, thinking: expect.any(String) });
    expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(content.startsWith("[not") ? ["fixture"] : ["fixture", "disconnected"]);
  }
  expect(records("routes").map(r => r.scope)).toEqual(["general", "general", "general"]);
  run({ extra: ["--model", "fixture/large"], profile: join(cwd, "other") });
  expect(readdirSync(cache)).toHaveLength(2);
}, 85000);
