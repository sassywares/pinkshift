import type { Usage } from "@earendil-works/pi-ai";
import {
  calculateContextTokens, convertToLlm, DEFAULT_COMPACTION_SETTINGS, estimateTokens, generateSummaryWithUsage,
  SessionManager, SettingsManager,
  type ExtensionAPI, type ExtensionContext, type ModelRouteRequest, type SessionProjection, type TurnEndEvent,
} from "@earendil-works/pi-coding-agent";
import { includesImage, reserve } from "./affinity.js";

type Model = NonNullable<ExtensionContext["model"]>;
type Messages = ModelRouteRequest["messages"];

function validLimits(model: Model) {
  return Number.isFinite(model.contextWindow) && Number.isFinite(model.maxTokens) &&
    model.contextWindow > 0 && model.maxTokens > 0;
}

export function fits(input: number, model: Model) {
  return validLimits(model) && input + reserve(input, model.maxTokens) < model.contextWindow;
}

function measurement(message: SessionProjection["messages"][number]) {
  return message.role === "assistant" && message.stopReason !== "error" && message.stopReason !== "aborted" && message.usage
    ? calculateContextTokens(message.usage) : 0;
}

// The router and boundary both receive Pi's projected LLM messages. Retained
// assistants can still carry measurements of a prefix since edited or removed.
export function estimateInput(messages: Messages, manager?: ExtensionContext["sessionManager"]) {
  let estimated = 0, measured: number | undefined;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    const tokens = measured === undefined ? measurement(message) : 0;
    if (tokens > 0) {
      const latest = manager?.getBranch?.().findLast(entry => entry.type === "compaction" || entry.type === "context_edit" ||
        (entry.type === "message" && measurement(entry.message) > 0));
      measured = latest?.type === "compaction" || latest?.type === "context_edit" ? 0 : tokens + estimated;
    }
    estimated += estimateTokens(message);
  }
  return Math.max(estimated, measured ?? 0);
}

export function capacityError(label: string, input: number, models: Model[]) {
  const room = (m: Model) => m.contextWindow - reserve(input, m.maxTokens);
  let best: Model | undefined;
  for (const model of models) if (validLimits(model) && (!best || room(model) > room(best))) best = model;
  if (!best) return new Error(`Pinkshift: ${label} has no valid context or output limits. Check the model configuration.`);
  return new Error(`Pinkshift: no model safely fits ${label}: estimated input ${input} tokens + ${reserve(input, best.maxTokens)} headroom ` +
    `must be below ${best.contextWindow} on ${best.provider}/${best.id}. Shorten the input or choose a larger permitted model. ` +
    "If a permitted model can summarize, run /compact, verify success, then deliberately retry; compaction alone will not resume this request.");
}

export interface Dispatch {
  selection: Model;
  model: Model;
  thinkingLevel: ExtensionContext["thinkingLevel"];
  permitted: () => boolean;
}

function projectedSize(messages: Messages) {
  return messages.reduce((total, message) => total + estimateTokens(message), 0);
}

// A manual ctx.compact() aborts the running agent. A turn boundary instead
// commits the checkpoint before Pi prepares its natural continuation, so the
// actual post-summary prompt goes back through the ordinary virtual router.
export async function checkpoint(pi: ExtensionAPI, ctx: ExtensionContext, event: TurnEndEvent, route: Dispatch,
  onAttempt: () => void) {
  const { selection, model } = route;
  const { signal, sessionManager } = ctx;
  if (event.entries.length || event.context.pendingMessages.length || signal?.aborted) return;
  // Use Pi's own field-wise fallback and validation, including invalid ordinary
  // values hidden by an override. This isolated snapshot never writes settings.
  const settings = () => SettingsManager.inMemory({ compaction: pi.getSettings().compaction }).getCompactionSettings(selection);
  let effective;
  try { effective = settings(); }
  catch (error) { ctx.ui.notify(`Pinkshift: ${String(error)}`, "warning"); return; }
  if (!effective.enabled) return;
  const { reserveTokens: nativeReserve, keepRecentTokens: keep } = effective;
  const input = estimateInput(event.context.llmMessages, sessionManager);
  // Pi's threshold is strict > and routing happens first. Recompute the growing
  // reserve at the next input, even when the configured allowance is zero.
  const buffer = Math.max(1, Math.min(nativeReserve, DEFAULT_COMPACTION_SETTINGS.reserveTokens));
  if (fits(input + buffer, model)) return;
  // Leave an already-due, earlier native check to Pi. Its post-run check
  // uses the response measurement, not our potentially larger estimate.
  if (fits(input, model) && measurement(event.message) > model.contextWindow - nativeReserve) return;

  const entries = event.context.contextEntries;
  let retained = 0, cut = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    const { sourceEntry, messages } = entries[i];
    if (sourceEntry.type === "compaction" && messages.length) break;
    for (const m of messages) if (m.role !== "system") retained += estimateTokens(m);
    // Never split a tool call from its results, even with keepRecentTokens=0.
    if (retained >= keep && messages.some(m => m.role === "user" || m.role === "assistant")) {
      cut = i;
      break;
    }
  }
  if (cut <= 0 || !fits(retained, model)) return;
  const prefix = entries.slice(0, cut);
  const prior = prefix.find(e => e.sourceEntry.type === "compaction" && e.messages.length)?.sourceEntry;
  const history = prefix.flatMap(e => e.messages).filter(m => m.role !== "system" && m.role !== "compactionSummary");
  if (!history.length) return;

  const leaf = sessionManager.getLeafId();
  const currentModel = () => {
    if (signal?.aborted || ctx.model !== selection || !route.permitted() || ctx.hasPendingMessages() ||
        sessionManager.getLeafId() !== leaf) return;
    const live = ctx.modelRegistry.find(model.provider, model.id);
    return live && live.provider === model.provider && live.id === model.id && live.api === model.api &&
      live.input.includes("text") && ctx.modelRegistry.hasConfiguredAuth(live) ? live : undefined;
  };
  let usage: Usage | undefined;
  try {
    const result = await generateSummaryWithUsage(history, model, undefined, undefined, undefined, signal,
      undefined, prior?.type === "compaction" ? prior.summary : undefined, route.thinkingLevel,
      async (_, context, options) => {
        const live = currentModel();
        if (!live || !fits(estimateInput(context.messages), live)) throw new Error("summary request is not eligible or does not fit");
        onAttempt();
        const stream = await ctx.modelRegistry.streamSimple(live, context, options);
        // Pi's helper returns text even for an aborted provider response. Inspect
        // the stream's shared final result before giving it back to the helper.
        const response = await stream.result();
        const reported = response.usage;
        if (reported && [reported.input, reported.output, reported.cacheRead, reported.cacheWrite, reported.totalTokens,
          reported.cost?.total].every(value => Number.isFinite(value) && value >= 0)) usage = reported;
        if (response.stopReason !== "stop" || response.errorMessage) throw new Error(response.errorMessage || `summary stopped: ${response.stopReason}`);
        if (!usage || response.role !== "assistant" || !Array.isArray(response.content) || response.content.some(block =>
          block.type === "thinking" ? typeof block.thinking !== "string" : block.type !== "text" || typeof block.text !== "string")) {
          throw new Error("invalid summary response");
        }
        return stream;
      });
    const live = currentModel();
    const now = settings();
    if (!live || !now.enabled || now.keepRecentTokens !== keep || now.reserveTokens !== nativeReserve) return;
    if (!result.text.trim()) throw new Error("empty summary");

    // Preview exactly what Pi will commit, including system and summary wrappers,
    // context edits and the retained exchange. Compare like-for-like estimates:
    // a high provider measurement alone does not establish that history shrank.
    const firstKeptEntryId = entries[cut].sourceEntry.id;
    const header = sessionManager.getHeader();
    if (!header) return;
    const preview = SessionManager.inMemory(ctx.cwd, undefined, [header, ...sessionManager.getBranch()]);
    preview.appendCompaction(result.text, firstKeptEntryId, input);
    const projected = convertToLlm(preview.buildSessionProjection().messages);
    const after = projectedSize(projected);
    if (after >= projectedSize(event.context.llmMessages) || !fits(after, live) ||
        (projected.some(includesImage) && !live.input.includes("image"))) throw new Error("summary does not reduce context to a safe size");
    usage = undefined; // The accepted draft carries its own usage.
    return { entries: [{ type: "compaction" as const, firstKeptEntryId, summary: result.text, usage: result.usage }] };
  } catch (error) {
    if (!signal?.aborted) ctx.ui.notify(`Pinkshift: automatic summary failed: ${String(error)}`, "warning");
  } finally {
    if (usage) pi.appendUsage({ kind: "pinkshift-summary", provider: model.provider, model: model.id, usage, note: "Discarded automatic summary" });
  }
}
