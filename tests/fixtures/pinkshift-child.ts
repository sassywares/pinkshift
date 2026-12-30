import { appendFileSync } from "node:fs";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Offline Pi CLI fixture. Only this provider is configured; every request ends here.
export default function fixture(pi: ExtensionAPI) {
  const inherited = process.env.PINKSHIFT_DELEGATION_CONTEXT;
  const context = inherited && JSON.parse(inherited);
  const parent = !inherited && process.env.FIXTURE_PARENT;
  const record = (data: unknown) => appendFileSync("fixture.jsonl", JSON.stringify(data) + "\n");
  let requested = false;
  const provider = process.env.FIXTURE_COLLISION || "fixture";
  pi.registerProvider(provider, {
    api: "openai-completions", baseUrl: "https://invalid.invalid", apiKey: "fixture-only",
    models: ["small", "large", "auto"].map(id => ({ id, name: id, reasoning: id !== "auto", input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      // Uncatalogued peers break ties by window, never by labels such as small/large.
      contextWindow: id === (parent ? "large" : "small") ? 110000 : 100000, maxTokens: 4096 })),
    streamSimple(model, _messages, options) {
      record({ model: model.id, thinking: options?.reasoning, providers: context?.providers,
        budget: context?.budgetHandle, selected: context?.launch?.provider });
      const stream = createAssistantMessageEventStream();
      const message = {
        role: "assistant" as const, api: model.api, provider, model: model.id, timestamp: Date.now(),
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      };
      if (parent && !requested) {
        requested = true;
        stream.push({ type: "done", reason: "toolUse", message: { ...message, stopReason: "toolUse", content: [
          { type: "toolCall", id: "fixture-call", name: "subagent", arguments: { tasks: [
            { agent: "free", task: "hello" }, { agent: "profiled", profile: "fixed", task: "hello" },
            { agent: "pinned", task: "hello" }, { agent: "excluded", task: "hello" },
          ] } },
        ] } });
      } else {
        stream.push({ type: "done", reason: "stop", message: { ...message, stopReason: "stop", content: [{ type: "text", text: "fixture response" }] } });
      }
      stream.end();
      return stream;
    },
  });
  if (context && process.env.FIXTURE_LATE_SWITCH) {
    pi.on("before_agent_start", async (_event, ctx) => {
      const physical = ctx.modelRegistry.find("fixture", "large");
      if (physical && await pi.setModel(physical)) console.error("fixture switched to fixture/large after input");
    });
  }
  if (parent) {
    pi.on("session_start", async (_event, ctx) => {
      const auto = ctx.modelRegistry.find("sassywares", "pinkshift-fixture");
      if (!auto || !await pi.setModel(auto)) throw new Error("fixture could not select Auto");
      pi.setThinkingLevel("high");
    });
    pi.on("tool_result", event => {
      const details = event.details as { results?: { agent: string; model?: string; stderr: string }[] };
      record({ results: details.results?.map(r => [r.agent, r.model, r.stderr]) });
    });
  }
}
