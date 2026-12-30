import type { ExtensionAPI, ExtensionContext, ExtensionVirtualModel } from "@earendil-works/pi-coding-agent";
import { configuredProviders } from "./enrollment.js";
import { generalId, legacyGeneralId, legacyNamespace, namespace, scopedId, type scopeCache } from "./scope-cache.js";

type Registry = ExtensionContext["modelRegistry"];
type Model = NonNullable<ExtensionContext["model"]>;
export type Router = Pick<ExtensionVirtualModel, "route" | "thinkingLevels">;
type MakeRouter = (scope: string | undefined, namespace: string, id: string) => Router;

export function createModelPicker(pi: ExtensionAPI, router: MakeRouter, cache?: ReturnType<typeof scopeCache>) {
  let group = namespace;
  // A queued launch must reject a removed selection, not silently treat it as manual.
  const known = new WeakSet<Model>();
  const registered = new Map<Model, string | undefined>();
  const legacyIds = new Set<string>();
  const pending: ReturnType<typeof register>[] = [];

  function register(provider: string, id: string, scope?: string) {
    // Stock Pi wraps route and returns no handle, but preserves the exact input
    // array on the registry model. If a host copies it, never claim that row.
    const input: ("text" | "image")[] = ["text", "image"];
    pi.registerVirtualModel({ provider, id, name: id, input, ...router(scope, provider, id) });
    return (registry: Registry) => {
      const model = registry.find?.(provider, id);
      if (model?.api !== "pi-virtual" || model.provider !== provider || model.id !== id ||
          model.name !== id || model.reasoning === false || model.input !== input) return;
      known.add(model);
      registered.set(model, scope);
      return model;
    };
  }

  // Pi resolves defaults and branch model_change entries before session_start.
  if (cache) {
    for (const provider of [namespace, legacyNamespace]) {
      pending.push(register(provider, provider === namespace ? generalId : legacyGeneralId));
      for (const scope of cache.providers) pending.push(register(provider, scopedId(scope), scope));
    }
    const alias = cache.collisionDefault;
    if (alias) pending.push(register(alias.provider, alias.id, alias.scope));
  }

  function owns(registry: Registry, model: Model | undefined) {
    return model?.api === "pi-virtual" && known.has(model) && registry.find(model.provider, model.id) === model;
  }
  function remove(registry: Registry, model: Model) {
    if (owns(registry, model)) pi.unregisterVirtualModel(model.provider, model.id);
    registered.delete(model);
  }
  function clear(registry: Registry, selected?: Model) {
    for (const model of registered.keys()) {
      // On reload Pi immediately rebinds an unregistered pair to any hidden physical model.
      if (model === selected && registry.getRegisteredProviderIds?.().includes(model.provider)) continue;
      remove(registry, model);
    }
  }
  function refresh(registry: Registry, selected?: Model) {
    const providers = configuredProviders(registry);
    const startup = pending.length > 0;
    for (const claim of pending.splice(0)) claim(registry);
    for (const model of registered.keys()) if (!owns(registry, model)) registered.delete(model);
    const active = selected && registered.has(selected) ? selected : undefined;
    const activeScope = active && registered.get(active);
    cache?.update(providers, activeScope);

    // Physical providers may be entirely hidden behind virtual rows.
    const occupied = new Set(registry.getRegisteredProviderIds?.());
    for (const model of registry.getAll()) if (!owns(registry, model)) occupied.add(model.provider);
    if (!registered.size || occupied.has(group)) {
      const ownedGroups = new Set(Array.from(registered.keys(), model => model.provider));
      group = namespace;
      for (let suffix = 1; occupied.has(group) || (!ownedGroups.has(group) && registry.getProvider?.(group)); suffix++) {
        group = `${namespace}-general${suffix === 1 ? "" : `-${suffix}`}`;
      }
    }
    // Remember old scope collisions even after the conflicting provider disconnects.
    for (const id of occupied) if (id.startsWith("pinkshift-")) legacyIds.add(id);
    const live = new Map<string, Model>();
    for (const model of registered.keys()) if (model.provider === group) live.set(model.id, model);
    const wanted = new Map<string, string | undefined>([[generalId, undefined]]);
    for (const scope of providers) {
      const id = scopedId(scope);
      const current = live.get(id);
      const keep = current && registered.get(current) === scope && (!startup || current === active);
      wanted.set(legacyIds.has(id) && !keep ? `provider-${id}` : id, scope);
    }
    let replacement: Model | undefined;
    for (const [id, scope] of wanted) {
      const model = live.get(id) ?? register(group, id, scope)(registry);
      if (active && scope === activeScope && model !== active) replacement = model;
    }
    // Keep the selected router until Pi actually switches away (model_select).
    // Unregistering even briefly could expose a same-pair physical model.
    for (const model of registered.keys()) {
      if (model !== active && (model.provider !== group || !wanted.has(model.id))) remove(registry, model);
    }
    return { providers, replacement };
  }
  return { refresh, clear, owns, known };
}
