import { expect, test } from "bun:test";
import { assessTask } from "../src/capabilities.js";
import { baseline } from "../src/catalog.js";
import { rankCandidates } from "../src/ranking.js";

const provider = "openai-codex";
const model = (id: string, input = 1) => ({ provider, id, contextWindow: 100000, cost: { input, output: 1 } });
const luna = model("gpt-6-luna"), sol = model("gpt-6.2-sol", 2);
const demanding = assessTask("debug this race", "complex", false);
const greeting = assessTask("hello", "simple", false);
const none = new Map<string, number>();

test("coding corroboration counts only on relevant work, never as a synthetic score", () => {
  const lead = model("gpt-6.3-astra", 100);
  const previous = model("gpt-6.2-astra", 1);
  const candidates = [previous, lead, model("gpt-6-luna", 0)];
  expect(rankCandidates(candidates, demanding, baseline, none, 100).best.model).toBe(lead);
  expect(rankCandidates(candidates.slice(0, 2), greeting, baseline, none, 100).best.model).toBe(previous);
  expect(rankCandidates([sol, luna], demanding, baseline, none, 100)).toMatchObject({
    sufficient: false, best: { quality: "partial", model: sol }, useRate: false,
  });
});

test("provider, exact ID and local outcomes matter, not reasoning, version, price or name", () => {
  const fake = { ...model("gpt-6.3-astra", 0), provider: "other", reasoning: true };
  const pro = { ...model("pro-ultra-gpt-99", 0), reasoning: true };
  const mini = { ...model("mini", 999), reasoning: false, contextWindow: 120000 };
  for (const items of [[fake, pro, mini], [mini, pro, fake]]) {
    const result = rankCandidates(items, demanding, baseline, none, 100);
    expect(result.candidates.every(item => item.quality === "unknown")).toBe(true);
    expect(result.best.model).toBe(mini);
    expect(rankCandidates(items, demanding, baseline, new Map([["other/gpt-6.3-astra", 1]]), 100).best.model).toBe(fake);
  }
});

test("only sufficient peers use known capacity, tier-aware price, then positive speed claims", () => {
  const capacity = new Map([[`${provider}/${luna.id}`, 0.1], [`${provider}/${sol.id}`, 0.9]]);
  expect(rankCandidates([luna, sol], greeting, baseline, none, 1, capacity).best.model).toBe(sol);
  capacity.delete(`${provider}/${luna.id}`);
  expect(rankCandidates([luna, sol], greeting, baseline, none, 1, capacity).best.model).toBe(luna);
  const tiered = { ...luna, cost: { ...luna.cost, tiers: [{ inputTokensAbove: 10, input: 5, output: 5 }] } };
  expect(rankCandidates([tiered, sol], greeting, baseline, none, 11).best.model).toBe(sol);
  const ordinary = { ...model("gpt-6.1-sol"), contextWindow: 200000 };
  expect(rankCandidates([ordinary, luna], greeting, baseline, none, 11).best.model).toBe(luna);
  expect(rankCandidates([model("gpt-6.1-sol", NaN), luna], greeting, baseline, none, 1).useRate).toBe(false);
});
