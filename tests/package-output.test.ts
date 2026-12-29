import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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

test("--output retains the exact verified bytes in a private file", () => {
  retain(archive, integrity, output);
  expect(readFileSync(output)).toEqual(bytes);
  expect(statSync(output).mode & 0o777).toBe(0o600);
});

test("--output rejects changed bytes before creating the output", () => {
  writeFileSync(archive, "changed after packing");
  expect(() => retain(archive, integrity, output)).toThrow(/sha512-/);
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
