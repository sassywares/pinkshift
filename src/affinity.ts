import type { Message, UserMessage } from "@earendil-works/pi-ai";
import type { ExtensionContext, ModelRouteRequest, SessionProjection } from "@earendil-works/pi-coding-agent";
import { assessTask, specificDemand, type Task } from "./capabilities.js";
import { demandingAction, localAssessment, routineAction, type Assessment } from "./learning.js";
import type { Candidate, rankCandidates } from "./ranking.js";

type Transcript = readonly SessionProjection["messages"][number][];

// Pi converts custom context, summaries and shell output to user messages.
// The session projection preserves roles, and Pi passes actual user messages
// through by reference. Never fall back to guessing from converted context.
export function userWorkload(request: ModelRouteRequest, manager: ExtensionContext["sessionManager"]):
  { transcript: Transcript; user?: UserMessage } {
  const { messages, reason } = request;
  if (reason === "direct") {
    // A standalone caller without a session can supply one plain-text prompt.
    // Converted context messages always have content arrays.
    const [prompt] = messages;
    return !manager && messages.length === 1 && prompt.role === "user" && typeof prompt.content === "string"
      ? { transcript: [], user: prompt } : { transcript: [] };
  }
  let transcript: Transcript;
  try {
    transcript = manager?.buildSessionProjection?.().messages ?? [];
  } catch {
    return { transcript: [] };
  }
  const user = transcript.findLast(message => message.role === "user");
  const lastResponse = messages.findLastIndex(message => message.role === "assistant" &&
    (reason === "user" || message.stopReason !== "toolUse"));
  return user && messages.lastIndexOf(user) > lastResponse ? { transcript, user } : { transcript: [] };
}

export function includesImage(message: Message) {
  return Array.isArray(message.content) && message.content.some(part => part.type === "image");
}

// Steering and converted extension context can both follow a tool result.
// Only an assistant response, not another user-shaped message, ends that exchange.
export function pendingTool(messages: readonly Message[]) {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message.role === "toolResult") return true;
    if (message.role === "assistant") {
      return message.stopReason === "toolUse" ||
        (Array.isArray(message.content) && message.content.some(part => part.type === "toolCall"));
    }
  }
  return false;
}

export function userText(message: UserMessage, limit = Infinity) {
  if (typeof message.content === "string") return message.content.slice(0, limit);
  let text = "";
  for (const part of message.content) {
    if (part.type !== "text") continue;
    if (text) text += " ";
    text += part.text.slice(0, limit - text.length);
    if (text.length >= limit) break;
  }
  return text;
}

export function reserve(input: number, maxTokens: number) {
  return Math.max(16384, maxTokens, Math.ceil(input * 0.2));
}

const newTask = /^\s*(?:new (?:task|topic)|unrelated|separately|start over)\b/i;
const reference = /^\s*(?:(?:now|then|also|and|please)\s+)*(?:continue|go on|follow up|same|(?:summari[sz]e|explain|implement|do|fix) (?:it|that|this))[.!?\s]*$/i;

// Signed evidence, not a count: a terse acknowledgement carries little
// information about the workload, and an unresolved label is neutral.
function signal(task: Task, text: string) {
  if (!text.trim() || task.required === "everyday") return 0;
  const hard = task.required === "demanding";
  const explicit = hard ? demandingAction : routineAction;
  const confidence = reference.test(text) ? 0.15 : explicit.test(text) ? 1 : 0.7;
  return hard ? confidence : -confidence;
}

// Reconstruct from this branch only. No session writes, route-call counter,
// second classifier invocation or history payload. Count a completed user
// exchange once, regardless of the number of tool calls or retries in it.
function trajectory(messages: Transcript, previous: Candidate, task: Task, text: string,
  recall: (text: string) => Assessment | undefined) {
  let score = signal(task, text);
  if (newTask.test(text)) return score;
  const latest = messages.findLastIndex(message => message.role === "user");
  let answered = false, weight = 0.6, turns = 0;
  for (let i = latest - 1; i >= 0 && i >= latest - 48 && turns < 7; i--) {
    const message = messages[i];
    if (message.role === "assistant" && message.stopReason === "stop") {
      if (message.provider !== previous.provider || message.model !== previous.id) break;
      answered = true;
    }
    if (message.role !== "user") continue;
    const brief = userText(message, 4096);
    if (answered) {
      answered = false;
      const prior = assessTask(brief, recall(brief) ?? localAssessment(brief), includesImage(message));
      if (prior.domain !== task.domain) break;
      score += weight * signal(prior, brief);
      weight *= 0.6;
      turns++;
    }
    if (newTask.test(brief)) break;
  }
  return score;
}

type Ranking<M extends Candidate> = ReturnType<typeof rankCandidates<M>>;

// Stress-test the cheaper route against a fully warm incumbent and a cold
// replacement. Require real savings on both legs without guessing token mix.
function worthwhile<M extends Candidate>(current: Ranking<M>["best"], best: Ranking<M>["best"]) {
  const a = current.price, b = best.price;
  if (!a || !b || a.cacheRead === undefined || b.cacheWrite === undefined ||
      !Number.isFinite(a.cacheRead) || a.cacheRead < 0 || !Number.isFinite(b.cacheWrite) || b.cacheWrite < 0) return false;
  const warm = Math.min(a.cacheRead, a.input);
  return warm > 0 && a.output > 0 && Math.max(b.input, b.cacheWrite) <= warm * 0.8 && b.output <= a.output * 0.8;
}

/** User turns only, after hard eligibility. A fresh ranking is a proposal. */
export function userAffinity<M extends Candidate & { maxTokens: number }>(ranking: Ranking<M>, previous: M,
  messages: Transcript, text: string, input: number, recall: (text: string) => Assessment | undefined) {
  const { best, task } = ranking;
  const stay = (reason: string) => ({ model: previous, reason: `stayed: ${reason}` });
  const change = (reason: string) => ({ model: best.model, reason: `switched from ${previous.provider}/${previous.id}: ${reason}` });
  if (!ranking.sufficient) return stay("no eligible proven quality match");
  if (best.model === previous) return stay("previous model still ranks first");
  const current = ranking.candidates.find(item => item.model === previous)!;
  const brief = text.slice(0, 4096);
  if (current.quality === "shortfall") {
    if (current.validated <= -1) return change("validated task shortfall; eligible match");
    if (specificDemand(task, brief)) return change("specific failure and recovery constraints confirm a catalog shortfall; eligible match");
  }
  const score = trajectory(messages, previous, task, brief, recall);
  const trend = `workload ${score.toFixed(2)}`;
  if (task.required === "demanding" && current.quality !== "meets") {
    return score >= 1.35 ? change(`sustained demanding work, ${current.quality} to meets; ${trend}`)
      : stay(`insufficient evidence of sustained demanding work; ${trend}`);
  }
  if (task.required !== "routine" || current.quality !== "meets") return stay("no material quality gain established");
  if (score > -1.5) return stay(`lighter work not sustained; ${trend}`);
  if (!worthwhile(current, best)) return stay("insufficient proven savings after cache costs");
  const target = best.model;
  if (target.contextWindow < previous.contextWindow &&
      input + reserve(input, target.maxTokens) + Math.max(4096, Math.ceil(input * 0.1)) >= target.contextWindow) {
    return stay("insufficient context growth margin for a smaller window");
  }
  return change(`sustained routine work with cache-adjusted savings; ${trend}`);
}
