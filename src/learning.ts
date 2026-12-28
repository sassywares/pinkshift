import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { TaskKey } from "./capabilities.js";

export type Assessment = "simple" | "complex" | "ambiguous";
export const CAPS = { calls: 3, dollars: 0.01, perCall: 0.002, latencyMs: 800, textChars: 1200, cache: 64 };
// Root prompt only: one unit per 500 characters or explicit numbered step,
// capped before arithmetic; descendants never increase this allowance.
export function workloadLimits(text: string) {
  const steps = Math.min(30, (text.slice(0, 15000).match(/(?:^|\n)\s*(?:\d+[.)]|[-*])\s+/g) ?? []).length);
  const units = Math.max(1, Math.ceil(Math.min(text.length, 15000) / 500), steps);
  const calls = Math.min(30, Math.max(3, units));
  return { calls, costNanos: calls * Math.round(CAPS.perCall * 1e9), latencyMs: calls * CAPS.latencyMs };
}
export const counters = { assessments: 0, reused: 0, calls: 0, failures: 0, exhausted: 0, estimatedDollars: 0, reportedDollars: 0, storageWrites: 0, storageFailures: 0 };
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

const assessmentKey = (text: string, scope = "") => hash(scope + "\0" + text);

export const demandingAction = /\b(?:architect|refactor|debug|migrat|security|implement|investigate)\w*\b/i;
export const routineAction = /\b(?:explain|summari[sz]e|rename|format|hello|what is)\b/i;
export function localAssessment(text: string): Assessment {
  if (demandingAction.test(text) || /\bcomplex\w*\b/i.test(text) || text.length > 1500) return "complex";
  if (routineAction.test(text) || text.length < 35) return "simple";
  return "ambiguous";
}

export async function openDatabase(path: string) {
  if (typeof (globalThis as any).Bun !== "undefined") {
    const { Database } = await import("bun:sqlite");
    return new Database(path);
  }
  const { DatabaseSync } = await import("node:sqlite");
  return new DatabaseSync(path);
}

export class RouterLearning {
  private cache = new Map<string, Assessment>();
  private standaloneLast?: Assessment;
  private calls = 0;
  private spent = 0;
  private db: any;
  private projectHash: string;
  constructor(private directory: string, project: string, private sharedBudget = false) { this.projectHash = hash(project); }
  recalled(text: string, scope: string) {
    return this.cache.get(assessmentKey(text, scope));
  }
  async assess(text: string, classify?: (admit: (estimate: number) => boolean, report: (dollars: number) => void) => Promise<Assessment | undefined>, estimate?: number, scope?: string): Promise<Assessment> {
    const key = assessmentKey(text, scope);
    const cached = this.cache.get(key);
    if (cached) {
      counters.reused++;
      if (scope === undefined) this.standaloneLast = cached;
      return cached;
    }
    // Only a standalone, single-stream learner can assume an implicit predecessor.
    // Pi supplies a scoped cache and its own branch transcript, never a cwd-wide "last".
    if (scope === undefined && this.standaloneLast && /^(?:also )?(?:follow up|continue)[.!]?$/i.test(text.trim())) {
      counters.reused++;
      return this.standaloneLast;
    }
    counters.assessments++;
    let result = localAssessment(text);
    if (result === "ambiguous" && classify) {
      let admitted = false, reported = false, reserved = 0;
      const admit = (amount: number) => {
        if (admitted) return false;
        if ((!this.sharedBudget && (this.calls >= CAPS.calls || this.spent + amount > CAPS.dollars)) || !Number.isFinite(amount) || amount < 0 || amount > CAPS.perCall) { counters.exhausted++; return false; }
        admitted = true; reserved = amount;
        this.calls++; this.spent += amount; counters.calls++; counters.estimatedDollars += amount;
        return true;
      };
      const report = (amount: number) => {
        if (!admitted || reported || !Number.isFinite(amount) || amount < 0) return;
        reported = true; counters.reportedDollars += amount;
        this.spent += Math.max(0, amount - reserved);
      };
      if (estimate === undefined || admit(estimate)) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const value = await Promise.race([classify(admit, report), new Promise<undefined>((resolve) => { timer = setTimeout(resolve, CAPS.latencyMs); })]);
          if (admitted && (value === "simple" || value === "complex")) result = value;
          else if (admitted) counters.failures++;
        } catch { if (admitted) counters.failures++; } finally { if (timer) clearTimeout(timer); }
      }
    }
    this.cache.set(key, result); if (this.cache.size > CAPS.cache) this.cache.delete(this.cache.keys().next().value!);
    if (scope === undefined) this.standaloneLast = result;
    return result;
  }
  private async open() {
      if (!this.db) {
        mkdirSync(this.directory, { recursive: true, mode: 0o700 });
        this.db = await openDatabase(join(this.directory, "learning.db"));
        this.db.exec("PRAGMA busy_timeout=100; CREATE TABLE IF NOT EXISTS observations (project TEXT NOT NULL, model TEXT NOT NULL, assessment TEXT NOT NULL, outcome TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(project, model, assessment, outcome))");
      }
  }
  async evidence(models: string[], assessment: TaskKey): Promise<Map<string, number>> {
    const scores = new Map<string, number>();
    try {
      await this.open();
      const query = this.db.prepare("SELECT outcome, n FROM observations WHERE project=? AND model=? AND assessment=?");
      for (const model of models) {
        const rows = query.all(this.projectHash, hash(model), assessment) as { outcome: string; n: number }[];
        let good = 0, bad = 0;
        for (const row of rows) {
          if (row.outcome === "validated-good") good += row.n;
          if (row.outcome === "validated-bad") bad += row.n;
        }
        // Only explicit quality validation influences quality ranking; successful transport is not quality.
        scores.set(model, 2 * (good - bad) / (good + bad + 10));
      }
    } catch { counters.storageFailures++; }
    return scores;
  }
  async observe(model: string, assessment: TaskKey, outcome: "success" | "failure" | "validated-good" | "validated-bad") {
    try {
      await this.open();
      this.db.prepare("INSERT INTO observations VALUES (?, ?, ?, ?, 1) ON CONFLICT(project, model, assessment, outcome) DO UPDATE SET n=n+1").run(this.projectHash, hash(model), assessment, outcome);
      counters.storageWrites++;
      return true;
    } catch { counters.storageFailures++; return false; }
  }
}
