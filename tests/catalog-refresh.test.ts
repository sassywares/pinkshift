import { isolatedHome } from "./isolated-home.ts";
isolatedHome();
import { afterEach, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { baseline, MAX_CATALOG_BYTES } from "../src/catalog.js";
import { CatalogRefresh, CATALOG_URL, type CatalogFetch } from "../src/catalog-refresh.js";
import pinkshift, { createRoutingHost } from "../src/index.js";

const cleanups: (() => void)[] = [];
afterEach(() => { while (cleanups.length) cleanups.pop()!(); });
function fixture() {
  mkdirSync("/tmp/sassywares/scratch", { recursive: true });
  const dir = mkdtempSync("/tmp/sassywares/scratch/catalog-");
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const open = (request?: CatalogFetch, interval?: number, timeout?: number) => {
    const refresh = new CatalogRefresh(dir, request, interval, timeout);
    cleanups.push(() => refresh.stop());
    return refresh;
  };
  return { dir, open, file: join(dir, "catalog-v1.json") };
}
const newer = { ...baseline, version: baseline.version + 1 };
function response(data: unknown, url = CATALOG_URL, status = 200) {
  const res = new Response(typeof data === "string" ? data : JSON.stringify(data), { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  return Object.defineProperty(res, "url", { value: url });
}

test("one fixed anonymous request across root sessions; routing reads a snapshot during slow refresh", async () => {
  const { dir, file, open } = fixture();
  let complete!: (r: Response) => void;
  const requests: unknown[] = [];
  const slow: CatalogFetch = (url, init) => {
    requests.push([url, init]);
    return new Promise(resolve => { complete = resolve; });
  };
  const a = open(slow), b = open(slow);
  for (let i = 0; i < 10; i++) expect(a.snapshot()).toBe(baseline);
  expect(b.snapshot()).toBe(baseline);
  expect(requests).toHaveLength(0); // no transport on the snapshot call stack
  await Bun.sleep(10);
  expect(requests).toEqual([["https://raw.githubusercontent.com/sassywares/pinkshift/main/catalog/v1.json", {
    method: "GET", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", signal: expect.any(AbortSignal),
  }]]);
  expect(existsSync(file)).toBe(false);
  complete(response(newer));
  await Bun.sleep(10);
  expect(a.snapshot()).toEqual(newer);
  expect(open(slow).snapshot()).toEqual(newer);
  expect(requests).toHaveLength(1);
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(newer);
  expect(readdirSync(dir).some(name => name.endsWith(".tmp") || name.endsWith(".lock"))).toBe(false);
});

test("only eligible activity after the TTL retries; idle and stopped hosts never poll", async () => {
  const { open } = fixture();
  let calls = 0;
  const refresh = open(async () => ++calls === 1 ? response("missing", CATALOG_URL, 404) : response(newer), 20);
  expect(refresh.snapshot()).toBe(baseline);
  await Bun.sleep(80);
  expect(calls).toBe(1);
  expect(refresh.snapshot()).toBe(baseline);
  await Bun.sleep(40);
  expect(calls).toBe(2);
  expect(refresh.snapshot()).toEqual(newer);
  refresh.stop(); // cancels the queued third check
  await Bun.sleep(40);
  expect(calls).toBe(2);
});

test("an expired owner cannot roll back another process's publication or replace its attempt", async () => {
  const { dir, open, file } = fixture();
  const pending = Promise.withResolvers<Response>();
  let started = false;
  const slow = open(() => { started = true; return pending.promise; }, 1);
  expect(slow.snapshot()).toBe(baseline);
  // Expire the first lease while that process is still awaiting its transport.
  await Bun.sleep(20);
  expect(started).toBe(true);
  const latest = { ...newer, version: newer.version + 1 };
  const child = Bun.spawnSync({
    cmd: [process.execPath, "-e", `
      import { CatalogRefresh } from ${JSON.stringify(join(import.meta.dir, "../src/catalog-refresh.ts"))};
      const refresh = new CatalogRefresh(${JSON.stringify(dir)}, async url =>
        Object.defineProperty(new Response(${JSON.stringify(JSON.stringify(latest))}, { headers: { "content-type": "application/json" } }), "url", { value: url }), 1);
      refresh.snapshot();
      await Bun.sleep(50);
      refresh.stop();
    `],
    cwd: dir, env: { HOME: dir, TMPDIR: dir, PI_OFFLINE: "1" }, timeout: 3000,
  });
  expect(child.exitCode).toBe(0);
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(latest);
  pending.resolve(response(newer));
  await Bun.sleep(10);
  slow.stop();
  expect(slow.snapshot()).toEqual(latest);
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(latest);
  let calls = 0;
  open(async () => { calls++; return response(newer); }).snapshot();
  await Bun.sleep(10);
  expect(calls).toBe(0);
});

test("bad, incomplete, redirected, oversized, stale or unavailable data cannot replace a good cache", async () => {
  const latest = { ...newer, version: newer.version + 1 };
  for (const result of [() => { throw new Error("unavailable"); }, () => response("broken"), () => response({ ...latest, schema: 2 }),
    () => response({ ...latest, models: latest.models.slice(1) }), () => response(latest, "https://other.invalid"),
    () => response(latest, CATALOG_URL, 302), () => response(baseline), () => response({ ...newer, models: newer.models.toReversed() }),
    () => response(JSON.stringify(latest) + " ".repeat(MAX_CATALOG_BYTES)),
  ]) {
    const { open, file } = fixture();
    writeFileSync(file, JSON.stringify(newer));
    const refresh = open(async () => result());
    expect(refresh.snapshot()).toEqual(newer);
    await Bun.sleep(5);
    expect(refresh.snapshot()).toEqual(newer);
    expect(readFileSync(file, "utf8")).toBe(JSON.stringify(newer));
  }
});

test("deadline and shutdown abort pending checks; even a late success is discarded", async () => {
  for (const shutdown of [false, true]) {
    const { open, file } = fixture();
    writeFileSync(file, "not a catalog");
    let signal!: AbortSignal;
    const refresh = open(async (_, init) => {
      signal = init.signal!;
      await new Promise(resolve => signal.addEventListener("abort", resolve));
      return response(newer);
    }, 1000, shutdown ? 1000 : 10);
    expect(refresh.snapshot()).toBe(baseline);
    await Bun.sleep(10);
    expect(signal).toBeDefined();
    if (shutdown) refresh.stop();
    await Bun.sleep(40);
    expect(signal.aborted).toBe(true);
    expect(readFileSync(file, "utf8")).toBe("not a catalog");
  }
});

test("a stalled transport ignoring cancellation cannot keep a lock or publish after timeout", async () => {
  const { open, file } = fixture();
  let complete!: (r: Response) => void;
  const refresh = open(() => new Promise(resolve => { complete = resolve; }), 1000, 10);
  expect(refresh.snapshot()).toBe(baseline);
  await Bun.sleep(40);
  const latest = { ...newer, version: newer.version + 1 };
  open(async () => response(latest), 1).snapshot();
  await Bun.sleep(10);
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(latest);
  complete(response(newer));
  await Bun.sleep(10);
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(latest);
});

function setEnv(key: string, value?: string) {
  const previous = process.env[key];
  if (value === undefined) delete process.env[key]; else process.env[key] = value;
  cleanups.push(() => {
    if (previous === undefined) delete process.env[key]; else process.env[key] = previous;
  });
}

test("offline host reads cache only after Auto; no injected fetch or catalog-check stamp", () => {
  const { dir } = fixture();
  setEnv("PI_CODING_AGENT_DIR", dir);
  let calls = 0;
  const host = createRoutingHost({ PI_OFFLINE: "1" }, dir, async () => { calls++; return response(newer); });
  cleanups.push(() => host.close());
  const folder = join(dir, "pinkshift");
  expect(existsSync(folder)).toBe(false);
  mkdirSync(folder);
  writeFileSync(join(folder, "catalog-v1.json"), JSON.stringify(newer));
  expect(host.catalog()).toEqual(newer);
  expect(calls).toBe(0);
  expect(readdirSync(folder)).toEqual(["catalog-v1.json"]);
});

for (const mode of ["online", "offline", "delegated"]) test(`registered Auto route: ${mode} catalog transport and shutdown`, async () => {
  const { dir } = fixture();
  const pending = Promise.withResolvers<Response>();
  const fetch = spyOn(globalThis, "fetch").mockImplementation(() => pending.promise);
  cleanups.push(() => fetch.mockRestore());
  // Only simulate online mode with the global transport already replaced.
  setEnv("PI_OFFLINE", mode === "offline" ? "1" : undefined);
  setEnv("PI_CODING_AGENT_DIR", dir);
  setEnv("PINKSHIFT_DELEGATION_CONTEXT");
  const parent = createRoutingHost(process.env, dir);
  cleanups.push(() => parent.close());
  const physical = { provider: "fixture", id: "one", api: "fake", input: ["text"], contextWindow: 100000, maxTokens: 1000 };
  parent.setScope(["fixture"], dir, false);
  const child = mode === "delegated" ? parent.prepareChild({ kind: "auto" }) : undefined;
  if (child) cleanups.push(child.release);
  const host = child ? createRoutingHost(child.env, dir, globalThis.fetch) : parent;
  cleanups.push(() => host.close());
  const handlers = new Map<string, Function>();
  let route!: Function;
  pinkshift({
    on: (name: string, handler: Function) => handlers.set(name, handler),
    registerCommand() {}, unregisterVirtualModel() {},
    registerVirtualModel: (model: any) => { if (model.id === "pinkshift-fixture") route = model.route; },
  } as never, host);
  const modelRegistry = { getAvailable: () => [physical], getAll: () => [physical], hasConfiguredAuth: () => true };
  const ctx = { cwd: dir, modelRegistry, model: physical };
  await handlers.get("session_start")!({}, ctx);
  await Bun.sleep(10);
  expect(fetch).not.toHaveBeenCalled();
  await handlers.get("model_select")!({ model: physical }, ctx);
  await handlers.get("before_agent_start")!({}, ctx);
  await Bun.sleep(10);
  expect(fetch).not.toHaveBeenCalled();
  const request = { reason: "user", messages: [{ role: "user", content: "Hello!" }], thinkingLevel: "off" };
  await expect(route(request, { ...ctx, modelRegistry: { ...modelRegistry, hasConfiguredAuth: () => false } })).rejects.toThrow("no authenticated");
  await Bun.sleep(10);
  expect(fetch).not.toHaveBeenCalled();

  // The real route must finish while the transport promise is still unresolved.
  expect((await route(request, ctx)).model).toBe(physical);
  await Bun.sleep(10);
  expect(fetch).toHaveBeenCalledTimes(mode === "online" ? 1 : 0);
  const signal = fetch.mock.calls[0]?.[1]?.signal;
  if (mode === "online") {
    expect(fetch.mock.calls[0][0]).toBe(CATALOG_URL);
    expect(signal?.aborted).toBe(false);
  }
  await handlers.get("session_shutdown")!({}, ctx);
  if (mode === "online") expect(signal?.aborted).toBe(true);
  pending.resolve(response(newer));
  await Bun.sleep(10);
  expect(existsSync(join(dir, "pinkshift", "catalog-v1.json"))).toBe(false);
});
