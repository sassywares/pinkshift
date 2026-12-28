import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanupBudget, createBudget, reconcileBudget, reserveBudget } from "../src/budget.js";

mkdirSync("/tmp/sassywares/scratch", { recursive: true });
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function setup(limits = { calls: 4, costNanos: 40, latencyMs: 40 }) {
  const dir = mkdtempSync("/tmp/sassywares/scratch/budget-test-"); dirs.push(dir);
  return createBudget(dir, limits);
}
const charge = { calls: 1, costNanos: 10, latencyMs: 10 };

test("precharges all dimensions, never refunds, and charges reported overruns", () => {
  const handle = setup();
  const first = reserveBudget(handle, charge)!;
  expect(first).toBeDefined();
  expect(reconcileBudget(first, { calls: 1, costNanos: 1, latencyMs: 1 })).toBe(true);
  expect(reconcileBudget(first, { calls: 1, costNanos: 20, latencyMs: 10 })).toBe(true);
  expect(reconcileBudget(first, { calls: 1, costNanos: 20, latencyMs: 10 })).toBe(true);
  expect(reserveBudget(handle, charge)).toBeDefined();
  expect(reserveBudget(handle, charge)).toBeDefined();
  expect(reserveBudget(handle, charge)).toBeUndefined();
  expect(cleanupBudget(handle)).toBe(true);
  expect(reserveBudget(handle, charge)).toBeUndefined();
});

test("each dimension and invalid amounts fail closed", () => {
  for (const limits of [{ calls: 0, costNanos: 20, latencyMs: 20 }, { calls: 2, costNanos: 9, latencyMs: 20 }, { calls: 2, costNanos: 20, latencyMs: 9 }]) {
    const handle = setup(limits);
    expect(reserveBudget(handle, charge)).toBeUndefined();
    expect(cleanupBudget(handle)).toBe(true);
  }
  const handle = setup();
  expect(reserveBudget(handle, { ...charge, costNanos: NaN })).toBeUndefined();
  expect(reserveBudget({ ...handle, id: "wrong" }, charge)).toBeUndefined();
  expect(cleanupBudget(handle)).toBe(true);
});

test("twenty separate processes share one aggregate pool", async () => {
  const handle = setup({ calls: 5, costNanos: 50, latencyMs: 50 });
  const module = resolve(import.meta.dir, "../src/budget.ts");
  const script = `import { reserveBudget } from ${JSON.stringify(module)}; const h = JSON.parse(process.argv[1]); let r; for (let i = 0; i < 200 && !r; i++) { r = reserveBudget(h, {calls:1,costNanos:10,latencyMs:10}); if (!r) await Bun.sleep(2); } console.log(r ? 'yes' : 'no');`;
  const children = Array.from({ length: 20 }, () => Bun.spawn([process.execPath, "-e", script, JSON.stringify(handle)], { stdout: "pipe", stderr: "pipe" }));
  const results = await Promise.all(children.map(async p => ({ output: (await new Response(p.stdout).text()).trim(), error: await new Response(p.stderr).text(), exit: await p.exited })));
  expect(results.map(r => [r.exit, r.error])).toEqual(Array.from({ length: 20 }, () => [0, ""]));
  expect(results.filter(r => r.output === "yes")).toHaveLength(5);
  expect(cleanupBudget(handle)).toBe(true);
});

test("a contended reconciliation leaves the shared pool closed", () => {
  const handle = setup();
  const reservation = reserveBudget(handle, charge)!;
  mkdirSync(join(handle.directory, "lock"));
  expect(reconcileBudget(reservation, { ...charge, costNanos: 40 })).toBe(false);
  rmSync(join(handle.directory, "lock"), { recursive: true });
  expect(reserveBudget(handle, charge)).toBeUndefined();
  expect(cleanupBudget(handle)).toBe(true);
});

test("failed owner leaves a closed pool; completed reservations survive client loss", () => {
  const handle = setup();
  expect(reserveBudget(handle, charge)).toBeDefined(); // caller disappears without reconciliation
  mkdirSync(join(handle.directory, "lock")); // process died while holding coordination lock
  expect(reserveBudget(handle, charge)).toBeUndefined();
  expect(cleanupBudget(handle)).toBe(false);
  rmSync(join(handle.directory, "lock"), { recursive: true }); // root has established all clients are gone
  expect(reserveBudget(handle, { calls: 4, costNanos: 40, latencyMs: 40 })).toBeUndefined();
  mkdirSync(join(handle.directory, "lock"));
  expect(cleanupBudget(handle, true)).toBe(true);
  expect(reserveBudget(handle, charge)).toBeUndefined();
});
