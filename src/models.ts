import type { ExtensionAPI, ExtensionContext, ExtensionVirtualModel } from "@earendil-works/pi-coding-agent";
import { configuredProviders } from "./enrollment.js";

type Registry = ExtensionContext["modelRegistry"];
type Model = NonNullable<ExtensionContext["model"]>;
export type Router = Pick<ExtensionVirtualModel, "route" | "thinkingLevels">;

function providerName(registry: Registry, provider: string) {
  if (provider === "anthropic") return "Claude";
  if (provider === "openai-codex") return "OpenAI Codex";
  if (provider === "deepseek") return "DeepSeek";
  const name = registry.getProviderDisplayName?.(provider)?.trim();
  return name && name !== provider ? name : provider.replace(/[-_]+/g, " ").replace(/\b\w/g, c => c.toUpperCase());
}

// Never reuse the old pinkshift-auto ID: its scope depended on the namespace.
// Escape the prefix itself so IDs stay unique even as providers come and go.
function scopedId(provider: string) {
  const reserved = provider === "general" || provider === "pinkshift-auto" || provider.startsWith("provider-");
  return reserved ? `provider-${provider}` : provider;
}

function entries(registry: Registry, providers: string[]) {
  const labels = providers.map(provider => providerName(registry, provider));
  return [
    { id: "general", name: "Pinkshift", scope: undefined },
    ...providers.map((scope, i) => {
      const label = labels[i];
      const duplicate = labels.indexOf(label) !== labels.lastIndexOf(label);
      return { id: scopedId(scope), name: `Pinkshift ${label}${duplicate ? ` (${scope})` : ""}`, scope };
    }),
  ];
}

export function createModelPicker(pi: ExtensionAPI) {
  let namespace = "pinkshift";
  // A queued launch must reject a removed selection, not silently treat it as manual.
  const known = new WeakSet<Model>();
  const registered = new Map<string, { name: string; model?: Model }>();
  function owns(registry: Registry, model: Model | undefined) {
    return model?.api === "pi-virtual" && known.has(model) && registry.find(model.provider, model.id) === model;
  }
  function remove(registry: Registry, id: string) {
    const entry = registered.get(id)!;
    // Another extension can replace a virtual pair; don't unregister its model.
    if (!entry.model || registry.find(namespace, id) === entry.model) pi.unregisterVirtualModel(namespace, id);
    registered.delete(id);
  }
  function clear(registry: Registry) {
    for (const id of registered.keys()) remove(registry, id);
  }
  function refresh(registry: Registry, router: (scope: string | undefined, namespace: string, id: string) => Router) {
    // Capture availability before registration changes Pi's synchronous snapshot.
    const providers = configuredProviders(registry);
    const wanted = entries(registry, providers);
    for (const [id, entry] of registered) {
      if (entry.model && registry.find(namespace, id) !== entry.model) registered.delete(id);
    }
    // Pi hides later physical models with the same pair. Check provider registrations
    // too, even when every model of a newly added provider would be hidden.
    const occupied = new Set(registry.getRegisteredProviderIds?.());
    for (const model of registry.getAll()) if (!owns(registry, model)) occupied.add(model.provider);
    if (!registered.size || occupied.has(namespace)) {
      clear(registry);
      namespace = "pinkshift";
      for (let suffix = 1; occupied.has(namespace) || registry.getProvider?.(namespace); suffix++) {
        namespace = `pinkshift-general${suffix === 1 ? "" : `-${suffix}`}`;
      }
    }
    for (const id of registered.keys()) {
      if (!wanted.some(entry => entry.id === id)) remove(registry, id);
    }
    for (const { id, name, scope } of wanted) {
      if (registered.get(id)?.name === name) continue;
      pi.registerVirtualModel({ provider: namespace, id, name, ...router(scope, namespace, id) });
      const model = registry.find?.(namespace, id);
      if (model?.api === "pi-virtual") known.add(model);
      registered.set(id, { name, model });
    }
    return providers;
  }
  return { refresh, clear, owns, known };
}
