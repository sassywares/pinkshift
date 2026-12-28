import type { ExtensionAPI, ExtensionContext, ExtensionVirtualModel } from "@earendil-works/pi-coding-agent";
import { configuredProviders } from "./enrollment.js";

type Registry = ExtensionContext["modelRegistry"];
type Model = NonNullable<ExtensionContext["model"]>;
export type Router = Pick<ExtensionVirtualModel, "route" | "thinkingLevels">;

function scopedId(provider: string) {
  // Reserve Auto and escape the escape prefix, independent of other active scopes.
  const reserved = provider === "auto" || provider.startsWith("provider-");
  return reserved ? `pinkshift-provider-${provider}` : `pinkshift-${provider}`;
}

export function createModelPicker(pi: ExtensionAPI) {
  let namespace = "pinkshift";
  // A queued launch must reject a removed selection, not silently treat it as manual.
  const known = new WeakSet<Model>();
  const registered = new Map<string, { model: Model | undefined; scope: string | undefined }>();
  const legacyIds = new Set<string>();
  function owns(registry: Registry, model: Model | undefined) {
    return model?.api === "pi-virtual" && known.has(model) && registry.find(model.provider, model.id) === model;
  }
  function remove(registry: Registry, id: string) {
    const model = registered.get(id)?.model;
    // Another extension can replace a virtual pair; don't unregister its model.
    if (!model || registry.find(namespace, id) === model) pi.unregisterVirtualModel(namespace, id);
    registered.delete(id);
  }
  function clear(registry: Registry) {
    for (const id of registered.keys()) remove(registry, id);
  }
  function refresh(registry: Registry, router: (scope: string | undefined, namespace: string, id: string) => Router) {
    // Capture availability before registration changes Pi's synchronous snapshot.
    const providers = configuredProviders(registry);
    for (const [id, { model }] of registered) {
      if (model && registry.find(namespace, id) !== model) registered.delete(id);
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
    // Remember old scope collisions even after the conflicting provider disconnects.
    for (const id of occupied) if (id.startsWith("pinkshift-")) legacyIds.add(id);
    const wanted = new Map<string, string | undefined>([["pinkshift-auto", undefined]]);
    for (const scope of providers) {
      const id = scopedId(scope);
      // A late catalog entry must not invalidate a live selection. Only keep the
      // compact ID for the same owned scope; fresh registrations escape old IDs.
      const current = registered.get(id);
      const keep = current?.scope === scope && owns(registry, current.model);
      wanted.set(legacyIds.has(id) && !keep ? `provider-${id}` : id, scope);
    }
    for (const id of registered.keys()) {
      if (!wanted.has(id)) remove(registry, id);
    }
    for (const [id, scope] of wanted) {
      if (registered.has(id)) continue;
      pi.registerVirtualModel({ provider: namespace, id, name: id, ...router(scope, namespace, id) });
      const model = registry.find?.(namespace, id);
      if (model?.api === "pi-virtual") known.add(model);
      registered.set(id, { model, scope });
    }
    return providers;
  }
  return { refresh, clear, owns, known };
}
