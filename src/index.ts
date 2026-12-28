import { readFileSync } from "node:fs";
import { join } from "node:path";
import { estimateTokens, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

const AUTO = "pinkshift-auto";

function restrictions(cwd: string): string[] | undefined {
  let content: string;
  try {
    content = readFileSync(join(cwd, ".pi", "pinkshift.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error(`Pinkshift cannot read project restrictions: ${String(error)}`);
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
    throw new Error(`Pinkshift: invalid .pi/pinkshift.json: ${String(error)}`);
  }
}

export default function pinkshift(pi: ExtensionAPI) {
  let inRun = false;
  let lastTurnFailed = false;
  pi.on("before_agent_start", async () => { inRun = true; lastTurnFailed = false; });
  pi.on("turn_end", async (event) => { lastTurnFailed = event.message.stopReason === "error"; });
  pi.on("agent_settled", async () => { inRun = false; lastTurnFailed = false; });
  pi.on("session_start", async (_event, ctx) => {
    const catalog = ctx.modelRegistry.getAll();
    const providers = new Set(catalog.filter((model) => model.api !== "pi-virtual").map((model) => model.provider));
    for (const provider of providers) {
      if (catalog.some((model) => model.provider === provider && model.id === AUTO)) continue;
      pi.registerVirtualModel({
        provider,
        id: AUTO,
        name: "Pinkshift Auto",
        thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh"],
        route(request, routeCtx) {
          const allowed = restrictions(routeCtx.cwd);
          if (allowed && !allowed.includes(provider)) {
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
            model.provider === provider && model.api !== "pi-virtual" &&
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
          const model = previous ?? candidates.sort((a, b) => b.contextWindow - a.contextWindow || a.id.localeCompare(b.id))[0];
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
