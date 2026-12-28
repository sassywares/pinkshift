import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { cleanupBudget, createBudget, reconcileBudget, reserveBudget } from "../src/budget.js";

mkdirSync("/tmp/sassywares/scratch", { recursive: true });
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function setup(limits = { calls: 4, costNanos: 40, latencyMs: 40 }) {
  const dir = mkdtempSync("/tmp/sassywares/scratch/r02-budget-");
  dirs.push(dir);
  return createBudget(dir, limits);
}
const charge = { calls: 1, costNanos: 10, latencyMs: 10 };

test("each reported overrun dimension blocks later admissions and repeated reports do not double charge", () => {
  for (const dimension of ["calls", "costNanos", "latencyMs"] as const) {
    const handle = setup();
    const reservation = reserveBudget(handle, charge)!;
    const actual = { ...charge, [dimension]: dimension === "calls" ? 4 : 40 };
    expect(reconcileBudget(reservation, actual)).toBe(true);
    expect(reconcileBudget(reservation, actual)).toBe(true);
    expect(reconcileBudget(reservation, charge)).toBe(true);
    const state = JSON.parse(readFileSync(join(handle.directory, "state.json"), "utf8"));
    expect(state.spent).toEqual(actual);
    expect(reserveBudget(handle, charge)).toBeUndefined();
    expect(cleanupBudget(handle)).toBe(true);
  }
});

test("unknown reservation and arithmetic overflow leave a durable closed pool", () => {
  const handle = setup({ calls: 4, costNanos: Number.MAX_SAFE_INTEGER, latencyMs: 40 });
  const first = reserveBudget(handle, charge)!;
  expect(reserveBudget(handle, charge)).toBeDefined();
  expect(reconcileBudget(first, { ...charge, costNanos: Number.MAX_SAFE_INTEGER })).toBe(false);
  expect(reserveBudget(handle, charge)).toBeUndefined();
  expect(cleanupBudget(handle)).toBe(true);

  const other = setup();
  expect(reconcileBudget({ handle: other, id: "unknown" }, charge)).toBe(false);
  expect(reserveBudget(other, charge)).toBeUndefined();
  expect(cleanupBudget(other)).toBe(true);
});

test("a pending reconciliation marker blocks admission even when the lock is free", () => {
  const handle = setup();
  writeFileSync(join(handle.directory, "reconcile-pending"), "");
  expect(reserveBudget(handle, charge)).toBeUndefined();
  expect(cleanupBudget(handle)).toBe(true);
});

test("settlement retries a transient lock held by another process", async () => {
  const handle = setup();
  const reservation = reserveBudget(handle, charge, true)!;
  const script = `import { mkdirSync, writeFileSync, rmdirSync, readdirSync } from 'node:fs'; import { join } from 'node:path'; const d = process.argv[1]; mkdirSync(join(d, 'lock')); writeFileSync(join(d, 'ready'), ''); const deadline = Date.now() + 10000; while (!readdirSync(d).some(n => n.startsWith('reconcile-'))) { if (Date.now() >= deadline) throw new Error('reconciliation marker not observed'); await Bun.sleep(1); } writeFileSync(join(d, 'observed'), ''); rmdirSync(join(d, 'lock'));`;
  const child = Bun.spawn([process.execPath, "-e", script, handle.directory], { stdout: "pipe", stderr: "pipe" });
  try {
    const deadline = Date.now() + 10000;
    while (true) { try { readFileSync(join(handle.directory, "ready")); break; } catch { if (Date.now() >= deadline) throw new Error("child did not acquire lock"); await Bun.sleep(1); } }
    expect(reconcileBudget(reservation, charge)).toBe(true);
    expect(await child.exited).toBe(0);
    expect(readFileSync(join(handle.directory, "observed"), "utf8")).toBe("");
    expect(reserveBudget(handle, charge, true)).toBeDefined();
  } finally { child.kill(); await child.exited; expect(cleanupBudget(handle)).toBe(true); }
}, 15000);

test("simultaneous processes cannot admit more than the shared limit", async () => {
  const handle = setup({ calls: 1, costNanos: 10, latencyMs: 10 });
  const module = resolve(import.meta.dir, "../src/budget.ts");
  const script = `import { reserveBudget } from ${JSON.stringify(module)}; import { writeFileSync, existsSync } from 'node:fs'; import { join } from 'node:path'; const h = JSON.parse(process.argv[1]); const n = process.argv[2]; writeFileSync(join(h.directory, 'ready-' + n), ''); while (!existsSync(join(h.directory, 'go'))) await Bun.sleep(1); console.log(reserveBudget(h, {calls:1,costNanos:10,latencyMs:10}) ? 'yes' : 'no');`;
  const children = Array.from({ length: 8 }, (_, i) => Bun.spawn([process.execPath, "-e", script, JSON.stringify(handle), String(i)], { stdout: "pipe", stderr: "pipe" }));
  try {
    const deadline = Date.now() + 10000;
    while (!children.every((_, i) => { try { readFileSync(join(handle.directory, `ready-${i}`)); return true; } catch { return false; } })) {
      if (Date.now() >= deadline) throw new Error("children did not reach admission barrier");
      await Bun.sleep(5);
    }
    writeFileSync(join(handle.directory, "go"), "");
    const results = await Promise.all(children.map(async child => ({ output: (await new Response(child.stdout).text()).trim(), error: await new Response(child.stderr).text(), exit: await child.exited })));
    expect(results.map(r => [r.exit, r.error])).toEqual(Array.from({ length: 8 }, () => [0, ""]));
    expect(results.filter(r => r.output === "yes")).toHaveLength(1);
    expect(reserveBudget(handle, charge)).toBeUndefined();
  } finally {
    for (const child of children) child.kill();
    await Promise.all(children.map(child => child.exited));
    expect(cleanupBudget(handle)).toBe(true);
  }
}, 15000);
