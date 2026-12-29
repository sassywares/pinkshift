// Run the reviewed blob via CONTRIBUTING.md, never a module from the PR checkout.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values: { base, merged, "bootstrap-integrity": bootstrap } } = parseArgs({
  options: { base: { type: "string" }, merged: { type: "string" }, "bootstrap-integrity": { type: "string" } },
});
assert.equal(process.argv[1], "-", "Use the reviewed pinkshift_release procedure in CONTRIBUTING.md");
assert.equal(base, "main", "Only a merge to main can release Pinkshift");
assert.match(merged, /^[0-9a-f]{40}$/, "Supply the observed merge commit SHA");
for (const key of ["GIT_DIR", "GIT_COMMON_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_NAMESPACE", "GIT_CONFIG_PARAMETERS"]) {
  assert.equal(process.env[key], undefined, `Unset ${key} before releasing`);
}
Object.assign(process.env, { GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0", GIT_NO_REPLACE_OBJECTS: "1" });
const rawGit = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });
const git = (cwd, ...args) => rawGit(cwd, ...args).trimEnd();
const root = process.cwd();
const main = "refs/heads/main";
const first = "refs/tags/v0.1.0";
const remote = (dir, ...flags) => git(dir, "remote", "get-url", ...flags, "--all", "origin");
const fetchURL = remote(root);
const pushURL = remote(root, "--push");
for (const url of [fetchURL, pushURL]) {
  assert.match(url, /^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)sassywares\/pinkshift(\.git)?$/);
}

function checkClean(dir) {
  assert.equal(git(dir, "symbolic-ref", "HEAD"), main);
  assert.equal(git(dir, "status", "--porcelain", "--untracked-files=normal"), "", `Dirty main: ${dir}`);
}

// Read-only even when main is held by a different linked checkout. The clone
// contains origin's history, so a local-only commit also fails the ancestry test.
function checkLocalMain(repo, tip) {
  const holders = git(root, "worktree", "list", "--porcelain", "-z").split("\0\0")
    .map(record => record.split("\0")).filter(fields => fields.includes(`branch ${main}`));
  assert.ok(holders.length <= 1, "Multiple main checkouts; resolve manually");
  if (holders.length) checkClean(holders[0][0].slice("worktree ".length));
  if (git(root, "branch", "--list", "main")) repo("merge-base", "--is-ancestor", git(root, "rev-parse", main), tip);
}

// A branch push may have succeeded before the tag push failed. Allow only
// the vendor's exact one-parent, one-file patch bump, not another merged PR.
function checkTip(dir, repo, tip) {
  if (tip === merged) return;
  assert.ok(!bootstrap && repo("show", "-s", "--format=%P", tip) === merged, "Stale observed merge");
  assert.equal(repo("diff", "--ignore-submodules=none", "--name-only", merged, tip), "package.json", "Not a release-only successor");
  const original = rawGit(dir, "cat-file", "blob", `${merged}:package.json`);
  const pkg = JSON.parse(original);
  const [major, minor, patch] = pkg.version.split(".");
  pkg.version = `${major}.${minor}.${BigInt(patch) + 1n}`;
  assert.equal(repo("show", "-s", "--format=%B", tip), `chore: release v${pkg.version}`);
  const indent = original.match(/^\{\n([ \t]+)"/)?.[1] ?? 2;
  const expected = JSON.stringify(pkg, null, indent) + (original.endsWith("\n") ? "\n" : "");
  assert.equal(rawGit(dir, "cat-file", "blob", `${tip}:package.json`), expected);
  assert.equal(repo("diff", "--summary", merged, tip), "");
}

function checkBootstrap(repo, version) {
  const refs = repo("ls-remote", "--refs", "origin", first).split("\n");
  if (!bootstrap && refs.some(line => line.split("\t")[1] === first)) return;
  assert.ok(bootstrap, "Waiting for manual npm bootstrap and v0.1.0; see CONTRIBUTING.md");
  assert.equal(version, "0.1.0");
  assert.match(bootstrap, /^sha512-[A-Za-z0-9+/]{86}==$/);
  const pkg = JSON.parse(execFileSync("curl", ["-q", "-fsS", "--max-time", "20",
    "https://registry.npmjs.org/@sassywares%2fpinkshift/0.1.0"], { encoding: "utf8" }));
  assert.equal(pkg.name, "@sassywares/pinkshift");
  assert.equal(pkg.version, "0.1.0");
  assert.equal(pkg.dist.integrity, bootstrap, "Bootstrap integrity differs from npm");
}

async function release(dir) {
  git(root, "clone", "--no-local", "--single-branch", "--branch", "main", "--", fetchURL, dir);
  const repo = (...args) => git(dir, ...args);
  repo("remote", "set-url", "--push", "origin", pushURL);
  assert.equal(remote(dir), fetchURL);
  assert.equal(remote(dir, "--push"), pushURL);
  checkClean(dir);
  const tip = repo("rev-parse", "HEAD");
  checkLocalMain(repo, tip);
  checkTip(dir, repo, tip);
  for (const file of ["package.json", "bin/release", "bin/release-ignore", "scripts/verify-package.mjs"]) {
    assert.ok(lstatSync(join(dir, file)).isFile());
    assert.equal(repo("hash-object", "--no-filters", file), repo("rev-parse", `${tip}:${file}`));
  }
  const { stableVersion } = await import(pathToFileURL(join(dir, "scripts/verify-package.mjs")));
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  assert.equal(pkg.name, "@sassywares/pinkshift");
  assert.match(pkg.version, stableVersion);
  checkBootstrap(repo, pkg.version);

  // Preserve only the failed annotated tag, never a checkout or branch. A local
  // tag makes the vendor skip version ordering, so require unchanged remote tags.
  const pending = join(scratch, `pinkshift-${merged}.tag`);
  const tags = repo("ls-remote", "--refs", "--tags", "origin");
  const remoteTags = tags.split("\n").map(line => line.split("\t")[1]);
  const retry = existsSync(pending);
  if (retry) {
    const previous = JSON.parse(readFileSync(pending, "utf8"));
    const ref = `refs/tags/v${pkg.version}`;
    assert.equal(previous.tip, tip);
    if (!tags.split("\n").includes(`${previous.id}\t${ref}`)) {
      assert.equal(previous.tags, tags, "Remote tags changed during recovery");
      assert.ok(previous.tag.startsWith(`object ${tip}\ntype commit\ntag v${pkg.version}\n`));
      const id = execFileSync("git", ["hash-object", "-w", "-t", "tag", "--stdin"],
        { cwd: dir, input: previous.tag, encoding: "utf8" }).trim();
      assert.equal(id, previous.id);
      repo("update-ref", ref, id, "");
    }
  }
  assert.equal(repo("ls-remote", "--refs", "origin", main), `${tip}\t${main}`, "Public main moved; stop");
  const i = Number(process.env.GIT_CONFIG_COUNT ?? 0);
  try {
    execFileSync("./bin/release", { cwd: dir, stdio: "inherit", env: {
      ...process.env, GIT_CONFIG_COUNT: String(i + 1), [`GIT_CONFIG_KEY_${i}`]: "push.followTags", [`GIT_CONFIG_VALUE_${i}`]: "false",
    } });
  } catch (error) {
    const head = repo("rev-parse", "HEAD");
    const version = JSON.parse(repo("show", "HEAD:package.json")).version;
    const ref = `refs/tags/v${version}`;
    if (!retry && !remoteTags.includes(ref) && repo("tag", "--points-at", head, `v${version}`)) {
      const id = repo("rev-parse", ref);
      const tag = rawGit(dir, "cat-file", "tag", id);
      writeFileSync(pending, JSON.stringify({ tip: head, tags, id, tag }), { flag: "wx", mode: 0o600 });
      console.error(`Retained failed tag: ${pending}`);
    }
    throw error;
  }
  checkClean(dir);
  if (retry) rmSync(pending);
  console.log(`main: ${repo("rev-parse", "HEAD")}`);
}

const tmp = realpathSync("/tmp");
const scratch = join(tmp, "sassywares/scratch");
function owned(path) {
  const stat = lstatSync(path, { bigint: true });
  assert.ok(stat.isDirectory() && stat.uid === BigInt(process.getuid()) && !(stat.mode & 0o022n), `Unsafe directory: ${path}`);
  return stat;
}
owned(join(tmp, "sassywares"));
owned(scratch);
const lock = join(scratch, "pinkshift-release.lock");
mkdirSync(lock, { mode: 0o700 });
const locked = owned(lock);
try {
  const dir = mkdtempSync(join(lock, "main-"));
  const created = owned(dir);
  try {
    await release(dir);
  } finally {
    const current = owned(dir);
    assert.ok(current.dev === created.dev && current.ino === created.ino, `Checkout replaced: ${dir}`);
    rmSync(dir, { recursive: true });
  }
} finally {
  const current = owned(lock);
  assert.ok(current.dev === locked.dev && current.ino === locked.ino, `Lock replaced: ${lock}`);
  rmdirSync(lock);
}
