import { randomUUID } from "node:crypto";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { ChildSelection, DelegationContext } from "./delegation.js";
import type { createRoutingHost } from "./index.js";

interface ChildRequest {
  model: NonNullable<ExtensionContext["model"]>;
  cwd: string;
  selection: ChildSelection;
  reply(result: { error: string } | { extension: string; provider: string; context: string; release(): void }): void;
}

/** Pi does not propagate listener exceptions to emitters. An owned request always gets a synchronous reply. */
export function serveChildren(pi: ExtensionAPI, host: ReturnType<typeof createRoutingHost>, extension: string,
  current: () => ExtensionContext | undefined, known: (model: ChildRequest["model"]) => boolean) {
  pi.events?.on?.("pinkshift:prepare-child", data => {
    const request = data as ChildRequest;
    if (!request?.model || typeof request.reply !== "function" || !known(request.model)) return;
    let release: (() => void) | undefined;
    try {
      const ctx = current();
      const { model, selection, cwd } = request;
      if (!ctx || ctx.model !== model || ctx.modelRegistry.find(model.provider, model.id) !== model) {
        throw new Error("Pinkshift: the selected routing model changed before launch");
      }
      if (!cwd || (selection.kind !== "auto" && selection.kind !== "pin")) throw new Error("Invalid Pinkshift child request");
      const prepared = host.prepareChild(selection, undefined, cwd, model);
      release = prepared.release;
      const pin = selection.kind === "pin" ? selection.pin : undefined;
      if (pin) {
        const target = ctx.modelRegistry.find(pin.provider, pin.model);
        if (!target || target.api === "pi-virtual") throw new Error(`Pinkshift: expected an exact physical pin, not ${pin.provider}/${pin.model}`);
      }
      const provider = `pinkshift-child-${randomUUID()}`;
      const context: DelegationContext = { ...prepared.context, launch: { provider, scope: prepared.scope, pin } };
      request.reply({ extension, provider, context: JSON.stringify(context), release });
    } catch (error) {
      release?.();
      request.reply({ error: String(error) });
    }
  });
}
