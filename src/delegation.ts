/** Optional host boundary. The host resolves profiles to their effective pin before calling. */
export const DELEGATION_ENV = "PINKSHIFT_DELEGATION_CONTEXT";

export interface DelegationContext {
  providers: string[];
  budgetHandle: string;
}

export interface ModelPin {
  provider: string;
  model: string;
  thinkingLevel?: string;
}

export type ChildSelection =
  | { kind: "auto" }
  | { kind: "pin"; pin: ModelPin; profile?: string };

export interface DelegationRequest {
  /** A physical parent is deliberately outside the adapter's enforcement. */
  parent: "auto" | "physical";
  env: Record<string, string | undefined>;
  providers: readonly string[];
  budgetHandle: string;
  selection: ChildSelection;
}

function validContext(value: unknown): value is DelegationContext {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const context = value as Record<string, unknown>;
  return Array.isArray(context.providers) && context.providers.every((p) => typeof p === "string" && p.length > 0)
    && typeof context.budgetHandle === "string" && context.budgetHandle.length > 0;
}

/** Read at child startup; malformed inherited state must never become unrestricted. */
export function readDelegationContext(env: Record<string, string | undefined>): DelegationContext | undefined {
  const raw = env[DELEGATION_ENV];
  if (raw === undefined) return undefined;
  let value: unknown;
  try { value = JSON.parse(raw); } catch { throw new Error("Invalid delegated routing context"); }
  if (!validContext(value)) throw new Error("Invalid delegated routing context");
  return { providers: [...new Set(value.providers)], budgetHandle: value.budgetHandle };
}

/**
 * Prepare child-only environment and selection before dispatch. An Auto child receives no
 * physical model or thinking level; the host must allow its router to choose both.
 * For a physical parent, returns undefined so the host keeps its normal inheritance.
 */
export function prepareDelegation(request: DelegationRequest): { env: Record<string, string | undefined>; selection: ChildSelection; context: DelegationContext } | undefined {
  if (request.parent === "physical") return undefined;
  const inherited = readDelegationContext(request.env);
  if (!validContext({ providers: request.providers, budgetHandle: request.budgetHandle })) throw new Error("Invalid delegated routing context");
  if (inherited && inherited.budgetHandle !== request.budgetHandle) throw new Error("Delegated budget handle conflicts with inherited context");
  const providers = [...new Set(request.providers)].filter((provider) => !inherited || inherited.providers.includes(provider));
  const context = { providers, budgetHandle: inherited?.budgetHandle ?? request.budgetHandle };
  if (request.selection.kind === "pin") {
    const { provider, model } = request.selection.pin;
    if (!provider || !model || !providers.includes(provider)) {
      throw new Error(`Delegated ${request.selection.profile ? `profile ${request.selection.profile}` : "pin"} conflicts with provider scope`);
    }
  }
  return { env: { ...request.env, [DELEGATION_ENV]: JSON.stringify(context) }, selection: request.selection, context };
}
