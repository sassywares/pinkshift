import { mkdirSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serveChildren } from "./child.js";
import { tmpdir } from "node:os";
import { cleanupBudget, createBudget, reserveBudget, reconcileBudget, type BudgetHandle } from "./budget.js";
import { AUTO_LEVELS, PIN_LEVELS, prepareDelegation, readDelegationContext, type ChildSelection } from "./delegation.js";
import { estimateTokens, getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { clampThinkingLevel } from "@earendil-works/pi-ai";
import { chooseProviders } from "./enrollment.js";
import { createModelPicker, type Router } from "./models.js";
import { scopeCache } from "./scope-cache.js";
import { CAPS, counters, RouterLearning, workloadLimits } from "./learning.js";
import { assessTask, type TaskKey } from "./capabilities.js";
import { explainRanking, rankCandidates } from "./ranking.js";
import { renderExplanation, type Explanation } from "./explanation.js";
import { includesImage, pendingTool, reserve, userAffinity, userText, userWorkload } from "./affinity.js";
import { CatalogRefresh, type CatalogFetch } from "./catalog-refresh.js";
export { counters as routingCounters, CAPS as routingCaps } from "./learning.js";

function providersFile(path: string, label: string): string[] | undefined {
  let content: string;
  try {
    content = readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error(`Pinkshift cannot read ${label}: ${String(error)}`);
  }
  try {
    const config = JSON.parse(content);
    if (!config || typeof config !== "object" || Array.isArray(config) ||
        (config.providers !== undefined && (!Array.isArray(config.providers) ||
          !config.providers.every((provider: unknown) => typeof provider === "string")))) {
      throw new Error("providers must be an array of provider IDs");
    }
    return config.providers;
  } catch (error) {
    throw new Error(`Pinkshift: invalid ${label}: ${String(error)}`);
  }
}

function restrictions(cwd: string) {
  return providersFile(join(cwd, ".pi", "pinkshift.json"), ".pi/pinkshift.json");
}

function enrollmentPath() { return join(getAgentDir(), "pinkshift", "config.json"); }

/** Opt-in host boundary. Hold a lease until each foreground or background child exits. */
export function createRoutingHost(env: Record<string, string | undefined> = process.env, directory = tmpdir(),
  request: CatalogFetch | undefined = env === process.env ? globalThis.fetch : undefined) {
  const inherited = readDelegationContext(env);
  let refresh: CatalogRefresh | undefined;
  let handle: BudgetHandle | undefined;
  if (inherited) {
    try {
      const parsed = JSON.parse(inherited.budgetHandle);
      if (typeof parsed?.directory === "string" && typeof parsed?.id === "string") handle = parsed;
    } catch { /* invalid handles fail local */ }
  }
  let scope: { providers: string[]; cwd: string; general: boolean; model?: ExtensionContext["model"] } | undefined;
  let leases = 0;
  let closing = false;
  const cleanup = () => { if (closing && !leases && handle && !inherited && cleanupBudget(handle)) handle = undefined; };
  return {
    inherited,
    catalog() {
      const offline = inherited || closing || env.PI_OFFLINE || process.env.PI_OFFLINE;
      refresh ??= new CatalogRefresh(join(getAgentDir(), "pinkshift"), offline ? undefined : request);
      return refresh.snapshot();
    },
    stopRefresh() { refresh?.stop(); refresh = undefined; },
    setScope(providers: string[], cwd: string, general: boolean, model?: ExtensionContext["model"]) { scope = { providers, cwd, general, model }; },
    budget(workload = "") {
      if (closing) return undefined;
      if (!handle && !inherited) {
        try { handle = createBudget(directory, workloadLimits(workload)); } catch { return undefined; }
      }
      return handle;
    },
    hold() {
      if (closing) return undefined;
      leases++;
      let released = false;
      return () => { if (!released) { released = true; leases--; cleanup(); } };
    },
    prepareChild(selection: ChildSelection, providers: readonly string[] = scope?.providers ?? [], childCwd = scope?.cwd, model?: ExtensionContext["model"]) {
      if (!scope || !childCwd || closing || (model && scope.model !== model)) throw new Error("Pinkshift: no active Auto routing scope");
      const parentAllowed = restrictions(scope.cwd);
      const childAllowed = restrictions(childCwd);
      const enrolled = scope.general ? providersFile(enrollmentPath(), "pinkshift/config.json") ?? [] : undefined;
      const liveScope = scope.providers.filter(p => (!parentAllowed || parentAllowed.includes(p)) &&
        (!childAllowed || childAllowed.includes(p)) && (!enrolled || enrolled.includes(p)));
      const budget = this.budget();
      if (!budget) throw new Error("Pinkshift: shared budget unavailable");
      const prepared = prepareDelegation({ parent: "auto", env, providers: providers.filter(p => liveScope.includes(p)), budgetHandle: inherited?.budgetHandle ?? JSON.stringify(budget), selection })!;
      if (!prepared.context.providers.length) throw new Error("Pinkshift: no permitted providers for this child");
      const release = this.hold()!;
      return { ...prepared, scope: scope.general ? undefined : scope.providers[0], release };
    },
    close() { closing = true; this.stopRefresh(); cleanup(); },
  };
}

export default function pinkshift(pi: ExtensionAPI, host = createRoutingHost()) {
  let explanation: Explanation | undefined;
  let selectionEpoch = 0;
  const publish = (selection: {
    scope: "general" | "provider";
    virtualProvider: string;
    virtualModel: string;
    provider: string;
    model: string;
    thinkingLevel: ExtensionContext["thinkingLevel"];
  } | null) => {
    try { pi.events?.emit("pinkshift:selection", selection); } catch { /* optional consumers cannot disrupt routing */ }
  };
  const resetSelection = () => {
    selectionEpoch++;
    if (explanation) publish(null);
    explanation = undefined;
  };
  const launch = host.inherited?.launch;
  const picker = createModelPicker(pi, router, host.inherited ? undefined : scopeCache(getAgentDir()));
  const requiredLaunch = () => launch && pi.getFlag(launch.provider);
  const selectedLaunch = (ctx: ExtensionContext, model = ctx.model) =>
    launch && model && model === ctx.model && model.provider === launch.provider && model.id === "auto" &&
    model.api === "pi-virtual" && ctx.modelRegistry.find(launch.provider, "auto") === model;
  const refusal = "Pinkshift: delegated virtual model not selected; refusing child prompt";
  let current: ExtensionContext | undefined;
  serveChildren(pi, host, fileURLToPath(import.meta.url), () => current, model => picker.known.has(model));
  if (launch) {
    // CLI model lookup precedes session_start. Bind only this launch's private pair,
    // never a public picker ID that could already name a physical model.
    const { provider, scope } = launch;
    pi.registerVirtualModel({ provider, id: "auto", name: "Pinkshift child", ...router(scope, provider, "auto") });
    pi.registerFlag(provider, { type: "boolean", description: "Require this delegated Pinkshift launch" });
    // Pi also accepts case-insensitive/fuzzy CLI matches. Never send the prompt
    // if startup selected a physical model or another extension changed it.
    pi.on("input", (_event, ctx) => {
      if (requiredLaunch() && !selectedLaunch(ctx)) {
        console.error(refusal);
        return { action: "handled" };
      }
    });
    // A later before_agent_start handler can change the live model after input.
    // Abort the active controller even if a same-key change skipped model_select.
    pi.on("agent_start", (_event, ctx) => {
      if (requiredLaunch() && !selectedLaunch(ctx)) {
        ctx.abort();
        console.error(refusal);
      }
    });
  }
  pi.on("session_start", async (_event, ctx) => {
    host.stopRefresh();
    current = ctx;
    const { modelRegistry } = ctx;
    resetSelection();
    // An unprimed Pi runtime can have a catalog but no availability snapshot.
    if (!modelRegistry.getAvailable().some(model => model.api !== "pi-virtual") && modelRegistry.refresh) {
      try { await modelRegistry.refresh(); } catch { /* use only the available snapshot */ }
    }
    const selected = ctx.model;
    const { replacement } = picker.refresh(modelRegistry, selected);
    if (replacement && ctx.model === selected && picker.owns(modelRegistry, replacement)) {
      const level = pi.getThinkingLevel();
      if (await pi.setModel(replacement) && ctx.model === replacement && picker.owns(modelRegistry, replacement) &&
          pi.getThinkingLevel() !== level) pi.setThinkingLevel(level);
    }
  });
  pi.on("model_select", (event, ctx) => {
    host.stopRefresh();
    if (requiredLaunch() && !selectedLaunch(ctx, event.model)) {
      ctx.abort();
      console.error(refusal);
    }
    current = ctx;
    resetSelection();
    picker.refresh(ctx.modelRegistry, ctx.model);
  });
  pi.on("thinking_level_select", resetSelection);
  pi.on("session_tree", resetSelection);
  pi.on("session_shutdown", (_event, ctx) => {
    resetSelection();
    current = undefined;
    host.close();
    picker.clear(ctx.modelRegistry, ctx.model);
  });
  const learners = new Map<string, RouterLearning>();
  let lastRoute: { learner: RouterLearning; model: string; assessment: TaskKey } | undefined;
  let feedbackRoute: typeof lastRoute;
  let inRun = false;
  pi.registerCommand("pinkshift", {
    description: "Manage enrollment, explain the last route (/pinkshift explain [full]), or rate the response (/pinkshift feedback good|bad)",
    handler: async (args, ctx) => {
      const command = args.trim();
      const [action, value, extra] = command.split(/\s+/);
      if (action === "explain" && (!value || value === "full") && !extra) {
        ctx.ui.notify(explanation ? renderExplanation(explanation, value === "full", ctx) : "No Pinkshift route to explain yet.", "info");
        return;
      }
      if (action === "feedback") {
        const rating = value?.toLowerCase();
        if (extra || (rating !== "good" && rating !== "bad") || !feedbackRoute || inRun) {
          ctx.ui.notify("Use /pinkshift feedback good|bad after a Pinkshift response.", "error");
          return;
        }
        const route = feedbackRoute;
        const saved = await route.learner.observe(route.model, route.assessment, rating === "good" ? "validated-good" : "validated-bad");
        if (saved) feedbackRoute = undefined;
        ctx.ui.notify(saved ? "Pinkshift feedback recorded." : "Pinkshift feedback could not be saved; try again.", saved ? "info" : "error");
        return;
      }
      if (command !== "" && command !== "enroll") { ctx.ui.notify("Use /pinkshift, /pinkshift enroll, /pinkshift explain [full], or /pinkshift feedback good|bad.", "error"); return; }
      if (ctx.mode !== "tui") { ctx.ui.notify("Pinkshift enrollment requires Pi’s interactive terminal.", "error"); return; }
      try {
        const path = enrollmentPath();
        const initial = providersFile(path, "pinkshift/config.json");
        const { providers: choices } = picker.refresh(ctx.modelRegistry, ctx.model);
        const saved = await chooseProviders(ctx, choices, initial);
        if (saved === undefined) return;
        mkdirSync(join(getAgentDir(), "pinkshift"), { recursive: true });
        const lock = `${path}.lock`;
        try { mkdirSync(lock); } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("Pinkshift enrollment is being saved elsewhere; reopen /pinkshift and try again.");
          throw error;
        }
        try {
          if (JSON.stringify(providersFile(path, "pinkshift/config.json")) !== JSON.stringify(initial)) {
            throw new Error("Pinkshift enrollment changed while this dialog was open; reopen /pinkshift and try again.");
          }
          writeFileSync(path, JSON.stringify({ providers: saved }, null, 2) + "\n", { mode: 0o600 });
        } finally { rmdirSync(lock); }
        ctx.ui.notify("You’re all set. Let’s get to work.", "info");
      } catch (error) { ctx.ui.notify(String(error), "error"); }
    },
  });
  let lastTurnFailed = false;
  let retries = 0;
  const unhealthy = new Set<string>();
  const resetRecovery = () => { retries = 0; unhealthy.clear(); };
  pi.on("before_agent_start", async () => { inRun = true; lastRoute = undefined; feedbackRoute = undefined; lastTurnFailed = false; resetRecovery(); });
  pi.on("turn_end", async (event) => {
    lastTurnFailed = event.message.stopReason === "error";
    const route = inRun ? lastRoute : undefined;
    lastRoute = undefined;
    feedbackRoute = undefined;
    const actualModel = `${event.message.provider}/${event.message.model}`;
    if (route && route.model === actualModel && (lastTurnFailed || event.message.stopReason === "stop")) {
      await route.learner.observe(route.model, route.assessment, lastTurnFailed ? "failure" : "success");
      if (!lastTurnFailed) feedbackRoute = route;
    }
    if (!lastTurnFailed) resetRecovery();
  });
  pi.on("agent_settled", async () => { inRun = false; lastRoute = undefined; lastTurnFailed = false; resetRecovery(); });
  function router(scope: string | undefined, virtualProvider: string, virtualModel: string): Router {
      const general = scope === undefined;
      const provider = scope ?? "pinkshift";
      const delegated = launch?.provider === virtualProvider;
      const pin = delegated ? launch?.pin : undefined;
      return {
        thinkingLevels: pin ? PIN_LEVELS : AUTO_LEVELS,
        async route(request, routeCtx) {
          // Pi may still resolve a virtual model after abort. Reject before any classifier work.
          if (requiredLaunch()) {
            request.signal?.throwIfAborted();
            if (!delegated || !selectedLaunch(routeCtx, request.model)) throw new Error(refusal);
          }
          const epoch = selectionEpoch;
          const allowed = restrictions(routeCtx.cwd);
          const inherited = host.inherited;
          const enrolled = general ? providersFile(enrollmentPath(), "pinkshift/config.json") ?? [] : undefined;
          if (enrolled && !enrolled.length) {
            throw new Error("Pinkshift: general Auto has no enrolled providers. Run /pinkshift to enroll providers.");
          }
          if (enrolled && allowed && !enrolled.some((id) => allowed.includes(id))) {
            throw new Error("Pinkshift: no enrolled providers are permitted by .pi/pinkshift.json. Update enrollment or project restrictions.");
          }
          if (!general && allowed && !allowed.includes(provider)) {
            throw new Error(`Pinkshift: provider ${provider} is prohibited by .pi/pinkshift.json.`);
          }
          if (!general && inherited && !inherited.providers.includes(provider)) {
            throw new Error(`Pinkshift: provider ${provider} conflicts with delegated provider scope.`);
          }
          const scopedProviders = (enrolled ?? [provider]).filter(id => (!allowed || allowed.includes(id)) && (!inherited || inherited.providers.includes(id)));
          if (!scopedProviders.length) throw new Error("Pinkshift: delegated provider scope permits no Auto providers.");
          if (delegated) picker.known.add(request.model);
          host.setScope(scopedProviders, routeCtx.cwd, general, request.model);
          // Resolve pins exactly in the child's catalog. Pi CLI's fuzzy/custom model
          // fallback must never silently dispatch a different physical model.
          const target = pin && routeCtx.modelRegistry.find(pin.provider, pin.model);
          if (pin && (!scopedProviders.includes(pin.provider) || !target || target.api === "pi-virtual" ||
              target.provider !== pin.provider || target.id !== pin.model)) {
            throw new Error(`Pinkshift: delegated pin ${pin.provider}/${pin.model} is unavailable or outside provider scope`);
          }
          const hasImage = request.messages.some(includesImage);
          // Combine Pi's transcript estimate with the most recent measured usage; either can
          // exceed the other after model switches, compaction, or unusually token-dense text.
          const estimated = request.messages.reduce((sum, message) => sum + estimateTokens(message), 0);
          let measured = 0;
          for (let i = request.messages.length - 1; i >= 0; i--) {
            const message = request.messages[i];
            if (message.role === "assistant" && message.stopReason !== "error" && message.stopReason !== "aborted" && message.usage) {
              const usage = message.usage;
              measured = (usage.totalTokens || usage.input + usage.output + usage.cacheRead + usage.cacheWrite) +
                request.messages.slice(i + 1).reduce((sum, trailing) => sum + estimateTokens(trailing), 0);
              break;
            }
          }
          const input = Math.max(estimated, measured);
          const catalog = target ? [target] : routeCtx.modelRegistry.getAll();
          const candidates = catalog.filter((model) =>
            scopedProviders.includes(model.provider) && model.api !== "pi-virtual" &&
            routeCtx.modelRegistry.hasConfiguredAuth(model) && model.input.includes("text") &&
            (!hasImage || model.input.includes("image")) &&
            Number.isFinite(model.contextWindow) && Number.isFinite(model.maxTokens) &&
            model.contextWindow > 0 && model.maxTokens > 0 &&
            input + reserve(input, model.maxTokens) < model.contextWindow);
          if (!candidates.length) {
            if (pin) throw new Error(`Pinkshift: no authenticated match safely fits this request for delegated pin ${pin.provider}/${pin.model}. Check its credentials, input support and context window.`);
            throw new Error(`Pinkshift: no authenticated ${provider} model safely fits this request. If a permitted summary model is available, explicitly run Pi /compact, then deliberately retry; compaction alone will not resume this request. Otherwise select a suitable model or provider.`);
          }
          const sticky = request.reason === "retry" ? request.failed : request.previous;
          let previous = sticky && candidates.find((model) => model.id === sticky.model.id && model.provider === sticky.model.provider);
          const toolTurn = request.reason !== "direct" && pendingTool(request.messages);
          if (toolTurn && !previous) {
            throw new Error("Pinkshift: the model for this tool continuation is unavailable or no longer fits. Check the provider or compact manually before trying again.");
          }
          if (request.reason === "retry") {
            // Pi owns backoff and whether a failure is retryable. Bound our dispatches even
            // when the user's Pi retry limit is higher, without changing their settings.
            if (++retries > 3) throw new Error("Pinkshift: recovery limit reached. Check the provider and deliberately try again.");
            const error = request.failed?.message.errorMessage ?? "";
            const transient = /\b(?:429|500|502|503|504|overloaded|rate.limit|temporar(?:y|ily) unavailable)\b/i.test(error);
            if (!pin && transient && request.failed && retries >= 2) {
              unhealthy.add(`${request.failed.model.provider}/${request.failed.model.id}`);
              if (!toolTurn && candidates.some((model) => !unhealthy.has(`${model.provider}/${model.id}`))) previous = undefined;
            }
          } else if (request.reason !== "direct") {
            resetRecovery();
          }
          if (pin && target) {
            // Pi's startup settings lookup saw the launch alias, not the physical pin.
            const thinkingLevel = pin.thinkingLevel ?? pi.getSettings().modelThinkingLevels?.[`${target.provider}/${target.id}`] ?? request.thinkingLevel;
            return { model: target, thinkingLevel: clampThinkingLevel(target, thinkingLevel) };
          }
          const snapshot = host.catalog();
          let learner = learners.get(routeCtx.cwd);
          if (!learner) { learner = new RouterLearning(join(getAgentDir(), "pinkshift"), routeCtx.cwd, true); learners.set(routeCtx.cwd, learner); }
          const { transcript, user } = userWorkload(request, routeCtx.sessionManager);
          const text = user ? userText(user) : "";
          const assessmentScope = JSON.stringify([epoch, virtualProvider, virtualModel, scopedProviders, request.reason === "direct"]);
          // Bind the root pool to the first routed root prompt, even when local.
          if (user) host.budget(text);
          const assessment = !user ? "ambiguous" : await learner.assess(text, async (admit, report) => {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), CAPS.latencyMs);
            const release = host.hold();
            if (!release) { clearTimeout(timer); return undefined; }
            const started = Date.now();
            try {
              const discovered = await Promise.all(scopedProviders.map(id =>
                routeCtx.modelRegistry.getAvailableOfType("classifier", id, { signal: controller.signal }).catch(() => [])));
              if (controller.signal.aborted) return undefined;
              const payload = { state: { task: text.slice(0, CAPS.textChars) }, questions: { difficulty: { type: "choice" as const, instructions: "Classify task difficulty", criteria: { simple: "Routine task", complex: "Requires substantial reasoning" } } } };
              // Byte count covers dense and escaped JSON; allowance covers adapter framing.
              // Structured output is an estimate, not a provider-enforced billing limit.
              const inputTokens = Buffer.byteLength(JSON.stringify(payload), "utf8") + 512;
              const priced = discovered.flat().filter(item => scopedProviders.includes(item.provider)).flatMap(item => {
                const cost = item.cost;
                if (!cost || (cost.tiers !== undefined && !Array.isArray(cost.tiers))) return [];
                const rates = [cost, ...(cost.tiers ?? [])];
                if (rates.some(rate => !Number.isFinite(rate.input) || !Number.isFinite(rate.output) || rate.input < 0 || rate.output < 0 ||
                  [rate.cacheRead, rate.cacheWrite].some(value => value !== undefined && (!Number.isFinite(value) || value < 0))) ||
                  (cost.tiers ?? []).some(tier => !Number.isSafeInteger(tier.inputTokensAbove) || tier.inputTokensAbove < 0)) return [];
                const estimate = (Math.max(...rates.flatMap(rate => [rate.input, rate.cacheRead ?? 0, rate.cacheWrite ?? 0])) * inputTokens + Math.max(...rates.map(rate => rate.output)) * 512) / 1_000_000;
                return Number.isFinite(estimate) && estimate <= CAPS.perCall ? [{ item, estimate }] : [];
              }).sort((a, b) => a.estimate - b.estimate)[0];
              if (!priced) return undefined;
              const { item: classifier, estimate } = priced;
              const handle = host.budget();
              if (!handle || controller.signal.aborted) return undefined;
              let reservation: ReturnType<typeof reserveBudget>;
              while (!controller.signal.aborted && Date.now() - started < CAPS.latencyMs) {
                reservation = reserveBudget(handle, { calls: 1, costNanos: Math.ceil(estimate * 1e9), latencyMs: CAPS.latencyMs }, true);
                if (reservation) break;
                await new Promise(resolve => setTimeout(resolve, 5));
              }
              if (!reservation) return undefined;
              const precharge = { calls: 1, costNanos: Math.ceil(estimate * 1e9), latencyMs: CAPS.latencyMs };
              const wait = Math.max(0, (reservation.batchClose ?? 0) - Date.now());
              if (wait) await new Promise(resolve => setTimeout(resolve, wait));
              if (controller.signal.aborted || Date.now() - started >= CAPS.latencyMs || !admit(estimate)) {
                reconcileBudget(reservation, precharge);
                return undefined;
              }
              let dollars: number | undefined;
              try {
                const result = await routeCtx.modelRegistry.classify(classifier, payload, { signal: controller.signal, timeoutMs: CAPS.latencyMs, maxRetries: 0 });
                const cost = result.usage?.cost?.total;
                if (typeof cost === "number" && Number.isFinite(cost) && cost >= 0) { dollars = cost; report(cost); }
                const answer = result.answers?.difficulty;
                return result.stopReason === "stop" && answer?.type === "choice" && (answer.choice === "simple" || answer.choice === "complex") ? answer.choice : undefined;
              } finally {
                reconcileBudget(reservation, { calls: 1, costNanos: dollars === undefined ? Math.ceil(estimate * 1e9) : Math.ceil(dollars * 1e9), latencyMs: Date.now() - started });
              }
            } finally { clearTimeout(timer); release(); }
          }, undefined, assessmentScope);
          const visualTask = !!user && includesImage(user);
          const task = assessTask(text, assessment, visualTask);
          const evidence = await learner.evidence(candidates.map((item) => `${item.provider}/${item.id}`), task.key);
          // Retry health and continuation binding are independent of user affinity.
          const healthy = !previous && request.reason === "retry"
            ? candidates.filter(item => !unhealthy.has(`${item.provider}/${item.id}`)) : [];
          const available = healthy.length ? healthy : candidates;
          // Pi 1.11 exposes no per-model subscription balance. Never infer it from rates or usage.
          const ranking = rankCandidates(available, task, snapshot, evidence, input);
          const decision = request.reason === "user" && previous && user && !toolTurn
            ? userAffinity(ranking, previous, transcript, text, input, brief => learner.recalled(brief, assessmentScope))
            : previous && request.reason !== "direct"
              ? { model: previous, reason: `stayed for ${toolTurn ? "tool" : request.reason} continuity` }
              : { model: ranking.best.model, reason: sticky && request.reason !== "direct"
                ? "switched: previous route unavailable or unhealthy" : "fresh ranking" };
          const { model } = decision;
          lastRoute = inRun ? { learner, model: `${model.provider}/${model.id}`, assessment: task.key } : undefined;
          const thinkingLevel = clampThinkingLevel(model, model === previous && sticky?.thinkingLevel ? sticky.thinkingLevel : request.thinkingLevel);
          // A selection or session change during assessment supersedes this display.
          if (epoch !== selectionEpoch) return { model, thinkingLevel };
          const excluded = catalog.filter(item => item.api !== "pi-virtual" && !available.includes(item)).map(item => {
            if (candidates.includes(item)) return `${item.provider}/${item.id} (unhealthy after transient retries)`;
            const reasons = [];
            if (!scopedProviders.includes(item.provider)) reasons.push("outside provider scope");
            else if (!routeCtx.modelRegistry.hasConfiguredAuth(item)) reasons.push("no configured authentication");
            if (!item.input.includes("text") || (hasImage && !item.input.includes("image"))) reasons.push("input modality");
            if (!Number.isFinite(item.contextWindow) || !Number.isFinite(item.maxTokens) || item.contextWindow <= 0 || item.maxTokens <= 0 || input + reserve(input, item.maxTokens) >= item.contextWindow) reasons.push("context fit");
            return `${item.provider}/${item.id} (${reasons.join(", ")})`;
          });
          explanation = {
            model: model.id, provider: model.provider, thinkingLevel,
            ranking: explainRanking(ranking, model, model === previous && request.reason !== "direct"),
            previous: sticky && request.reason !== "direct" ? `${sticky.model.provider}/${sticky.model.id}` : undefined,
            reason: decision.reason, input, window: model.contextWindow, reserve: reserve(input, model.maxTokens),
            scopedProviders, available: available.map(({ provider, id }) => ({ provider, id })), excluded,
            calls: counters.calls, estimated: counters.estimatedDollars, reported: counters.reportedDollars,
          };
          publish({ scope: general ? "general" : "provider", virtualProvider, virtualModel, provider: model.provider, model: model.id, thinkingLevel });
          return { model, thinkingLevel };
        },
      };
  }
  // Predispatch checks lack the incoming prompt, and error-triggered checks may
  // follow a failed route. Leave ordinary in-run threshold compaction to Pi.
  pi.on("session_before_compact", async (event, ctx) => {
    if (event.reason === "threshold" && (!inRun || lastTurnFailed) &&
        picker.owns(ctx.modelRegistry, ctx.model)) {
      return { cancel: true };
    }
  });
}
