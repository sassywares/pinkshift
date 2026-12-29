import { expect, test } from "bun:test";
import { assessTask, capability } from "../src/capabilities.js";
import { baseline } from "../src/catalog.js";

test("workload domain and difficulty drive independent evidence and validation keys", () => {
  const entry = (id: string) => baseline.models.find(row => row.id === id);
  const luna = entry("gpt-6-luna");
  const task = assessTask("debug the bug", "complex", false);
  expect(task).toEqual({ domain: "coding", required: "demanding", key: "coding:complex" });
  expect(capability(task, luna, 0).quality).toBe("shortfall");
  expect(capability(task, entry("gpt-6.2-sol"), 0).quality).toBe("partial");
  expect(capability(task, entry("gpt-6.1-terra"), 0).quality).toBe("unknown");
  const image = assessTask("debug the bug", "complex", true);
  expect(capability(image, entry("gpt-6.1-terra"), 0).quality).toBe("meets");
  expect(capability(image, entry("gpt-6.3-astra"), 0).benchmarks).toHaveLength(0);
  expect(capability(assessTask("hello", "simple", false), luna, 0).quality).toBe("meets");
  expect(assessTask("consider options", "ambiguous", false).required).toBe("everyday");
});

test("sustained validation can qualify an uncovered model or contradict the recommendation", () => {
  const task = assessTask("debug the bug", "complex", false);
  expect(capability(task, undefined, 2 / 11).quality).toBe("unknown");
  expect(capability(task, undefined, 1).quality).toBe("meets");
  expect(capability(task, baseline.models[0], -1).quality).toBe("shortfall");
});
