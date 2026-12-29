import type { ExtensionContext, Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import { wrapTextWithAnsi } from "@earendil-works/pi-tui";
import { CAPS } from "./learning.js";
import type { explainRanking } from "./ranking.js";

/** One decision-time snapshot shared by both commands. No request, model or session references. */
export interface Explanation {
  model: string;
  provider: string;
  thinkingLevel: string;
  ranking: ReturnType<typeof explainRanking>;
  previous?: string;
  reason: string;
  input: number;
  window: number;
  reserve: number;
  scopedProviders: string[];
  available: { provider: string; id: string }[];
  excluded: string[];
  calls: number;
  estimated: number;
  reported: number;
}

// Affinity supplies prose, not a separate score. Only split off its explicit
// signal; never infer one from task difficulty or inspect the transcript again.
function decision(d: Explanation) {
  const action = d.ranking.continuity ? "Stayed" : d.previous ? `Switched from ${d.previous}` : "Fresh ranking";
  const prefix = `switched from ${d.previous}: `;
  let reason = d.reason;
  if (reason.startsWith(prefix)) {
    reason = reason.slice(prefix.length);
  } else if (reason === "fresh ranking") {
    reason = d.ranking.uncertainty ? "Best eligible fallback" : "Highest ranked eligible match";
  } else {
    reason = reason.replace(/^(stayed: |stayed for |switched: )/, "");
  }
  const trend = /; workload (-?\d+\.\d+)$/.exec(reason);
  return { action, reason: trend ? reason.slice(0, trend.index) : reason, workload: trend?.[1] };
}

// Provider and model IDs can come from third-party extensions. Neutralize
// control sequences, line breaks and bidi overrides before measuring or styling.
function clean(text: string) {
  return text.replace(/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu, "�");
}

function format(d: Explanation, full: boolean, width: number, theme?: Theme) {
  const lines: string[] = [];
  const tint = (color: ThemeColor, text: string) => theme ? theme.fg(color, text) : text;
  const heading = (title: string) => {
    if (lines.length) lines.push("");
    for (const line of wrapTextWithAnsi(title, width)) lines.push(tint("accent", theme ? theme.bold(line) : line));
  };
  const stacked = width < 34;
  const indent = stacked ? (width > 3 ? 2 : 0) : 12;
  const padding = " ".repeat(indent);
  const row = (label: string, value: string, color: ThemeColor = "text") => {
    if (stacked) {
      for (const line of wrapTextWithAnsi(`${label}:`, width)) lines.push(tint("muted", line));
    }
    const parts = wrapTextWithAnsi(clean(value), width - indent);
    parts.forEach((part, i) => {
      const lead = !stacked && !i ? tint("muted", label.padEnd(indent)) : padding;
      lines.push(lead + tint(color, part));
    });
  };
  const bullet = (text: string) => {
    const lead = width > 3 ? "• " : "";
    wrapTextWithAnsi(clean(text), width - lead.length).forEach((line, i) => {
      lines.push(tint("muted", i ? " ".repeat(lead.length) : lead) + tint("text", line));
    });
  };

  const { action, reason, workload } = decision(d);
  const estimate = `$${d.estimated.toFixed(6)}`;
  heading("Pinkshift · Routing decision");
  lines.push("");
  row("Model", d.model);
  row("Provider", d.provider);
  row("Thinking", d.thinkingLevel);
  row("Task", d.ranking.task);
  lines.push("");
  row("Decision", action);
  row("Reason", reason);
  if (d.ranking.uncertainty) row("Warning", d.ranking.uncertainty, "warning");

  if (!full) {
    lines.push("");
    row("Context", `${d.input} / ${d.window} tokens`);
    row("Candidates", `${d.available.length} eligible · ${d.excluded.length} excluded`);
    row("Classifier", `${d.calls} ${d.calls === 1 ? "call" : "calls"} · ${estimate} estimated (cumulative)`);
    lines.push("");
    for (const line of wrapTextWithAnsi("/pinkshift explain full · Show diagnostics", width)) lines.push(tint("muted", line));
    return lines.join("\n");
  }

  heading("Capability evidence");
  for (const [label, value] of d.ranking.evidence) row(label, value);
  heading("Continuity");
  row("Selection", d.ranking.continuity ? "Retained previous route" : "Ranked candidates");
  if (d.previous) row("Previous", d.previous);
  if (workload) row("Workload", workload);
  heading("Context");
  row("Input", `${d.input} tokens (estimated/measured)`);
  row("Window", `${d.window} tokens`);
  row("Reserve", `${d.reserve} output tokens`);
  heading(`Candidates by provider · ${d.available.length} eligible`);
  row("In scope", d.scopedProviders.join(", "));
  for (const [provider, models] of Map.groupBy(d.available, item => item.provider)) {
    row("Provider", provider);
    for (const model of models) bullet(model.id);
  }
  heading(`Exclusions · ${d.excluded.length}`);
  if (!d.excluded.length) lines.push(tint("muted", "None"));
  for (const excluded of d.excluded) bullet(excluded);
  heading("Classifier overhead");
  row("Scope", "Cumulative in this process at decision time", "muted");
  row("Calls", String(d.calls));
  row("Estimated", estimate);
  row("Reported", `$${d.reported.toFixed(6)}`);
  row("Usage", "Unknown usage retains its estimate", "muted");
  row("Per call", `$${CAPS.perCall} estimate cap · ${CAPS.latencyMs} ms wait limit`, "muted");
  return lines.join("\n");
}

export function renderExplanation(d: Explanation, full: boolean, ctx: ExtensionContext, columns = process.stdout.columns || Number(process.env.COLUMNS) || 80) {
  if (ctx.mode !== "tui") return format(d, full, 80);
  // Reserve both notification margins and Pi's optional persistent fullscreen scrollbar.
  const width = Math.max(1, columns - 3);
  try { return format(d, full, width, ctx.ui.theme); }
  catch { return format(d, full, width); } // An uninitialized Pi theme proxy can throw.
}
