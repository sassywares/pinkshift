import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createRoutingHost } from "../src/index.ts";
import { DELEGATION_ENV } from "../src/delegation.ts";

const cli = resolve(import.meta.dir, "../node_modules/@earendil-works/pi-coding-agent/dist/cli.js");
const pinkshift = resolve(import.meta.dir, "../src/index.ts");
const fixture = resolve(import.meta.dir, "fixtures/pinkshift-child.ts");
const scratch = "/tmp/sassywares/scratch";
function setup() {
  mkdirSync(scratch, { recursive: true });
  const cwd = mkdtempSync(join(scratch, "pinkshift-child-"));
  const agent = join(cwd, "agent");
  mkdirSync(join(agent, "agents"), { recursive: true });
  const log = join(cwd, "fixture.jsonl");
  const run = (args: string[], env: Record<string, string>) => spawnSync("node", [cli, "--offline", "--no-extensions", "--no-session", "-p", ...args], {
    timeout: 20000, encoding: "utf8", cwd, env: { PATH: process.env.PATH, HOME: cwd, TMPDIR: cwd,
      PI_CODING_AGENT_DIR: agent, PI_OFFLINE: "1", PI_SUBAGENT_TELEMETRY: "off", ...env },
  });
  return { cwd, agent, run, records: () => existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line)) : [] };
}

test("real CLI resolves the private virtual at startup; missing loader and physical collision cannot dispatch", () => {
  const f = setup();
  const host = createRoutingHost({}, f.cwd);
  try {
    const provider = `pinkshift-child-${randomUUID()}`;
    const context = JSON.stringify({ providers: ["fixture"], budgetHandle: JSON.stringify(host.budget()), launch: { provider, scope: "fixture" } });
    const args = ["-e", fixture, `--${provider}`, "--provider", provider, "--model", "auto", "hello"];
    const env = { [DELEGATION_ENV]: context, FIXTURE_COLLISION: provider };
    for (const extensions of [[], ["-e", pinkshift]]) {
      const bad = f.run([...extensions, ...args], env);
      expect(bad.status, bad.stderr).toBe(1);
      expect(bad.stderr).toMatch(/unknown option|conflicts with a physical model/i);
      expect(f.records()).toEqual([]);
    }
    const wrong = f.run(["-e", pinkshift, "-e", fixture, `--${provider}`, "--provider", "fixture", "--model", "auto", "hello"], { [DELEGATION_ENV]: context });
    expect(wrong.stderr).toContain("refusing child prompt");
    expect(f.records()).toEqual([]);
    const outside = JSON.stringify({ providers: ["other"], budgetHandle: JSON.stringify(host.budget()), launch: { provider, scope: "other" } });
    const switched = f.run(["-e", pinkshift, ...args], { [DELEGATION_ENV]: outside, FIXTURE_LATE_SWITCH: "1" });
    expect(switched.stderr).toContain("fixture switched to fixture/large after input");
    expect(switched.stderr).toContain("refusing child prompt");
    expect(f.records()).toEqual([]);
    const invalid = f.run(["-e", pinkshift, ...args], { ...env, [DELEGATION_ENV]: "{" });
    expect(invalid.status).toBe(1);
    expect(f.records()).toEqual([]);
    const pinned = JSON.parse(context);
    pinned.launch.pin = { provider: "fixture", model: "smal" };
    const fuzzy = f.run(["-e", pinkshift, ...args], { [DELEGATION_ENV]: JSON.stringify(pinned) });
    expect(fuzzy.status, fuzzy.stderr).toBe(1);
    expect(fuzzy.stderr).toContain("delegated pin");
    expect(f.records()).toEqual([]);
    writeFileSync(join(f.agent, "settings.json"), JSON.stringify({ defaultThinkingLevel: "medium" }));
    const good = f.run(["-e", pinkshift, ...args], { [DELEGATION_ENV]: context });
    expect(good.status, good.stderr).toBe(0);
    expect(f.records()).toEqual([{ model: "small", thinking: "medium", providers: ["fixture"], selected: provider, budget: JSON.stringify(host.budget()) }]);
  } finally { host.close(); rmSync(f.cwd, { recursive: true, force: true }); }
}, 65000);

// Optional standalone check against a disposable Sassy Pi Extensions checkout with Pi peers.
const subagent = process.env.PINKSHIFT_TEST_SUBAGENT;
test.skipIf(!subagent)("temporary -e parent dispatches real Auto, profiled and excluded workers offline", () => {
  const f = setup();
  try {
    writeFileSync(join(f.agent, "settings.json"), JSON.stringify({
      defaultThinkingLevel: "medium", modelThinkingLevels: { "fixture/large": "minimal" },
    }));
    mkdirSync(join(f.agent, "extensions"));
    symlinkSync(fixture, join(f.agent, "extensions", "fixture.ts"));
    for (const [name, config] of [["free", ""], ["profiled", "profiles:\n  - name: fixed\n    model: fixture/large\n    thinking: low\n"], ["pinned", "model: fixture/large\n"], ["excluded", "model: other/model\n"]]) {
      writeFileSync(join(f.agent, "agents", `${name}.md`), `---\nname: ${name}\ndescription: fixture\n${config}---\nfixture`);
    }
    const result = f.run(["-e", pinkshift, "-e", resolve(subagent!), "-e", fixture, "--provider", "fixture", "--model", "large", "implement a complex task"], { FIXTURE_PARENT: "1" });
    const records = f.records();
    const diagnostics = JSON.stringify([result.status, result.stderr, records]);
    expect(result.status, diagnostics).toBe(0);
    expect(records[0], diagnostics).toMatchObject({ model: "large", thinking: "high" });
    const children = records.filter(row => row.selected);
    expect(children.map(c => [c.model, c.thinking]).sort(), diagnostics).toEqual([
      ["large", "low"], ["large", "minimal"], ["small", "medium"],
    ]);
    expect(children.every(c => c.providers.join() === "fixture" && c.budget === children[0].budget)).toBe(true);
    expect(existsSync(JSON.parse(children[0].budget).directory)).toBe(false);
    expect(records.find(row => row.results)?.results, diagnostics).toEqual([
      ["free", "fixture/small", expect.any(String)], ["profiled", "fixture/large", expect.any(String)],
      ["pinned", "fixture/large", expect.any(String)], ["excluded", null, expect.stringContaining("conflicts with provider scope")],
    ]);
  } finally { rmSync(f.cwd, { recursive: true, force: true }); }
}, 25000);
