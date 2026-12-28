import { mkdirSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { estimateTokens, getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CAPS, counters, capabilityScore, RouterLearning, type Assessment } from "./learning.js";
export { counters as routingCounters, CAPS as routingCaps } from "./learning.js";

const AUTO = "pinkshift-auto";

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

export default function pinkshift(pi: ExtensionAPI) {
  pi.registerCommand("pinkshift", {
    description: "Manage general Auto provider enrollment",
    handler: async (_args, ctx) => {
      if (!ctx.hasUI) { ctx.ui.notify("Pinkshift enrollment requires interactive UI.", "error"); return; }
      try {
        const path = enrollmentPath();
        const initial = providersFile(path, "pinkshift/config.json");
        const enrolled = new Set(initial ?? []);
        const catalog = ctx.modelRegistry.getAll().filter((model) => model.api !== "pi-virtual");
        const choices = [...new Set([...catalog.map((model) => model.provider), ...enrolled])].sort();
        while (true) {
          const options = choices.map((provider) => `${enrolled.has(provider) ? "[x]" : "[ ]"} ${provider}`);
          const selected = await ctx.ui.select("Pinkshift: toggle providers, then Save (Escape cancels)", [...options, "Save"]);
          if (selected === undefined) return;
          if (selected === "Save") break;
          const index = options.indexOf(selected);
          if (index < 0) return;
          const provider = choices[index];
          if (enrolled.has(provider)) enrolled.delete(provider); else enrolled.add(provider);
        }
        const saved = [...enrolled].sort();
        if (!await ctx.ui.confirm("Save Pinkshift enrollment?", saved.join(", ") || "No providers")) return;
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
        ctx.ui.notify("Pinkshift enrollment saved.", "info");
      } catch (error) { ctx.ui.notify(String(error), "error"); }
    },
  });
  const learners = new Map<string, RouterLearning>();
  let lastRoute: { learner: RouterLearning; model: string; assessment: Assessment } | undefined;
  let feedbackRoute: typeof lastRoute;
  pi.registerCommand("pinkshift-feedback", {
    description: "Rate the last Pinkshift response: good or bad",
    handler: async (args, ctx) => {
      const rating = args.trim().toLowerCase();
      if ((rating !== "good" && rating !== "bad") || !feedbackRoute || inRun) {
        ctx.ui.notify("Use /pinkshift-feedback good|bad after a Pinkshift response.", "error");
        return;
      }
      const route = feedbackRoute;
      const saved = await route.learner.observe(route.model, route.assessment, rating === "good" ? "validated-good" : "validated-bad");
      if (saved) feedbackRoute = undefined;
      ctx.ui.notify(saved ? "Pinkshift feedback recorded." : "Pinkshift feedback could not be saved; try again.", saved ? "info" : "error");
    },
  });
  let inRun = false;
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
  pi.on("session_start", async (_event, ctx) => {
    const catalog = ctx.modelRegistry.getAll();
    const providers = new Set(catalog.filter((model) => model.api !== "pi-virtual").map((model) => model.provider));
    // Pick a namespace not occupied by any catalog provider, including virtual models.
    let generalProvider = "pinkshift";
    for (let suffix = 1; catalog.some((model) => model.provider === generalProvider); suffix++) {
      generalProvider = `pinkshift-general${suffix === 1 ? "" : `-${suffix}`}`;
    }
    for (const provider of [...providers, generalProvider]) {
      const general = provider === generalProvider;
      if (catalog.some((model) => model.provider === provider && model.id === AUTO)) continue;
      pi.registerVirtualModel({
        provider,
        id: AUTO,
        name: general ? "Pinkshift General Auto" : "Pinkshift Auto",
        thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh"],
        async route(request, routeCtx) {
          const allowed = restrictions(routeCtx.cwd);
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
          const hasImage = request.messages.some((message) =>
            Array.isArray(message.content) && message.content.some((part) => part.type === "image"));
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
          const candidates = routeCtx.modelRegistry.getAll().filter((model) =>
            (enrolled !== undefined ? enrolled.includes(model.provider) && (!allowed || allowed.includes(model.provider)) : model.provider === provider) && model.api !== "pi-virtual" &&
            routeCtx.modelRegistry.hasConfiguredAuth(model) && model.input.includes("text") &&
            (!hasImage || model.input.includes("image")) &&
            Number.isFinite(model.contextWindow) && Number.isFinite(model.maxTokens) &&
            model.contextWindow > 0 && model.maxTokens > 0 &&
            input + Math.max(16384, model.maxTokens, Math.ceil(input * 0.2)) < model.contextWindow);
          if (!candidates.length) {
            throw new Error(`Pinkshift: no authenticated ${provider} model safely fits this request. If a permitted summary model is available, explicitly run Pi /compact, then deliberately retry; compaction alone will not resume this request. Otherwise select a suitable model or provider.`);
          }
          const sticky = request.reason === "retry" ? request.failed : request.previous;
          let previous = sticky && candidates.find((model) => model.id === sticky.model.id && model.provider === sticky.model.provider);
          const toolTurn = (request.reason === "retry" || request.reason === "continuation") &&
            request.messages.slice(request.messages.findLastIndex((message) => message.role === "user") + 1).some((message) =>
              message.role === "toolResult" || (message.role === "assistant" &&
                Array.isArray(message.content) && message.content.some((part) => part.type === "toolCall")));
          // Tool-bearing continuations must remain on their original physical model.
          if ((request.reason === "retry" || request.reason === "continuation") && toolTurn && !previous) {
            throw new Error("Pinkshift: the model for this tool continuation is unavailable or no longer fits. Check the provider or compact manually before trying again.");
          }
          if (request.reason === "retry") {
            // Pi owns backoff and whether a failure is retryable. Bound our dispatches even
            // when the user's Pi retry limit is higher, without changing their settings.
            if (++retries > 3) throw new Error("Pinkshift: recovery limit reached. Check the provider and deliberately try again.");
            const error = request.failed?.message.errorMessage ?? "";
            const transient = /\b(?:429|500|502|503|504|overloaded|rate.limit|temporar(?:y|ily) unavailable)\b/i.test(error);
            if (transient && request.failed && retries >= 2) {
              unhealthy.add(`${request.failed.model.provider}/${request.failed.model.id}`);
              if (!toolTurn && candidates.some((model) => !unhealthy.has(`${model.provider}/${model.id}`))) previous = undefined;
            }
          } else if (request.reason !== "direct") {
            resetRecovery();
          }
          let learner = learners.get(routeCtx.cwd);
          if (!learner) { learner = new RouterLearning(join(getAgentDir(), "pinkshift"), routeCtx.cwd); learners.set(routeCtx.cwd, learner); }
          const user = request.messages.findLast((message) => message.role === "user");
          const text = typeof user?.content === "string" ? user.content : (user?.content ?? []).filter((part) => part.type === "text").map((part) => part.text).join(" ");
          const classifierProviders = (enrolled ?? [provider]).filter((id) => !allowed || allowed.includes(id));
          const assessment = await learner.assess(text, async () => {
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), CAPS.latencyMs);
            try {
              const discovered = await Promise.all(classifierProviders.map((id) =>
                routeCtx.modelRegistry.getAvailableOfType("classifier", id, { signal: controller.signal }).catch(() => [])));
              if (controller.signal.aborted) return undefined;
              const classifier = discovered.flat().filter((item) =>
                classifierProviders.includes(item.provider) && Number.isFinite(item.cost.input) && Number.isFinite(item.cost.output) &&
                item.cost.input >= 0 && item.cost.output >= 0 &&
                (item.cost.input * 600 + item.cost.output * 100) / 1_000_000 <= CAPS.perCall)
                .sort((a, b) => (a.cost.input + a.cost.output) - (b.cost.input + b.cost.output))[0];
              if (!classifier) return undefined;
              const result = await routeCtx.modelRegistry.classify(classifier, { state: { task: text.slice(0, CAPS.textChars) }, questions: { difficulty: { type: "choice", instructions: "Classify task difficulty", criteria: { simple: "Routine task", complex: "Requires substantial reasoning" } } } }, { signal: controller.signal });
              counters.reportedDollars += result.usage?.cost?.totalFromProvider ?? result.usage?.cost?.total ?? 0;
              const answer = result.answers?.difficulty;
              return result.stopReason === "stop" && answer?.type === "choice" && (answer.choice === "simple" || answer.choice === "complex") ? answer.choice : undefined;
            } finally { clearTimeout(timeout); }
          }, CAPS.perCall);
          const evidence = await learner.evidence(candidates.map((item) => `${item.provider}/${item.id}`), assessment);
          // Preserve affinity within a turn, but allow new tasks to use learned evidence.
          const model = (request.reason === "direct" ? undefined : previous) ?? candidates.sort((a, b) =>
            (request.reason === "retry" ? Number(unhealthy.has(`${a.provider}/${a.id}`)) - Number(unhealthy.has(`${b.provider}/${b.id}`)) : 0) ||
            capabilityScore(b, assessment) - capabilityScore(a, assessment) + 10 * ((evidence.get(`${b.provider}/${b.id}`) ?? 0) - (evidence.get(`${a.provider}/${a.id}`) ?? 0)) || b.contextWindow - a.contextWindow || a.provider.localeCompare(b.provider) || a.id.localeCompare(b.id))[0];
          lastRoute = inRun ? { learner, model: `${model.provider}/${model.id}`, assessment } : undefined;
          return { model, thinkingLevel: model === previous && sticky?.thinkingLevel ? sticky.thinkingLevel : request.thinkingLevel };
        },
      });
    }
  });
  // Predispatch checks lack the incoming prompt, and error-triggered checks may
  // follow a failed route. Leave ordinary in-run threshold compaction to Pi.
  pi.on("session_before_compact", async (event, ctx) => {
    if (event.reason === "threshold" && (!inRun || lastTurnFailed) &&
        ctx.model?.id === AUTO && ctx.model.api === "pi-virtual") {
      return { cancel: true };
    }
  });
}
