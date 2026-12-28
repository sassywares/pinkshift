import { createHash } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

export type Assessment = "simple" | "complex" | "ambiguous";
export const CAPS = { calls: 3, dollars: 0.01, perCall: 0.002, latencyMs: 800, textChars: 1200, cache: 64 };
export const counters = { assessments: 0, reused: 0, calls: 0, failures: 0, exhausted: 0, estimatedDollars: 0, reportedDollars: 0, storageWrites: 0, storageFailures: 0 };
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

export function localAssessment(text: string): Assessment {
  if (/\b(?:architect|refactor|debug|migrat|security|complex|implement|investigate)\w*\b/i.test(text) || text.length > 1500) return "complex";
  if (/\b(?:explain|summari[sz]e|rename|format|hello|what is)\b/i.test(text) || text.length < 35) return "simple";
  return "ambiguous";
}

export class RouterLearning {
  private cache = new Map<string, Assessment>();
  private last?: Assessment;
  private calls = 0;
  private spent = 0;
  private db: any;
  private projectHash: string;
  constructor(private directory: string, project: string) { this.projectHash = hash(project); }
  async assess(text: string, classify?: () => Promise<Assessment | undefined>, estimate = 0): Promise<Assessment> {
    const key = hash(text);
    const cached = this.cache.get(key);
    if (cached) { counters.reused++; this.last = cached; return cached; }
    if (this.last && /^(?:and\b|also\b|now\b|then\b|continue\b|what about\b|same\b)/i.test(text.trim())) { counters.reused++; return this.last; }
    counters.assessments++;
    let result = localAssessment(text);
    if (result === "ambiguous" && classify) {
      if (this.calls >= CAPS.calls || !Number.isFinite(estimate) || estimate < 0 || estimate > CAPS.perCall || this.spent + estimate > CAPS.dollars) counters.exhausted++;
      else {
        this.calls++; this.spent += estimate; counters.calls++; counters.estimatedDollars += estimate;
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const value = await Promise.race([classify(), new Promise<undefined>((resolve) => { timer = setTimeout(resolve, CAPS.latencyMs); })]);
          if (value === "simple" || value === "complex") result = value; else counters.failures++;
        } catch { counters.failures++; } finally { if (timer) clearTimeout(timer); }
      }
    }
    this.cache.set(key, result); if (this.cache.size > CAPS.cache) this.cache.delete(this.cache.keys().next().value!);
    this.last = result; return result;
  }
  private async open() {
      if (!this.db) {
        mkdirSync(this.directory, { recursive: true, mode: 0o700 });
        if (typeof (globalThis as any).Bun !== "undefined") {
          const { Database } = await import("bun:sqlite");
          this.db = new Database(join(this.directory, "learning.db"));
        } else {
          const { DatabaseSync } = await import("node:sqlite");
          this.db = new DatabaseSync(join(this.directory, "learning.db"));
        }
        this.db.exec("PRAGMA busy_timeout=100; CREATE TABLE IF NOT EXISTS observations (project TEXT NOT NULL, model TEXT NOT NULL, assessment TEXT NOT NULL, outcome TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY(project, model, assessment, outcome))");
      }
  }
  async evidence(models: string[], assessment: Assessment): Promise<Map<string, number>> {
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
  async observe(model: string, assessment: Assessment, outcome: "success" | "failure" | "validated-good" | "validated-bad") {
    try {
      await this.open();
      this.db.prepare("INSERT INTO observations VALUES (?, ?, ?, ?, 1) ON CONFLICT(project, model, assessment, outcome) DO UPDATE SET n=n+1").run(this.projectHash, hash(model), assessment, outcome);
      counters.storageWrites++;
      return true;
    } catch { counters.storageFailures++; return false; }
  }
}

export function capabilityScore(model: { id: string; reasoning: boolean; cost: { input: number; output: number } }, task: Assessment): number {
  const strong = model.reasoning || /(?:opus|pro|ultra|large|reason|gpt-5)/i.test(model.id);
  const cheap = /(?:mini|small|flash|haiku|nano)/i.test(model.id);
  return (task === "complex" ? Number(strong) * 10 - Number(cheap) * 3 : Number(cheap) * 5) - Math.min(5, (model.cost?.input ?? 0) + (model.cost?.output ?? 0)) / 10;
}
