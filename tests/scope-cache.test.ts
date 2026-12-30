import { expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { chmodSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scopeCache } from "../src/scope-cache.ts";
import { isolatedHome } from "./isolated-home.ts";

isolatedHome();

test("cache is scoped to the agent, bounded and restricted to public provider IDs", () => {
  const home = process.env.HOME!;
  const load = (profile = "a") => scopeCache(join(home, profile), home);
  expect(load().providers).toEqual([]);
  load().update(["codex", "deepseek", "codex", "pinkshift-child-private", "a/b", "a".repeat(1024), "", "\n"]);
  expect(load().providers).toEqual(["codex", "deepseek"]);
  expect(load("b").providers).toEqual([]);
  const dir = join(home, ".sassywares/pinkshift");
  const file = join(dir, readdirSync(dir)[0]);
  for (const data of ['["valid","../bad"]', '["pinkshift-child-private"]', "{}", "[", " ".repeat(100000) + '["provider"]']) {
    writeFileSync(file, data);
    expect(load().providers).toEqual([]);
  }
  load().update(Array.from({ length: 200 }, (_, i) => `provider-${i}`));
  expect(load().providers).toHaveLength(64);
  const other = join(home, "other");
  writeFileSync(other, '["untrusted"]', { mode: 0o600 });
  rmSync(file);
  symlinkSync(other, file);
  expect(load().providers).toEqual([]);
  load().update(["safe"]);
  expect(readFileSync(other, "utf8")).toBe('["untrusted"]');
  rmSync(dir, { recursive: true });
  symlinkSync(home, dir);
  load().update(["safe"]);
  expect(readdirSync(home).sort()).toEqual([".sassywares", "other"]);
});

test("selected and live providers take precedence over history at the bound", () => {
  const home = process.env.HOME!;
  const load = () => scopeCache(join(home, "agent"), home);
  const ids = Array.from({ length: 64 }, (_, i) => `id-${i}`);
  load().update(ids);
  load().update(["new", ...ids.slice(0, 62)], "id-63");
  const current = load().providers;
  expect(current).toHaveLength(64);
  expect(current[0]).toBe("id-63");
  expect(current).toContain("new");
  load().update([], "id-63");
  expect(load().providers).toEqual(current);
});

test("insecure cache directories cannot supply or receive hints", () => {
  const home = process.env.HOME!;
  const load = () => scopeCache(join(home, "agent"), home);
  load().update(["original"]);
  const base = join(home, ".sassywares");
  for (const path of [base, join(base, "pinkshift")]) {
    chmodSync(path, 0o777);
    expect(load().providers).toEqual([]);
    load().update(["ignored"]);
    chmodSync(path, 0o700);
    expect(load().providers).toEqual(["original"]);
  }
});

test("concurrent writers leave a complete private snapshot, not a partial file", async () => {
  const home = process.env.HOME!;
  const script = `import { scopeCache } from ${JSON.stringify(join(import.meta.dir, "../src/scope-cache.ts"))};
    const cache = scopeCache(process.env.HOME);
    for (let i = 0; i < 10; i++) cache.update(Array.from({length: 64}, (_, j) => process.env.ID + "-" + i + "-" + j));`;
  await Promise.all(["a", "b", "c"].map(ID => promisify(execFile)(process.execPath, ["-e", script],
    { cwd: home, timeout: 10000, env: { HOME: home, PATH: process.env.PATH, PI_OFFLINE: "1", ID } })));
  const ids = scopeCache(home, home).providers;
  expect(ids).toHaveLength(64);
  expect(ids).toEqual(Array.from({ length: 64 }, (_, j) => `${ids[0][0]}-9-${j}`).sort());
  expect(readdirSync(join(home, ".sassywares/pinkshift"))).toHaveLength(1);
}, 15000);

test("only an exact, public router default or enrollment can seed discovery; hints are never persisted as live", () => {
  const home = process.env.HOME!;
  const agent = join(home, "agent");
  mkdirSync(join(agent, "pinkshift"), { recursive: true });
  const defaults = (defaultProvider: string, defaultModel: string) => {
    writeFileSync(join(agent, "settings.json"), JSON.stringify({ defaultProvider, defaultModel }));
    return scopeCache(agent, home).providers;
  };
  expect(defaults("foreign", "pinkshift-openai-codex")).toEqual([]);
  expect(defaults("pinkshift", "pinkshift-openai-codex")).toEqual(["openai-codex"]);
  expect(defaults("sassywares", "pinkshift-deepseek")).toEqual(["deepseek"]);
  expect(defaults("sassywares", "pinkshift-provider-auto")).toEqual(["auto"]);
  expect(defaults("sassywares", "pinkshift-auto")).toEqual([]);
  expect(defaults("pinkshift", "pinkshift-child-secret")).toEqual([]);
  expect(defaults("pinkshift", "provider-pinkshift-deepseek")).toEqual([]);
  expect(defaults("pinkshift-general", "pinkshift-deepseek")).toEqual([]);
  expect(defaults("sassywares-general-2", "provider-pinkshift-deepseek")).toEqual(["deepseek"]);
  expect(scopeCache(agent, home).collisionDefault).toMatchObject({
    provider: "sassywares-general-2", id: "provider-pinkshift-deepseek", scope: "deepseek",
  });
  expect(defaults("sassywares-general-02", "pinkshift-deepseek")).toEqual([]);
  writeFileSync(join(agent, "pinkshift/config.json"), JSON.stringify({ providers: ["enrolled"] }));
  const cache = scopeCache(agent, home);
  expect(cache.providers).toEqual(["enrolled"]);
  cache.update(["live"]);
  const dir = join(home, ".sassywares/pinkshift");
  expect(JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]), "utf8"))).toEqual(["live"]);
});
