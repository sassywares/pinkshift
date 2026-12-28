import { test, expect } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { CAPS, counters, RouterLearning, capabilityScore } from "../src/learning.js";

test("local fallback, reuse, bounded calls and aggregate storage", async () => {
  mkdirSync("/tmp/sassywares/scratch", { recursive: true });
  const dir = mkdtempSync("/tmp/sassywares/scratch/learning-");
  try {
    const router = new RouterLearning(dir, "/private/project");
    let calls = 0;
    const classify = async () => { calls++; return "complex" as const; };
    expect(await router.assess("Consider this task with several possible approaches", classify, 0.001)).toBe("complex");
    expect(await router.assess("Consider this task with several possible approaches", classify, 0.001)).toBe("complex");
    expect(await router.assess("also do another thing", classify, 0.001)).toBe("complex");
    for (let i = 0; i < CAPS.calls + 2; i++) await router.assess(`Consider another task with various approaches number ${i}`, classify, 0.001);
    expect(calls).toBe(CAPS.calls);
    expect(counters.exhausted).toBeGreaterThan(0);
    await router.observe("provider/model", "complex", "success");
    await router.observe("provider/model", "complex", "validated-good");
    const db = readFileSync(join(dir, "learning.db"));
    expect(db.includes(Buffer.from("private/project"))).toBe(false);
    expect(db.includes(Buffer.from("provider/model"))).toBe(false);
    const reopened = new RouterLearning(dir, "/private/project");
    expect((await reopened.evidence(["provider/model"], "complex")).get("provider/model")).toBeCloseTo(2 / 11);
    expect(capabilityScore({ id: "pro", reasoning: true, cost: { input: 1, output: 1 } }, "complex")).toBeGreaterThan(capabilityScore({ id: "mini", reasoning: false, cost: { input: 1, output: 1 } }, "complex"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("observation reports persistence failures", async () => {
  const router = new RouterLearning("/dev/null/not-a-directory", "/synthetic");
  expect(await router.observe("provider/model", "simple", "validated-good")).toBe(false);
});

test("cached assessments become the latest assessment for follow-ups", async () => {
  const router = new RouterLearning("/unused", "/synthetic");
  expect(await router.assess("hello")).toBe("simple");
  expect(await router.assess("implement a feature")).toBe("complex");
  expect(await router.assess("hello")).toBe("simple");
  expect(await router.assess("also another thing")).toBe("simple");
});

test("classifier failures fall back locally and a new task can classify", async () => {
  mkdirSync("/tmp/sassywares/scratch", { recursive: true });
  const dir = mkdtempSync("/tmp/sassywares/scratch/learning-failure-");
  try {
    const router = new RouterLearning(dir, "/synthetic");
    let calls = 0;
    const failed = async () => { calls++; throw new Error("synthetic failure"); };
    const failures = counters.failures;
    expect(await router.assess("Consider this task with several possible approaches", failed, 0.001)).toBe("ambiguous");
    expect(await router.assess("also follow up", failed, 0.001)).toBe("ambiguous");
    expect(calls).toBe(1);
    expect(counters.failures).toBe(failures + 1);
    expect(await router.assess("Consider a different task with several possible approaches", async () => "simple", 0.001)).toBe("simple");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
