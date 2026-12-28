import { expect, test } from "bun:test";
import { stripVTControlCharacters } from "node:util";
import { ScrollView, Text, visibleWidth } from "@earendil-works/pi-tui";
import { assessTask } from "../src/capabilities.js";
import { baseline } from "../src/catalog.js";
import { type Explanation, renderExplanation } from "../src/explanation.js";
import { explainRanking, rankCandidates } from "../src/ranking.js";

const model = { provider: "openai-codex", id: "gpt-6-luna", contextWindow: 100000, cost: { input: 1, output: 2 } };
const task = assessTask("hello", "simple", false);
const ranking = rankCandidates([model], task, baseline, new Map(), 100);
const snapshot: Explanation = {
  model: model.id, provider: model.provider, thinkingLevel: "high", ranking: explainRanking(ranking, model, false),
  reason: "fresh ranking", input: 100, window: model.contextWindow, reserve: 16384,
  scopedProviders: [model.provider, "other"],
  available: [model, { provider: "other", id: "alternate" }, { provider: model.provider, id: "second" }],
  excluded: ["other/small (context fit, input modality)"], calls: 1, estimated: 0.0012, reported: 0.0009,
};
const colors: Record<string, number> = { accent: 36, muted: 90, text: 37, warning: 33 };
const theme = {
  fg: (color: string, s: string) => `\x1b[${colors[color]}m${s}\x1b[39m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[22m`,
};
const tui = { mode: "tui", ui: { theme } } as never;

test("aligned summary and grouped full view survive unavailable themes and non-terminal clients", () => {
  const rpc = { mode: "rpc", ui: { theme } } as never;
  const uninitialized = { mode: "tui", ui: { get theme() { throw new Error("not initialized"); } } } as never;
  const summary = renderExplanation(snapshot, false, rpc);
  expect(summary).toBe(`Pinkshift · Routing decision

Model       gpt-6-luna
Provider    openai-codex
Thinking    high
Task        routine general

Decision    Fresh ranking
Reason      Highest ranked eligible match

Context     100 / 100000 tokens
Candidates  3 eligible · 1 excluded
Classifier  1 call · $0.001200 estimated (cumulative)

/pinkshift explain full · Show diagnostics`);
  expect(renderExplanation(snapshot, false, uninitialized, 82)).toBe(summary);
  const styled = renderExplanation(snapshot, true, tui, 82);
  expect(styled).toContain("\x1b[36m\x1b[1mCapability evidence");
  expect(styled).toContain("\x1b[90mModel");
  const full = stripVTControlCharacters(styled);
  expect(full).toBe(renderExplanation(snapshot, true, rpc));
  expect(full).toContain("Rate        input + output rate 3 per million tokens\nSpeed       vendor-described fast");
  expect(full).toContain("Input       100 tokens (estimated/measured)\nWindow      100000 tokens\nReserve     16384 output tokens");
  expect(full).toContain("In scope    openai-codex, other\nProvider    openai-codex\n• gpt-6-luna\n• second\nProvider    other\n• alternate");
  expect(full).toContain("Exclusions · 1\n• other/small (context fit, input modality)");
  expect(full).toContain("Estimated   $0.001200\nReported    $0.000900");
  expect(full).toContain("Unknown usage retains its estimate");
  expect(full).toContain("$0.002 estimate cap · 800 ms wait limit");
  expect(full).not.toMatch(/Workload|Previous/);
});

test("narrow Pi notifications wrap long IDs without truncation, control sequences or losing the retained signal", () => {
  const id = "wide-模型-" + "model".repeat(16);
  const provider = "provider-".repeat(10);
  const previous = `${provider}/${id}`;
  const d = {
    ...snapshot, model: id, provider, previous, reason: "stayed: lighter work not sustained; workload -0.15",
    ranking: { ...snapshot.ranking, continuity: true, uncertainty: "quality uncertain on retained route" },
    scopedProviders: [provider, "\x1b]52;c;malicious\x07"], available: [{ provider, id }],
    excluded: ["other/\r\n\x1b[2J\x9b31m\u202e\u2028END (context fit)"],
  };
  for (const columns of [80, 37, 36, 24, 15]) {
    for (const full of [false, true]) {
      const styled = renderExplanation(d, full, tui, columns);
      expect(styled).toContain("\x1b[33m");
      expect(styled).not.toMatch(/\x1b\]|\x1b\[2J|[\r\x07\x9b\u202e\u2028]/);
      const plain = stripVTControlCharacters(styled).split("\n");
      expect(plain.every(line => visibleWidth(line) <= columns - 3)).toBe(true);
      const notification = new Text(styled, 1, 0);
      const lines = new ScrollView(notification, { scrollbar: "always" }).render(columns);
      const rendered = lines.map(line => stripVTControlCharacters(line).trimEnd());
      expect(notification.render(columns)).toHaveLength(plain.length);
      expect(rendered).toEqual(plain.map(line => (" " + line).trimEnd()));
      if (columns >= 37) {
        expect(rendered[2]).toMatch(/^ Model {7}\S/);
        expect(rendered[3]).toMatch(/^ {13}\S/);
      } else {
        expect(rendered).toContain(" Model:");
      }
      const compact = stripVTControlCharacters(lines.join("")).replace(/\s/g, "");
      expect(compact).toContain(id);
      expect(compact).toContain(provider);
      expect(compact).toContain("qualityuncertainonretainedroute");
      if (full) {
        expect(compact).toContain(previous);
        expect(compact).toContain("-0.15");
        expect(compact).toContain("END(contextfit)");
      } else expect(compact).toContain("/pinkshiftexplainfull");
    }
  }
});
