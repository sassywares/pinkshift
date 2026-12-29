import { levels, type Domain, type Level, type Profile } from "./catalog.js";
import type { Assessment } from "./learning.js";

export type TaskKey = Assessment | `${Exclude<Domain, "general">}:${Assessment}`;
export interface Task {
  domain: Domain;
  required: Level;
  key: TaskKey;
}

export function assessTask(text: string, difficulty: Assessment, image: boolean): Task {
  const coding = /\b(?:cod(?:e|ing)|function|bug|debug\w*|implement\w*|refactor\w*|test[s]?|race|concurren\w*|deadlock|crash\w*|sql|api|repository|compiler|patch|program\w*)\b/i;
  const domain = image ? "visual" : coding.test(text.slice(0, 4096)) ? "coding" : "general";
  return {
    domain,
    required: difficulty === "complex" ? "demanding" : difficulty === "simple" ? "routine" : "everyday",
    key: domain === "general" ? difficulty : `${domain}:${difficulty}`,
  };
}

/** Corroborate a demanding coding label with both a concrete failure mode
 * and a requested recovery/verification constraint in the bounded user brief. */
export function specificDemand(task: Task, brief: string) {
  if (task.domain !== "coding" || task.required !== "demanding") return false;
  return /\b(?:race|deadlock|crash\w*|corrupt\w*|data loss|duplicate (?:charges?|payments?|writes?)|double[- ]spend\w*)\b/i.test(brief) &&
    /\b(?:prevent\w*|guarantee\w*|deterministic (?:concurrency )?(?:test|repro\w*)|counterexample|reproduc\w*|rollback|recovery|invariant\w*|idempoten\w*)\b/i.test(brief);
}

export type Quality = "meets" | "partial" | "unknown" | "shortfall";
export function capability(task: Task, profile: Profile | undefined, validated: number) {
  const supported = profile?.[task.domain] ?? null;
  const gap = supported && levels.indexOf(task.required) - levels.indexOf(supported);
  // A lower recommended scope is evidence of a policy gap, not proof of failure.
  // Reserve 'shortfall' for a material gap, not a missing or adjacent tier.
  let quality: Quality = gap === null ? "unknown" : gap <= 0 ? "meets" : gap === 1 ? "partial" : "shortfall";
  // The learner shrinks explicit ratings toward zero. ±1 needs at least ten
  // unanimous validations in this project, for this exact model and task key.
  if (validated <= -1) quality = "shortfall";
  if (validated >= 1) quality = "meets";
  const benchmarks = task.domain === "coding" && task.required === "demanding" ? profile?.benchmarks ?? [] : [];
  return { quality, supported, validated, benchmarks, source: supported ? profile?.source : undefined };
}
