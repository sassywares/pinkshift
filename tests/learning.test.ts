import { test, expect } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { CAPS, counters, RouterLearning } from "../src/learning.js";

test("local fallback, reuse, bounded calls and aggregate storage", async () => {
  mkdirSync("/tmp/sassywares/scratch", { recursive: true });
  const dir = mkdtempSync("/tmp/sassywares/scratch/learning-");
  try {
    const router = new RouterLearning(dir, "/private/project");
    let calls = 0;
    const classify = async () => { calls++; return "complex" as const; };
    expect(await router.assess("Consider this task with several possible approaches", classify, 0.001)).toBe("complex");
    expect(await router.assess("Consider this task with several possible approaches", classify, 0.001)).toBe("complex");
    expect(await router.assess("also do another thing", classify, 0.001)).toBe("simple");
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
    expect((await reopened.evidence(["provider/model"], "coding:complex")).get("provider/model")).toBe(0);
    await reopened.observe("provider/model", "coding:complex", "validated-bad");
    expect((await router.evidence(["provider/model"], "coding:complex")).get("provider/model")).toBeCloseTo(-2 / 11);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("explicit admission counts only dispatched work and separates reported usage", async () => {
  const router = new RouterLearning("/unused", "/synthetic");
  const before = { ...counters };
  expect(await router.assess("Consider an unavailable classifier for this particular task", async () => undefined)).toBe("ambiguous");
  expect(counters.calls).toBe(before.calls);
  expect(await router.assess("Consider a classifier for this other particular task", async (admit, report) => {
    expect(admit(0.001)).toBe(true);
    expect(admit(0.001)).toBe(false);
    report(0.003); report(0.004);
    return "complex";
  })).toBe("complex");
  expect(counters.calls).toBe(before.calls + 1);
  expect(counters.estimatedDollars - before.estimatedDollars).toBeCloseTo(0.001);
  expect(counters.reportedDollars - before.reportedDollars).toBeCloseTo(0.003);
});

test("invalid admission and reported overruns fail closed", async () => {
  const router = new RouterLearning("/unused", "/synthetic");
  const before = { ...counters };
  expect(await router.assess("Consider the invalid admission case for this task", async (admit) => {
    expect(admit(NaN)).toBe(false); return "simple";
  })).toBe("ambiguous");
  expect(counters.calls).toBe(before.calls);
  await router.assess("Consider the expensive reported usage for this task", async (admit, report) => {
    expect(admit(0.001)).toBe(true); report(0.02); return "simple";
  });
  expect(await router.assess("Consider a subsequent task after the reported overrun", async (admit) => {
    expect(admit(0.001)).toBe(false); return "complex";
  })).toBe("ambiguous");
  expect(counters.calls).toBe(before.calls + 1);
});

test("late reported usage is retained after the waiting deadline", async () => {
  const router = new RouterLearning("/unused", "/synthetic");
  const before = counters.reportedDollars;
  let finish!: () => void;
  const pending = router.assess("Consider a classifier response arriving after the deadline", async (admit, report) => {
    expect(admit(0.001)).toBe(true);
    await new Promise<void>(resolve => { finish = resolve; });
    report(0.002); return "complex";
  });
  expect(await pending).toBe("ambiguous");
  finish();
  await Promise.resolve();
  expect(counters.reportedDollars - before).toBeCloseTo(0.002);
  let redispatched = false;
  expect(await router.assess("Consider a classifier response arriving after the deadline", async () => {
    redispatched = true; return "complex";
  })).toBe("ambiguous");
  expect(await router.assess("also consider a follow-up")).toBe("simple");
  expect(redispatched).toBe(false);
});

test("unknown usage retains the estimate and denied admission ignores reports and answers", async () => {
  const router = new RouterLearning("/unused", "/synthetic");
  const before = { ...counters };
  expect(await router.assess("Consider a task with unavailable usage information", async (admit, report) => {
    expect(admit(0.001)).toBe(true);
    report(NaN);
    return "simple";
  })).toBe("simple");
  expect(counters.estimatedDollars - before.estimatedDollars).toBeCloseTo(0.001);
  expect(counters.reportedDollars).toBe(before.reportedDollars);
  expect(await router.assess("Consider another task with denied classifier admission", async (admit, report) => {
    expect(admit(CAPS.perCall + 1)).toBe(false);
    report(0.001);
    return "complex";
  })).toBe("ambiguous");
  expect(counters.calls - before.calls).toBe(1);
  expect(counters.reportedDollars).toBe(before.reportedDollars);
});

test("observation reports persistence failures", async () => {
  const router = new RouterLearning("/dev/null/not-a-directory", "/synthetic");
  expect(await router.observe("provider/model", "simple", "validated-good")).toBe(false);
});

test("routed assessments are scoped and reassess changes behind follow-up prefixes", async () => {
  const router = new RouterLearning("/unused", "/synthetic");
  const assess = (text: string) => router.assess(text, undefined, undefined, "branch-A");
  expect(await assess("hello")).toBe("simple");
  expect(await assess("also investigate a race")).toBe("complex");
  expect(await assess("now summarize that")).toBe("simple");
  expect(await assess("then implement it")).toBe("complex");
  expect(router.recalled("then implement it", "branch-B")).toBeUndefined();
  expect(router.recalled("then implement it", "branch-A")).toBe("complex");
  for (let i = 0; i < CAPS.cache; i++) await assess(`hello ${i}`);
  expect(router.recalled("then implement it", "branch-A")).toBeUndefined();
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

test("shared-budget learners do not impose an independent three-call pool", async () => {
  const learner = new RouterLearning("/tmp/sassywares/scratch", "shared-workload", true);
  let calls = 0;
  for (let i = 0; i < 5; i++) {
    const result = await learner.assess(`Consider multiple alternative approaches for distinct task ${i}`, async (admit) => {
      expect(admit(0.001)).toBe(true);
      calls++;
      return "complex";
    });
    expect(result).toBe("complex");
  }
  expect(calls).toBe(5);
});
