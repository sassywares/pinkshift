import { expect, test } from "bun:test";
import type { Message } from "@earendil-works/pi-ai";
import { userAffinity } from "../src/affinity.js";
import { assessTask } from "../src/capabilities.js";
import { baseline } from "../src/catalog.js";
import { localAssessment } from "../src/learning.js";
import { rankCandidates, type Candidate } from "../src/ranking.js";

const provider = "openai-codex";
const luna = { provider, id: "gpt-6-luna", contextWindow: 100_000, maxTokens: 16_384,
  cost: { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 } };
const astra = { ...luna, id: "gpt-6.3-astra", cost: { input: 8, output: 40, cacheRead: 0.4, cacheWrite: 10 } };
type Model = Candidate & { maxTokens: number };
const hard = "Investigate the import bug";
const specific = "Now investigate the race and give a deterministic concurrency test";
const easy = "Rename the section";
const user = (content: string): Message => ({ role: "user", content, timestamp: 0 });
const exchange = (text: string, model: Model): Message[] => [user(text),
  { role: "assistant", model: model.id, provider: model.provider, stopReason: "stop" } as Message];

function decide(current: Model, proposal: Model, text: string, history: Message[] = [],
  local = new Map<string, number>(), input = 500) {
  const task = assessTask(text, localAssessment(text), false);
  const ranking = rankCandidates([current, proposal], task, baseline, local, input);
  return userAffinity(ranking, current, [...history, user(text)], text, input, () => undefined);
}

test("a specific shortfall or validated failure needs an eligible remedy; labels and marginal evidence are not enough", () => {
  const sol = { ...astra, id: "gpt-6.2-sol" };
  const unknown = { ...luna, id: "unlisted" };
  expect(decide(luna, astra, specific).model).toBe(astra);
  expect(decide(luna, sol, specific).model).toBe(luna);
  expect(decide(luna, unknown, specific).model).toBe(luna);
  expect(decide(unknown, astra, specific).model).toBe(unknown);
  expect(decide(sol, astra, specific).model).toBe(sol);
  expect(decide(sol, astra, specific, exchange(hard, sol)).model).toBe(astra);
  expect(decide(luna, astra, "This is a complex coding task").model).toBe(luna);
  expect(decide(luna, astra, "Implement a deterministic function to remove duplicate strings").model).toBe(luna);
  expect(decide(luna, astra, hard + " ".repeat(4096) + specific).model).toBe(luna);
  const other = { ...astra, id: "gpt-6.2-astra" };
  expect(decide(other, astra, specific, exchange(hard, other), new Map([[`${provider}/${astra.id}`, 0.2]])).model).toBe(other);
  const bad = new Map([[`${provider}/${unknown.id}`, -1]]);
  expect(decide(unknown, astra, hard, [], bad).reason).toContain("validated task shortfall");
});

test("trajectory is branch-, task- and model-local; stale or uncompleted work cannot vote", () => {
  const prior = exchange(hard, luna);
  expect(decide(luna, astra, hard, prior).model).toBe(astra);
  expect(decide(luna, astra, hard).model).toBe(luna);
  expect(decide(luna, astra, "New task: debug a bug", prior).model).toBe(luna);
  expect(decide(luna, astra, hard, exchange(hard, astra)).model).toBe(luna);
  expect(decide(luna, astra, hard, exchange("Investigate architecture", luna)).model).toBe(luna);
  expect(decide(luna, astra, hard, [user(hard), user(hard)]).model).toBe(luna);
  const tools = Array.from({ length: 48 }, () => ({ role: "toolResult" } as Message));
  expect(decide(luna, astra, hard, [...prior, ...tools]).model).toBe(luna);
  expect(decide(luna, astra, hard, [...prior, ...exchange("Rename this function", luna)]).model).toBe(luna);
});

for (const stopReason of ["aborted", "error"]) test(`a new task resets history even when its response ends in ${stopReason}`, () => {
  const interrupted = [user("New task: debug another bug"), { ...exchange(hard, luna)[1], stopReason } as Message];
  expect(decide(luna, astra, hard, [...exchange(hard, luna), ...interrupted]).model).toBe(luna);
  expect(decide(luna, astra, hard, interrupted).reason).toContain("workload 1.00");
});

test("equal-length histories can reach opposite decisions in either direction", () => {
  const weak = "A complex coding task";
  expect(decide(luna, astra, weak, exchange(weak, luna)).model).toBe(luna);
  expect(decide(luna, astra, hard, exchange(hard, luna)).model).toBe(astra);
  expect(decide(luna, astra, weak, [...exchange(weak, luna), ...exchange(weak, luna)]).model).toBe(astra);
  expect(decide(astra, luna, easy, exchange("Summarize that", astra)).model).toBe(astra);
  expect(decide(astra, luna, easy, exchange(easy, astra)).model).toBe(luna);
  expect(decide(astra, luna, easy, [...exchange("Investigate architecture", astra), ...exchange(easy, astra)]).model).toBe(astra);
});

test("downshift requires a verified match, current-tier savings after cache loss and room to grow", () => {
  const incumbent = { ...astra, contextWindow: 500_000 };
  const cheaper = (model: Model, input = 500) => decide(incumbent, model, easy, exchange(easy, incumbent), new Map(), input);
  expect(cheaper(luna).reason).toContain("cache-adjusted savings");
  expect(cheaper({ ...luna, id: "unknown" }).model).toBe(incumbent);
  expect(cheaper({ ...luna, cost: undefined }).model).toBe(incumbent);
  expect(cheaper({ ...luna, cost: { input: 0.1, output: 0.5 } }).model).toBe(incumbent);
  expect(cheaper({ ...luna, cost: { ...luna.cost, cacheWrite: 0.35 } }).reason).toContain("insufficient proven savings");
  const tiered = { ...luna, cost: { ...luna.cost, tiers: [{ ...luna.cost, inputTokensAbove: 500, cacheWrite: 0.5 }] } };
  expect(cheaper(tiered).model).toBe(tiered);
  expect(cheaper(tiered, 501).model).toBe(incumbent);
  expect(cheaper(luna, 80_000).reason).toContain("context growth margin");
  expect(cheaper(luna, 70_000).model).toBe(luna);
});
