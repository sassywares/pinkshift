import { afterEach, beforeEach, expect, test } from "bun:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { prepareScratch, retain } from "../scripts/verify-package.mjs";

const bytes = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xff]);
const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
let dir: string, archive: string, output: string;

beforeEach(() => {
  prepareScratch();
  dir = mkdtempSync("/tmp/sassywares/scratch/pinkshift-output-");
  archive = join(dir, "packed.tgz");
  output = join(dir, "release.tgz");
  writeFileSync(archive, bytes);
});

afterEach(() => rmSync(dir, { recursive: true }));

test("a future stable package needs a matching independent release version through the Pi smoke", () => {
  const root = join(import.meta.dir, "..");
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  for (const path of [...manifest.files, "LICENSE", "README.md", "scripts/verify-package.mjs", "tests/fixtures/pinkshift-child.ts"]) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    copyFileSync(join(root, path), join(dir, path));
  }
  writeFileSync(join(dir, "package.json"), JSON.stringify({ ...manifest, version: "0.1.1" }));
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
  const verify = (...args: string[]) => Bun.spawnSync(["node", "scripts/verify-package.mjs", "--output", output, ...args], {
    cwd: dir, timeout: 90_000, env: { PATH: process.env.PATH, PI_OFFLINE: "1", HOME: dir, TMPDIR: dir },
  });
  expect(verify().stderr.toString()).toContain("--output requires --expected-version");
  expect(verify("--expected-version", "0.1.0").stderr.toString()).toContain("does not match package.json");
  expect(existsSync(output)).toBe(false);
  const result = verify("--expected-version", "0.1.1");
  expect(result.exitCode, result.stderr.toString()).toBe(0);
  expect(result.stdout.toString()).toContain("packed parent and delegated child both routed");
  expect(result.stdout.toString()).toContain(`sha512-${createHash("sha512").update(readFileSync(output)).digest("base64")}`);
}, 100_000);

test("--output retains the exact verified bytes in a private file", () => {
  retain(archive, integrity, output);
  expect(readFileSync(output)).toEqual(bytes);
  expect(statSync(output).mode & 0o777).toBe(0o600);
});

test("--output rejects changed bytes before creating the output", () => {
  const changed = "changed after packing";
  writeFileSync(archive, changed);
  assert.throws(() => retain(archive, integrity, output), {
    code: "ERR_ASSERTION",
    operator: "strictEqual",
    actual: `sha512-${createHash("sha512").update(changed).digest("base64")}`,
    expected: integrity,
  });
  expect(existsSync(output)).toBe(false);
});

test("--output refuses to overwrite an existing file", () => {
  writeFileSync(output, "keep");
  expect(() => retain(archive, integrity, output)).toThrow(/EEXIST/);
  expect(readFileSync(output, "utf8")).toBe("keep");
});

test("--output refuses a dangling symlink at the destination", () => {
  const target = join(dir, "target");
  symlinkSync(target, output);
  expect(() => retain(archive, integrity, output)).toThrow(/EEXIST/);
  expect(existsSync(target)).toBe(false);
});

test("--output rejects a symlinked parent even inside scratch", () => {
  const link = join(dir, "link");
  symlinkSync(dir, link);
  expect(() => retain(archive, integrity, join(link, "release.tgz"))).toThrow(/Unsafe scratch directory/);
  expect(existsSync(output)).toBe(false);
});

for (const mode of [0o720, 0o702]) {
  test(`--output rejects a writable ancestor (mode ${mode.toString(8)})`, () => {
    const parent = join(dir, "unsafe");
    const nested = join(parent, "nested");
    mkdirSync(nested, { recursive: true, mode: 0o700 });
    chmodSync(parent, mode);
    const target = join(nested, "release.tgz");
    expect(() => retain(archive, integrity, target)).toThrow(/Unsafe scratch directory/);
    expect(existsSync(target)).toBe(false);
  });
}
