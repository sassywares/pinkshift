import type { Catalog, Profile } from "./catalog.js";
import { capability, type Quality, type Task } from "./capabilities.js";

interface Rate { input: number; output: number; cacheRead?: number; cacheWrite?: number }
export interface Candidate {
  provider: string;
  id: string;
  contextWindow: number;
  cost?: Rate & { tiers?: (Rate & { inputTokensAbove: number })[] };
}

function prices(model: Candidate, input: number) {
  if (!model.cost) return undefined;
  let price: Rate = model.cost;
  let threshold = -1;
  const tiers = model.cost.tiers ?? [];
  if (!Array.isArray(tiers)) return undefined;
  for (const tier of tiers) {
    if (!tier || !Number.isSafeInteger(tier.inputTokensAbove) || tier.inputTokensAbove < 0) return undefined;
    if (input > tier.inputTokensAbove && threshold < tier.inputTokensAbove) {
      threshold = tier.inputTokensAbove;
      price = tier;
    }
  }
  const total = price.input + price.output;
  return Number.isFinite(total) && price.input >= 0 && price.output >= 0 ? price : undefined;
}

const priority: Record<Quality, number> = { meets: 3, partial: 2, unknown: 1, shortfall: 0 };

/** Only call with eligible candidates. Affinity and retry policy belong to the caller. */
export function rankCandidates<M extends Candidate>(models: readonly M[], task: Task, catalog: Catalog,
  local: ReadonlyMap<string, number>, input: number, capacity?: ReadonlyMap<string, number>) {
  const profiles = new Map<string, Profile>(catalog.models.map(row => [`${row.provider}/${row.id}`, row]));
  const candidates = models.map(model => {
    const key = `${model.provider}/${model.id}`;
    const profile = profiles.get(key);
    const remaining = capacity?.get(key);
    const price = prices(model, input);
    return {
      model, ...capability(task, profile, local.get(key) ?? 0),
      price, rate: price && price.input + price.output, fast: profile?.fast === true,
      capacity: remaining !== undefined && remaining >= 0 && remaining <= 1 ? remaining : undefined,
    };
  });
  if (!candidates.length) throw new Error("Expected eligible candidates");
  type Entry = typeof candidates[number];
  const qualityOrder = (a: Entry, b: Entry) => priority[b.quality] - priority[a.quality] ||
    b.validated - a.validated || Number(!!b.benchmarks.length) - Number(!!a.benchmarks.length);
  candidates.sort(qualityOrder);
  const peers = candidates.filter(item => !qualityOrder(item, candidates[0]));
  const sufficient = peers[0].quality === "meets";
  // Compare only like-for-like data across the full peer set. Pairwise skipping
  // of missing rates or capacity could make the comparator non-transitive.
  const useCapacity = sufficient && peers.every(item => item.capacity !== undefined);
  const useRate = sufficient && peers.every(item => item.rate !== undefined);
  peers.sort((a, b) =>
    (useCapacity ? b.capacity! - a.capacity! : 0) || (useRate ? a.rate! - b.rate! : 0) ||
    (sufficient ? Number(b.fast) - Number(a.fast) : 0) || b.model.contextWindow - a.model.contextWindow ||
    a.model.provider.localeCompare(b.model.provider) || a.model.id.localeCompare(b.model.id));
  return { task, candidates: peers.concat(candidates.slice(peers.length)), best: peers[0], sufficient, useCapacity, useRate, version: catalog.version };
}

export function explainRanking(result: ReturnType<typeof rankCandidates>, selected: Candidate, continuity: boolean) {
  const item = result.candidates.find(candidate => candidate.model === selected)!;
  const { task, version } = result;
  // Project only display facts about the actual selection, never the SDK model.
  const evidence: [string, string][] = [
    ["Catalog", `v${version}`],
    ["Quality", item.quality],
    ["Coverage", item.source ? `${item.source} recommendation: ${item.supported}` : "no catalog coverage"],
  ];
  for (const b of item.benchmarks) evidence.push(["Benchmark", `${b.name} ${b.percent}% (vendor-reported)`]);
  evidence.push(["Validation", `local signal ${item.validated.toFixed(2)}`]);
  if (item.capacity === undefined) evidence.push(["Capacity", "remaining subscription capacity unknown"]);
  let uncertainty: string | undefined;
  if (item.quality !== "meets") {
    uncertainty = continuity ? "quality uncertain on retained route" : "quality uncertain: no proven match; best eligible fallback";
  } else if (!continuity) {
    if (result.useCapacity) evidence.push(["Capacity", `remaining capacity ${item.capacity}`]);
    if (result.useRate) evidence.push(["Rate", `input + output rate ${item.rate} per million tokens`]);
    if (item.fast) evidence.push(["Speed", "vendor-described fast"]);
  }
  return { task: `${task.required} ${task.domain}`, continuity, uncertainty, evidence };
}
