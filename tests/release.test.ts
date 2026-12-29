import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { prepareScratch } from "../scripts/verify-package.mjs";

const root = join(import.meta.dir, "..");
const skill = ".agents/skills/pinkshift-release";
const dispatcher = `${skill}/scripts/after-merge.mjs`;
const trust = readFileSync(join(root, "CONTRIBUTING.md"), "utf8").match(/```bash\n(pinkshift_release\(\) \([\s\S]+?)```/)![1];
const url = "https://github.com/sassywares/pinkshift.git";
const workflow = Bun.YAML.parse(readFileSync(join(root, ".github/workflows/publish.yml"), "utf8")) as any;
const { verify, publish } = workflow.jobs;
const step = (job: any, id: string) => job.steps.find((s: any) => s.id === id);
const integrity = `sha512-${createHash("sha512").update("fixture").digest("base64")}`;
const name = "@sassywares/pinkshift";
const different = `sha512-${createHash("sha512").update("other").digest("base64")}`;
const pkg = (version: string, digest = integrity) => ({ name, version, dist: { integrity: digest } });
let scratch: string, origin: string, pr: string, upstream: string, env: Record<string, string>;

beforeEach(() => {
  prepareScratch();
  scratch = realpathSync(mkdtempSync("/tmp/sassywares/scratch/pinkshift-release-test-"));
  origin = join(scratch, "origin.git");
  pr = join(scratch, "pr");
  upstream = join(scratch, "upstream");
  // No inherited Git context, credential helpers, hooks or non-file transports.
  env = {
    HOME: scratch, TMPDIR: scratch, PI_OFFLINE: "1", PATH: `${scratch}:${process.env.PATH}`,
    GIT_ALLOW_PROTOCOL: "file", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CEILING_DIRECTORIES: dirname(scratch), GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_COUNT: "3", GIT_CONFIG_KEY_0: "core.hooksPath", GIT_CONFIG_VALUE_0: "/dev/null",
    GIT_CONFIG_KEY_1: "push.followTags", GIT_CONFIG_VALUE_1: "true",
    GIT_CONFIG_KEY_2: `url.${origin}.insteadOf`, GIT_CONFIG_VALUE_2: url,
    REAL_GIT: Bun.which("git")!,
    GIT_AUTHOR_NAME: "Fixture", GIT_COMMITTER_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.invalid", GIT_COMMITTER_EMAIL: "fixture@example.invalid",
    GITHUB_OUTPUT: join(scratch, "outputs"), BOOTSTRAP: JSON.stringify(pkg("0.1.0")),
  };
  // Simulate public URL reporting only. Git rewrites the fixed URL to our
  // disposable bare origin for every transport; non-file protocols are disabled.
  writeFileSync(join(scratch, "git"), `#!/bin/bash
set -eu
if [[ $1 == remote && $2 == get-url ]]; then export GIT_CONFIG_COUNT=2; fi
if [[ $1 == clone && $2 == --no-local && -n \${EXTRA_TAG:-} ]]; then
  "$REAL_GIT" "$@"
  exec "$REAL_GIT" -C "\${!#}" tag -a unrelated -m unrelated
fi
exec "$REAL_GIT" "$@"\n`, { mode: 0o700 });
  writeFileSync(join(scratch, "curl"), '#!/bin/sh\nprintf "%s" "$BOOTSTRAP"\n', { mode: 0o700 });
});
afterEach(() => rmSync(scratch, { recursive: true }));

function run(cwd: string, cmd: string[], ok = true) {
  expect([scratch, origin, pr, upstream]).toContain(realpathSync(cwd));
  const result = Bun.spawnSync(cmd, { cwd, env, timeout: 15_000, stdout: "pipe", stderr: "pipe" });
  const output = Buffer.concat([result.stdout, result.stderr]).toString().trim();
  expect(result.exitCode === 0, `${cmd.join(" ")}\n${output}`).toBe(ok);
  return output;
}
const git = (dir: string, ...args: string[]) => run(dir, ["git", ...args]);
const tags = () => git(origin, "tag", "--list");
function commit(files: Record<string, string>) {
  for (const [path, value] of Object.entries(files)) {
    mkdirSync(dirname(join(upstream, path)), { recursive: true });
    writeFileSync(join(upstream, path), value);
  }
  git(upstream, "add", ".");
  git(upstream, "commit", "-qm", "fixture");
  git(upstream, "push", "origin", "main");
  return git(upstream, "rev-parse", "HEAD");
}
function setup() {
  git(scratch, "init", "--bare", "-b", "main", origin);
  git(scratch, "clone", origin, upstream);
  for (const file of ["bin/release", "bin/release-ignore", "scripts/verify-package.mjs", dispatcher, `${skill}/SKILL.md`, ".sassywares/config.yaml"]) {
    mkdirSync(dirname(join(upstream, file)), { recursive: true });
    copyFileSync(join(root, file), join(upstream, file));
  }
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const sha = commit({ ".gitignore": "collision\n", "package.json": JSON.stringify({ ...manifest, version: "0.1.0" }, null, 2) + "\n" });
  git(scratch, "clone", url, pr);
  git(pr, "switch", "-c", "feature");
  return sha;
}
function dispatch(sha: string, ok = true, mode = "run") {
  Object.assign(env, { REVIEWED_SHA: sha, INTEGRITY: integrity });
  return run(pr, ["bash", "-c", `${trust}\npinkshift_release ${mode}`], ok);
}
const bootstrap = (sha: string, ok = true) => dispatch(sha, ok, "bootstrap");

test("observed merge waits for verified manual bootstrap, preserves the PR, and patches shipped docs only", () => {
  const sha = setup();
  expect(dispatch(sha, false)).toContain("Waiting for manual npm bootstrap");
  const good = env.BOOTSTRAP;
  env.BOOTSTRAP = JSON.stringify(pkg("0.1.0", different));
  expect(bootstrap(sha, false)).toContain("Bootstrap integrity differs");
  expect(tags()).toBe("");
  env.BOOTSTRAP = good;
  bootstrap(sha);
  expect(git(origin, "cat-file", "-t", "v0.1.0")).toBe("tag");
  expect(git(origin, "rev-parse", "v0.1.0^{commit}")).toBe(sha);
  expect(dispatch(sha)).toContain("nothing to release");
  const internal = commit({ "docs/plans/new.md": "plan", "tests/internal.ts": "test", "CHANGELOG.md": "notes",
    "CONTRIBUTING.md": "guide", ".github/workflows/publish.yml": "workflow", "scripts/dev": "tool" });
  expect(dispatch(internal)).toContain("only ignored paths");
  expect(tags()).toBe("v0.1.0");
  for (const [index, doc] of ["catalog", "delegation-integration", "p4-synthetic-benchmark"].entries()) {
    const change = commit({ [`docs/${doc}.md`]: "shipped" });
    dispatch(change);
    const version = `0.1.${index + 1}`;
    expect(git(origin, "rev-parse", `v${version}^{commit}`)).toBe(git(origin, "rev-parse", "main"));
    expect(JSON.parse(git(origin, "show", "main:package.json")).version).toBe(version);
    expect(git(origin, "diff", "--name-only", change, "main")).toBe("package.json");
    git(upstream, "pull", "--ff-only");
  }
  expect(git(pr, "branch", "--show-current")).toBe("feature");
  expect(git(pr, "rev-parse", "HEAD")).toBe(sha);
  expect(git(pr, "rev-parse", "main")).toBe(sha);
  expect(git(pr, "tag", "--list")).toBe("");
}, 60_000);

test("a rejected first tag push propagates failure; a retry uses the same annotated tag", () => {
  const sha = setup();
  git(origin, "config", "receive.hideRefs", "refs/tags/");
  const error = bootstrap(sha, false);
  expect(error).toContain("could not push tag v0.1.0");
  expect(tags()).toBe("");
  const pending = error.match(/Retained failed tag: (.*)/)![1];
  const local = JSON.parse(readFileSync(pending, "utf8")).id;
  git(origin, "config", "--unset", "receive.hideRefs");
  bootstrap(sha);
  expect(git(origin, "rev-parse", "refs/tags/v0.1.0")).toBe(local);
  expect(git(pr, "branch", "--show-current")).toBe("feature");
}, 30_000);

test("dirty, ahead or unmerged main never releases", () => {
  const sha = setup();
  const holder = pr;
  git(holder, "switch", "main");
  writeFileSync(join(holder, "untracked"), "keep");
  expect(bootstrap(sha, false)).toContain("Dirty main");
  expect(readFileSync(join(holder, "untracked"), "utf8")).toBe("keep");
  git(holder, "add", "untracked");
  git(holder, "commit", "-qm", "ahead");
  const ahead = git(holder, "rev-parse", "HEAD");
  expect(bootstrap(sha, false)).toContain("merge-base --is-ancestor");
  bootstrap(ahead, false); // not an object on origin
  expect(git(holder, "rev-parse", "HEAD")).toBe(ahead);
  expect(git(origin, "rev-parse", "main")).toBe(sha);
  expect(tags()).toBe("");
}, 30_000);

test("trusted preflight rejects changed checkout code and either wrong endpoint before loading hooks", () => {
  const sha = setup();
  dispatch(sha, true, "check");
  for (const file of [dispatcher, "scripts/verify-package.mjs", `${skill}/SKILL.md`, ".sassywares/config.yaml"]) {
    const path = join(pr, file);
    const original = readFileSync(path);
    writeFileSync(path, 'throw Error("EXECUTED UNTRUSTED CODE");');
    const result = dispatch(sha, false);
    expect(result).toContain(`Untrusted checkout: ${file}`);
    expect(result).not.toContain("EXECUTED UNTRUSTED CODE");
    writeFileSync(path, original);
  }
  for (const key of ["remote.origin.pushurl", "remote.origin.url"]) {
    git(pr, "config", key, origin);
    dispatch(sha, false, "check");
    git(pr, "config", key, url);
  }
  const path = join(pr, dispatcher);
  writeFileSync(path, 'throw Error("UNTRUSTED");');
  git(pr, "add", dispatcher);
  copyFileSync(join(root, dispatcher), path);
  expect(dispatch(sha, false, "check")).toContain("Untrusted checkout");
  git(pr, "commit", "-qm", "different PR dispatcher");
  git(pr, "add", dispatcher);
  expect(dispatch(sha, false, "check")).toContain("Untrusted checkout");
  expect(tags()).toBe("");
}, 30_000);

test("suffix tags cannot authorize bootstrap and push.followTags cannot leak annotated tags", () => {
  const sha = setup();
  const suffix = "other/refs/tags/v0.1.0";
  git(origin, "tag", suffix, sha);
  expect(dispatch(sha, false)).toContain("Waiting for manual npm bootstrap");
  env.EXTRA_TAG = "1";
  bootstrap(sha);
  expect(tags()).toBe(`${suffix}\nv0.1.0`);
}, 30_000);

test("stale observations cannot release a later merge; an ignored collision and the shared index survive", () => {
  const sha = setup();
  bootstrap(sha);
  git(pr, "switch", "main");
  writeFileSync(join(pr, "collision"), "private");
  const index = readFileSync(join(pr, ".git/index"));
  const change = commit({ ".gitignore": "", collision: "public" });
  expect(dispatch(sha, false)).toContain("Not a release-only successor");
  expect(tags()).toBe("v0.1.0");
  dispatch(change);
  expect(git(origin, "show", "main:collision")).toBe("public");
  expect(git(pr, "rev-parse", "HEAD")).toBe(sha);
  expect(readFileSync(join(pr, "collision"), "utf8")).toBe("private");
  expect(readFileSync(join(pr, ".git/index"))).toEqual(index);
}, 30_000);

test("a higher explicit release tags the merge itself; a lower version cannot roll it back", () => {
  bootstrap(setup());
  const manifest = JSON.parse(readFileSync(join(pr, "package.json"), "utf8"));
  const bump = (version: string) => commit({ "package.json": JSON.stringify({ ...manifest, version }, null, 2) + "\n" });
  const higher = bump("0.2.0");
  dispatch(higher);
  expect(git(origin, "rev-parse", "v0.2.0^{commit}")).toBe(higher);
  expect(dispatch(bump("0.1.9"), false)).toContain("lower than the highest tag");
  expect(tags()).toBe("v0.1.0\nv0.2.0");
}, 30_000);

test("rejected main push leaves no bump; failed tag retries only the exact automatic successor", () => {
  const sha = setup();
  bootstrap(sha);
  const change = commit({ "README.md": "release me" });
  git(origin, "config", "receive.hideRefs", "refs/heads/main");
  expect(dispatch(change, false)).toContain("could not push main");
  expect(git(origin, "rev-parse", "main")).toBe(change);
  expect(tags()).toBe("v0.1.0");
  git(origin, "config", "receive.hideRefs", "refs/tags/v0.1.1");
  expect(dispatch(change, false)).toContain("could not push tag v0.1.1");
  const bump = git(origin, "rev-parse", "main");
  expect(git(origin, "rev-parse", "main^")).toBe(change);
  git(origin, "config", "--unset", "receive.hideRefs");
  expect(dispatch(change)).toContain("pushed the existing local tag");
  expect(dispatch(change)).toContain("nothing to release");
  expect(git(origin, "rev-parse", "v0.1.1^{commit}")).toBe(bump);
  expect(git(pr, "rev-parse", "main")).toBe(sha);
}, 45_000);

test("workflow accepts an annotated tag behind main, rejects version mismatch and off-main tags", () => {
  const sha = setup();
  bootstrap(sha);
  commit({ "docs/plans/later": "later" });
  git(pr, "fetch", "origin");
  const check = (tag: string, ok: boolean) => {
    Object.assign(env, { GITHUB_REF: `refs/tags/${tag}`, GITHUB_REF_NAME: tag, GITHUB_SHA: git(pr, "rev-parse", "HEAD") });
    run(pr, ["bash", "-c", step(verify, "identity").run], ok);
  };
  check("v0.1.0", true);
  expect(readFileSync(env.GITHUB_OUTPUT, "utf8")).toContain(`commit=${sha}`);
  git(pr, "tag", "v0.1.1");
  git(pr, "push", "origin", "refs/tags/v0.1.1");
  check("v0.1.1", false);
  const manifest = JSON.parse(readFileSync(join(pr, "package.json"), "utf8"));
  writeFileSync(join(pr, "package.json"), JSON.stringify({ ...manifest, version: "0.1.2" }));
  git(pr, "commit", "-qam", "unmerged");
  git(pr, "tag", "v0.1.2");
  git(pr, "push", "origin", "refs/tags/v0.1.2");
  check("v0.1.2", false);
  check("v0.1.0-rc.1", false);
}, 30_000);

test("registry checks fail closed, skip matching publications and refuse rollback", () => {
  const script = step(verify, "registry").run;
  expect(step(publish, "registry").run).toBe(script);
  expect(publish.steps.at(-1).run).toBe(script);
  const body = script.split("\n").slice(1, -2).join("\n");
  const versions = { "0.1.0": pkg("0.1.0"), "0.1.9": pkg("0.1.9") };
  const registry = { name, versions, "dist-tags": { latest: "0.1.9" } };
  function check(version: string, ok: boolean, data: unknown = registry, status = 200) {
    Object.assign(env, { EXPECTED_INTEGRITY: integrity, GITHUB_REF_NAME: `v${version}` });
    writeFileSync(env.GITHUB_OUTPUT, "");
    const mock = `globalThis.fetch = async () => ({ status: ${status}, json: async () => (${JSON.stringify(data)}) });`;
    run(scratch, ["node", "--input-type=module", "-e", `${mock}\n${body}`], ok);
    return readFileSync(env.GITHUB_OUTPUT, "utf8").trim();
  }
  expect(check("0.1.0", true)).toBe("publish=false");
  expect(check("0.1.9", true)).toBe("publish=false");
  expect(check("0.1.10", true)).toBe("publish=true");
  check("0.1.8", false);
  check("0.1.10", false, registry, 503);
  check("0.1.10", false, {});
  check("0.1.10", false, { ...registry, versions: { "0.1.9": versions["0.1.9"] } });
  check("0.1.9", false, { ...registry, versions: { ...versions, "0.1.9": pkg("0.1.9", different) } });
  env.REQUIRE_PUBLISHED = "1";
  check("0.1.10", false);
  expect(check("0.1.9", true)).toBe("publish=false");
});

test("the OIDC preflight checks the archive against the tag and live public refs", () => {
  const preflight = publish.steps.find((s: any) => s.env?.EXPECTED_COMMIT).run;
  const archive = join(scratch, "verified/pinkshift.tgz");
  mkdirSync(join(scratch, "verified"));
  mkdirSync(join(scratch, "package"));
  copyFileSync(join(root, "package.json"), join(scratch, "package/package.json"));
  run(scratch, ["tar", "-czf", archive, "package/package.json"]);
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const sha = "a".repeat(40);
  Object.assign(env, {
    RUNNER_TEMP: scratch, EXPECTED_COMMIT: sha, EXPECTED_TAG: "b".repeat(40), GITHUB_REF_NAME: `v${manifest.version}`,
    EXPECTED_INTEGRITY: `sha512-${createHash("sha512").update(readFileSync(archive)).digest("base64")}`,
  });
  writeFileSync(join(scratch, "npm"), '#!/bin/sh\n[ "$1" = --version ] && echo 11.5.1\n', { mode: 0o700 });
  writeFileSync(join(scratch, "curl"), `#!/bin/sh
case "$*" in
  */git/ref/tags/*) echo '{"object":{"sha":"${env.EXPECTED_TAG}"}}' ;;
  */git/ref/heads/main) echo '{"object":{"sha":"${"c".repeat(40)}"}}' ;;
  */compare/*) echo '{"merge_base_commit":{"sha":"${sha}"}}' ;;
  *) exit 1 ;;
esac\n`);
  const check = (ok: boolean) => run(scratch, ["bash", "-c", preflight], ok);
  check(true);
  for (const [key, value] of Object.entries({ EXPECTED_COMMIT: "f".repeat(40), EXPECTED_TAG: "f".repeat(40),
    GITHUB_REF_NAME: "v0.0.0", EXPECTED_INTEGRITY: different })) {
    const original = env[key];
    env[key] = value;
    try { check(false); } finally { env[key] = original; }
  }
  writeFileSync(archive, "corrupt");
  check(false);
});

test("only protected public tag pushes can publish the tested tarball in the isolated npm job", () => {
  expect(workflow.on).toEqual({ push: { tags: ["v*"] } });
  expect(workflow.permissions).toEqual({});
  for (const guard of ["github.ref_protected", "sassywares/pinkshift", "'public'", "!github.event.deleted"]) expect(verify.if).toContain(guard);
  expect(verify.permissions).toEqual({ contents: "read" });
  expect(verify.steps.find((s: any) => s.uses?.startsWith("actions/setup-node@")).with["node-version"]).toBe("24.22.1");
  expect(verify.steps.some((s: any) => s.run?.includes('"$(npm --version)" = 11.19.1'))).toBe(true);
  expect(publish.permissions).toEqual({ "id-token": "write" });
  expect(publish.environment).toBe("npm");
  expect(publish.if).toContain("needs.verify.outputs.publish == 'true'");
  expect(publish.if).toContain("!= 'v0.1.0'");
  expect(JSON.stringify(publish)).not.toContain("actions/checkout");
  for (const s of [...verify.steps, ...publish.steps]) {
    if (s.uses) expect(s.uses).toMatch(/@[a-f0-9]{40}$/);
    if (s.run) expect(s.run).not.toContain("${{");
  }
  const send = publish.steps.find((s: any) => s.run?.startsWith("npm publish "));
  expect(send.if).toContain("steps.registry.outputs.publish == 'true'");
  expect(send.run).toContain('"$RUNNER_TEMP/verified/pinkshift.tgz" --ignore-scripts');
});
