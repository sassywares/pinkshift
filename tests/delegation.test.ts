import { expect, test } from "bun:test";
import { DELEGATION_ENV, prepareDelegation, readDelegationContext, type ChildSelection } from "../src/delegation.js";

const auto: ChildSelection = { kind: "auto" };
const env = { PATH: "/bin" };
const request = { parent: "auto" as const, env, providers: ["a", "b"], budgetHandle: "opaque", selection: auto };

test("twenty fake children share context and route model and thinking independently", async () => {
  const dispatched: Array<{ model: string; thinking: string; handle: string }> = [];
  const host = async (i: number) => {
    const child = prepareDelegation(request)!;
    const context = readDelegationContext(child.env)!;
    expect(child.selection).toEqual({ kind: "auto" });
    dispatched.push({ model: `${context.providers[i % 2]}/model-${i}`, thinking: i % 2 ? "high" : "low", handle: context.budgetHandle });
  };
  await Promise.all(Array.from({ length: 20 }, (_, i) => host(i)));
  expect(dispatched).toHaveLength(20);
  expect(new Set(dispatched.map((d) => d.handle))).toEqual(new Set(["opaque"]));
  expect(new Set(dispatched.map((d) => d.model)).size).toBe(20);
  expect(new Set(dispatched.map((d) => d.thinking)).size).toBe(2);
  expect(env).toEqual({ PATH: "/bin" });
});

test("nested scope narrows and excluded pins or profiles never dispatch", () => {
  const parent = prepareDelegation(request)!;
  let dispatches = 0;
  const dispatch = (selection: ChildSelection) => {
    const child = prepareDelegation({ ...request, env: parent.env, providers: ["b", "c"], selection });
    dispatches++;
    return child!;
  };
  expect(dispatch(auto).context.providers).toEqual(["b"]);
  expect(() => dispatch({ kind: "pin", pin: { provider: "c", model: "x" } })).toThrow("conflicts with provider scope");
  expect(() => dispatch({ kind: "pin", profile: "restricted", pin: { provider: "a", model: "x" } })).toThrow("profile restricted");
  expect(dispatches).toBe(1);
  const pin: ChildSelection = { kind: "pin", profile: "allowed", pin: { provider: "b", model: "x", thinkingLevel: "high" } };
  expect(dispatch(pin).selection).toEqual(pin);
});

test("invalid inherited contexts and budget replacement fail closed; physical parent is untouched", () => {
  for (const raw of ["{", '{}', '{"providers":"a","budgetHandle":"x"}']) {
    expect(() => prepareDelegation({ ...request, env: { [DELEGATION_ENV]: raw } })).toThrow("Invalid delegated routing context");
  }
  const child = prepareDelegation(request)!;
  expect(() => prepareDelegation({ ...request, env: child.env, budgetHandle: "other" })).toThrow("budget handle conflicts");
  expect(prepareDelegation({ ...request, parent: "physical", env: child.env })).toBeUndefined();
  expect(readDelegationContext({})).toBeUndefined();
  const pin = { provider: "a", model: "x", thinkingLevel: "unknown" };
  const launch = { provider: "pinkshift-child-aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", pin };
  expect(() => readDelegationContext({ [DELEGATION_ENV]: JSON.stringify({ ...child.context, launch }) })).toThrow("Invalid delegated");
  expect(() => prepareDelegation({ ...request, selection: { kind: "pin", pin } as ChildSelection })).toThrow("thinking level");
});
