import { mkdirSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { estimateTokens, getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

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
  let inRun = false;
  let lastTurnFailed = false;
  pi.on("before_agent_start", async () => { inRun = true; lastTurnFailed = false; });
  pi.on("turn_end", async (event) => { lastTurnFailed = event.message.stopReason === "error"; });
  pi.on("agent_settled", async () => { inRun = false; lastTurnFailed = false; });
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
        route(request, routeCtx) {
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
            throw new Error(`Pinkshift: no authenticated ${provider} model safely fits this request. Compact manually or select a suitable model or provider.`);
          }
          const sticky = request.reason === "retry" ? request.failed : request.previous;
          const previous = sticky && candidates.find((model) => model.id === sticky.model.id && model.provider === sticky.model.provider);
          // Preserve a suitable previous route, including across user turns, to avoid churn.
          const model = previous ?? candidates.sort((a, b) => b.contextWindow - a.contextWindow || a.provider.localeCompare(b.provider) || a.id.localeCompare(b.id))[0];
          return { model, thinkingLevel: previous && sticky?.thinkingLevel ? sticky.thinkingLevel : request.thinkingLevel };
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
