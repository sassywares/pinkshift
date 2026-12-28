import { expect, test } from "bun:test";
import { baseline, isUpgrade, MAX_CATALOG_BYTES, parseCatalog } from "../src/catalog.js";

const encode = (data: unknown) => Buffer.from(JSON.stringify(data));

test("catalog requires a bounded complete schema and exact sourced profiles", () => {
  expect(parseCatalog(encode(baseline))).toEqual(baseline);
  expect(() => parseCatalog(Buffer.alloc(MAX_CATALOG_BYTES + 1))).toThrow();
  expect(() => parseCatalog(Buffer.from([0xff]))).toThrow();
  const row = baseline.models[0];
  const metric = row.benchmarks[0];
  for (const change of [
    { schema: 2 }, { version: 0 }, { version: 1.5 }, { version: 2 ** 54 },
    { sources: { ...baseline.sources, codex: "https://other.invalid" } },
    { models: [] }, { models: [row, row] }, { models: [null] }, { exec: "ignored?" },
    ...[{ provider: "other" }, { id: "A/B" }, { fast: 1 }, { coding: "super" }, { score: 4 },
      { source: "external" }, { benchmarks: [] }, { benchmarks: [metric, metric] },
      { benchmarks: [{ ...metric, percent: 45 }, row.benchmarks[1]] }, { benchmarks: [{ ...metric, percent: 101 }] },
      { benchmarks: [{ ...metric, name: "unverified" }] }].map(patch => ({ models: [{ ...row, ...patch }] })),
  ]) expect(() => parseCatalog(encode({ ...baseline, ...change }))).toThrow();
});

test("only monotonically newer complete snapshots can replace the last good version", () => {
  const next = { ...baseline, version: baseline.version + 1 };
  expect(isUpgrade(next, baseline)).toBe(true);
  expect(isUpgrade(next, next)).toBe(false);
  expect(isUpgrade(baseline, next)).toBe(false);
  expect(isUpgrade({ ...next, models: next.models.slice(1) }, baseline)).toBe(false);
});
