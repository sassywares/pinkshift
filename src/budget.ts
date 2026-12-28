import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** All quantities are non-negative safe integers. Cost is in nanodollars; latency is in milliseconds. */
export type BudgetAmounts = { calls: number; costNanos: number; latencyMs: number };
export type BudgetHandle = { directory: string; id: string };
export type BudgetReservation = { handle: BudgetHandle; id: string; batchClose?: number };
type State = { id: string; limits: BudgetAmounts; spent: BudgetAmounts; reservations: Record<string, BudgetAmounts>; pending?: Record<string, boolean>; batchClose?: number };
const keys = ["calls", "costNanos", "latencyMs"] as const;
const valid = (a: BudgetAmounts) => !!a && keys.every(k => Number.isSafeInteger(a[k]) && a[k] >= 0);

/** Create exactly once at the root. Pass the returned handle unchanged to every descendant. */
export function createBudget(parentDirectory: string, limits: BudgetAmounts): BudgetHandle {
  if (!valid(limits)) throw new TypeError("Invalid budget limits");
  const directory = mkdtempSync(join(parentDirectory, "pinkshift-budget-"));
  const id = randomUUID();
  try {
    writeFileSync(join(directory, "state.json"), JSON.stringify({ id, limits, spent: { calls: 0, costNanos: 0, latencyMs: 0 }, reservations: {} }), { mode: 0o600, flag: "wx" });
    return { directory, id };
  } catch (error) { rmSync(directory, { recursive: true, force: true }); throw error; }
}

// A dead lock owner leaves the lock in place deliberately: no process can safely infer
// whether its write committed. Contention and all I/O errors also fail closed.
function update<T>(handle: BudgetHandle, fn: (state: State) => T, retryBusy = false): T | undefined {
  if (!handle || typeof handle.directory !== "string" || typeof handle.id !== "string") return undefined;
  const lock = join(handle.directory, "lock");
  const deadline = Date.now() + (retryBusy ? 100 : 0);
  for (;;) {
    try { mkdirSync(lock); break; } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || Date.now() >= deadline) return undefined;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2);
    }
  }
  try {
    const state = JSON.parse(readFileSync(join(handle.directory, "state.json"), "utf8")) as State;
    if (state.id !== handle.id || !valid(state.limits) || !valid(state.spent) || !state.reservations || typeof state.reservations !== "object") return undefined;
    const result = fn(state);
    const tmp = join(lock, "state.tmp");
    writeFileSync(tmp, JSON.stringify(state), { mode: 0o600, flag: "wx" });
    renameSync(tmp, join(handle.directory, "state.json"));
    return result;
  } catch { return undefined; }
  finally { try { rmSync(lock, { recursive: true, force: true }); } catch { /* leave unavailable */ } }
}

/** Precharge a conservative upper bound before dispatch; undefined means use local routing. */
export function reserveBudget(handle: BudgetHandle, charge: BudgetAmounts, requireSettlement = false): BudgetReservation | undefined {
  if (!valid(charge) || charge.calls < 1) return undefined;
  const id = randomUUID();
  const reservation = update(handle, state => {
    if (readdirSync(handle.directory).some(name => name.startsWith("reconcile-"))) return undefined;
    const pending = Object.keys(state.pending ?? {}).length;
    if (pending && (!requireSettlement || !state.batchClose || Date.now() >= state.batchClose)) return undefined;
    if (keys.some(k => charge[k] > state.limits[k] - state.spent[k])) return undefined;
    if (requireSettlement && !pending) state.batchClose = Date.now() + 30;
    for (const k of keys) state.spent[k] += charge[k];
    state.reservations[id] = { ...charge };
    if (requireSettlement) (state.pending ??= {})[id] = true;
    return { handle, id, ...(requireSettlement ? { batchClose: state.batchClose } : {}) };
  });
  // A reconciler may publish its marker while the admission lock is held. Keep
  // the precharge but deny dispatch if that happened before this final check.
  try { return reservation && !readdirSync(handle.directory).some(name => name.startsWith("reconcile-")) ? reservation : undefined; }
  catch { return undefined; }
}

/** Record actual usage, only increasing charges. No unused precharge is ever regranted.
 * Callers must enforce the reserved upper bounds while the classifier runs; if an
 * overrun is reported, it is charged and future reservations fail as appropriate. */
export function reconcileBudget(reservation: BudgetReservation, actual: BudgetAmounts): boolean {
  if (!reservation || !reservation.handle || typeof reservation.handle.directory !== "string" || typeof reservation.handle.id !== "string" || !valid(actual)) return false;
  // Publish an independent pending marker before attempting the lock. If the
  // update cannot commit, leave it behind so later reservations fail closed.
  const marker = join(reservation.handle.directory, `reconcile-${randomUUID()}`);
  try { writeFileSync(marker, "", { flag: "wx", mode: 0o600 }); } catch { return false; }
  const committed = update(reservation.handle, state => {
    const previous = state.reservations[reservation.id];
    if (!valid(previous)) return false;
    for (const k of keys) if (!Number.isSafeInteger(state.spent[k] + Math.max(0, actual[k] - previous[k]))) return false;
    for (const k of keys) { state.spent[k] += Math.max(0, actual[k] - previous[k]); previous[k] = Math.max(previous[k], actual[k]); }
    if (state.pending) delete state.pending[reservation.id];
    return true;
  }, true) ?? false;
  if (committed) { try { rmSync(marker); } catch { return false; } }
  return committed;
}

/** Root only, after every descendant has exited. `abandoned` also removes a lock
 * left by a crashed process; never use it while any descendant might still run. */
export function cleanupBudget(handle: BudgetHandle, abandoned = false): boolean {
  if (!handle || typeof handle.directory !== "string" || typeof handle.id !== "string") return false;
  const lock = join(handle.directory, "lock");
  if (abandoned) {
    try {
      const state = JSON.parse(readFileSync(join(handle.directory, "state.json"), "utf8"));
      if (state.id !== handle.id) return false;
      rmSync(handle.directory, { recursive: true });
      return true;
    } catch { return false; }
  }
  try { mkdirSync(lock); } catch { return false; }
  try {
    const state = JSON.parse(readFileSync(join(handle.directory, "state.json"), "utf8"));
    if (state.id !== handle.id) return false;
    rmSync(handle.directory, { recursive: true });
    return true;
  } catch { return false; }
  finally { try { rmSync(lock, { recursive: true, force: true }); } catch { /* unavailable */ } }
}
