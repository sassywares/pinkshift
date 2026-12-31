// Run with `npm run verify:package` after installing the pinned Pi development host.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

// Resolve only the OS temp alias (/tmp -> /private/tmp on macOS), never a scratch component.
const tmp = realpathSync("/tmp");
const scratch = join(tmp, "sassywares", "scratch");
const root = resolve(import.meta.dirname, "..");
const name = "@sassywares/pinkshift";
export const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
// Review changes here independently of npm's `files` patterns and automatic inclusions.
const approvedFiles = [
  "catalog/v1.json", "docs/catalog.md", "docs/delegation-integration.md", "docs/p4-synthetic-benchmark.md",
  "src/affinity.ts", "src/budget.ts", "src/capabilities.ts", "src/catalog-refresh.ts", "src/catalog.ts",
  "src/child.ts", "src/context.ts", "src/delegation.ts", "src/enrollment.ts", "src/explanation.ts", "src/index.ts",
  "src/learning.ts", "src/models.ts", "src/ranking.ts", "src/scope-cache.ts",
].sort();
const peers = ["@earendil-works/pi-ai", "@earendil-works/pi-coding-agent", "@earendil-works/pi-tui"];
const json = path => JSON.parse(readFileSync(path, "utf8"));
const run = (cmd, args, cwd, env) => execFileSync(cmd, args, {
  cwd, env, encoding: "utf8", timeout: 30_000, killSignal: "SIGKILL",
});

function ownedDirectory(path) {
  const stat = lstatSync(path, { bigint: true });
  assert.ok(stat.isDirectory() && stat.uid === BigInt(process.getuid()) && !(stat.mode & 0o022n),
    `Unsafe scratch directory: ${path}`);
  return stat;
}

export function prepareScratch() {
  const stat = lstatSync(tmp);
  assert.ok(stat.isDirectory() && (stat.uid === 0 || stat.uid === process.getuid()) &&
    (!(stat.mode & 0o022) || (stat.mode & 0o1000)), `Unsafe temp parent: ${tmp}`);
  // The sticky temp root protects the first component. Check each before descending.
  for (const path of [dirname(scratch), scratch]) {
    try { mkdirSync(path, { mode: 0o700 }); } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    ownedDirectory(path);
  }
}

export function retain(archive, integrity, output) {
  // Accept the OS /tmp alias, but never descend through a symlink in scratch.
  const target = resolve(output).replace(/^\/tmp\//, `${tmp}/`);
  assert.ok(target.startsWith(scratch + sep) && target.endsWith(".tgz"), `Expected a new .tgz under ${scratch}`);
  let parent = scratch;
  ownedDirectory(dirname(scratch));
  ownedDirectory(parent);
  for (const part of target.slice(scratch.length + 1).split(sep).slice(0, -1)) {
    parent = join(parent, part);
    ownedDirectory(parent);
  }
  const bytes = readFileSync(archive);
  assert.equal(`sha512-${createHash("sha512").update(bytes).digest("base64")}`, integrity);
  writeFileSync(target, bytes, { flag: "wx", mode: 0o600 });
  console.log(`Verified ${target}\n${integrity}`);
}

function verify(cwd, output, version) {
  const env = {
    PATH: process.env.PATH, HOME: cwd, TMPDIR: cwd,
    PI_CODING_AGENT_DIR: join(cwd, "agent"), PI_OFFLINE: "1", PI_SUBAGENT_TELEMETRY: "off",
    npm_config_prefix: join(cwd, "global"), npm_config_offline: "true", npm_config_ignore_scripts: "true",
    npm_config_cache: join(cwd, "cache"), npm_config_userconfig: join(cwd, "user.npmrc"),
    npm_config_globalconfig: join(cwd, "global.npmrc"), npm_config_update_notifier: "false",
  };
  const npm = (...args) => run("npm", ["--offline", "--ignore-scripts", ...args], cwd, env);
  // npm returns either an array or a name-keyed object, depending on its version.
  const [pack] = Object.values(JSON.parse(npm("pack", root, "--json")));
  const files = pack.files.map(file => file.path).sort();
  const manifest = json(join(root, "package.json"));
  assert.equal(manifest.name, name);
  assert.equal(manifest.version, version);
  assert.deepEqual(manifest.files.toSorted(), approvedFiles);
  assert.equal(pack.id, `${name}@${version}`);
  assert.deepEqual(files, ["package.json", "README.md", "LICENSE", ...approvedFiles].sort());
  assert.deepEqual(pack.bundled, []);
  console.log(`${pack.filename} (${pack.size} bytes)\n${files.join("\n")}`);

  // Seed Pi's user-scope managed prefix from the tarball, not the registry. Its
  // legacy `npm root -g` fallback also points inside this disposable workspace.
  const archive = join(cwd, pack.filename);
  const prefix = join(env.PI_CODING_AGENT_DIR, "npm");
  mkdirSync(prefix, { recursive: true });
  npm("install", "--prefix", prefix, "--legacy-peer-deps", "--no-audit", "--no-fund",
    "--no-save", "--package-lock=false", archive);
  const installed = join(prefix, "node_modules", name);
  assert.equal(realpathSync(installed), installed);
  const pkg = json(join(installed, "package.json"));
  assert.equal(pkg.name, name);
  assert.equal(pkg.version, version);
  assert.deepEqual(pkg.files.toSorted(), approvedFiles);
  assert.equal(pkg.license, "MIT");
  assert.ok(!pkg.private && pkg.keywords.includes("pi-package"));
  assert.deepEqual(pkg.publishConfig, { access: "public" });
  assert.equal(pkg.repository.url, "git+https://github.com/sassywares/pinkshift.git");
  assert.deepEqual(pkg.pi.extensions, ["./src/index.ts"]);
  assert.deepEqual(pkg.peerDependencies, Object.fromEntries(peers.map(peer => [peer, "*"])));
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);
  const fromPackage = createRequire(join(installed, "package.json"));
  // Check every local resolution location without consulting machine-wide Node paths.
  for (const peer of peers) {
    for (const path of fromPackage.resolve.paths(peer)) {
      if (path.startsWith(cwd + sep)) assert.ok(!existsSync(join(path, peer)), `Unexpected ${peer} in ${path}`);
    }
  }

  copyFileSync(join(root, "tests/fixtures/pinkshift-child.ts"), join(cwd, "fake.ts"));
  // Start Pi in a new process so even import-time lookups see only the scratch environment.
  process.stdout.write(run(process.execPath, [import.meta.filename, "--smoke", version], cwd, env));
  if (output) retain(archive, pack.integrity, output);
}

async function smoke(version) {
  const source = `npm:${name}@${version}`;
  const cwd = process.cwd();
  const agentDir = join(cwd, "agent");
  assert.ok(dirname(cwd) === scratch && basename(cwd).startsWith("pinkshift-pack-") &&
    process.env.PI_CODING_AGENT_DIR === agentDir && process.env.PI_OFFLINE === "1");
  ownedDirectory(cwd);
  const installed = join(agentDir, "npm", "node_modules", name);
  const entry = join(installed, "src/index.ts");
  // Only the host comes from devDependencies. Pi must resolve Pinkshift from its npm spec.
  const { createAgentSession, createEventBus, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } =
    await import("@earendil-works/pi-coding-agent");
  const sdk = import.meta.resolve("@earendil-works/pi-coding-agent");
  const host = json(new URL("../package.json", sdk));
  const cli = fileURLToPath(new URL(`../${host.bin.pi}`, sdk));
  assert.equal(host.version, json(join(installed, "package.json")).devDependencies[host.name]);
  const eventBus = createEventBus();
  const settingsManager = SettingsManager.create(cwd, agentDir);
  settingsManager.setPackages([source]);
  await settingsManager.flush();
  const resourceLoader = new DefaultResourceLoader({
    cwd, agentDir, settingsManager, eventBus, additionalExtensionPaths: ["./fake.ts"],
    noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
  });
  await resourceLoader.reload();
  const { errors, extensions } = resourceLoader.getExtensions();
  assert.deepEqual(errors, []);
  const router = extensions.find(extension => extension.resolvedPath === entry);
  assert.ok(router, `Pi did not load ${entry}`);
  assert.equal(router.sourceInfo.source, source);
  assert.equal(router.sourceInfo.scope, "user");
  const modelRuntime = await ModelRuntime.create({
    authPath: join(agentDir, "auth.json"), modelsPath: null, refreshOnCreate: false, allowModelNetwork: false,
  });
  let session, launch;
  try {
    ({ session } = await createAgentSession({
      cwd, agentDir, modelRuntime, resourceLoader, settingsManager, sessionManager: SessionManager.inMemory(cwd), noTools: true,
    }));
    await session.bindExtensions({});
    const scoped = modelRuntime.getModel("sassywares", "pinkshift-fixture");
    assert.equal(modelRuntime.getModel("sassywares", "pinkshift")?.api, "pi-virtual");
    assert.equal(scoped?.api, "pi-virtual");
    await session.setModel(scoped);
    await session.prompt("hello");
    const records = () => readFileSync("fixture.jsonl", "utf8").trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(records().map(r => r.model), ["small"]);

    eventBus.emit("pinkshift:prepare-child", {
      model: session.model, cwd, selection: { kind: "auto" }, reply: result => { launch = result; },
    });
    assert.ok(launch && !launch.error, launch?.error ?? "No child launch reply");
    assert.equal(launch.extension, entry);
    const output = run(process.execPath, [cli, "--offline", "--no-extensions", "--no-session", "--no-tools",
      "--no-skills", "--no-prompt-templates", "--no-context-files", "--no-themes", "-p",
      "-e", launch.extension, "-e", "./fake.ts", `--${launch.provider}`, "--provider", launch.provider,
      "--model", "auto", "hello"], cwd, { ...process.env, PINKSHIFT_DELEGATION_CONTEXT: launch.context });
    assert.match(output, /fixture response/);
    const requests = records();
    assert.deepEqual(requests.map(r => r.model), ["small", "small"]);
    assert.deepEqual(requests[1].providers, ["fixture"]);
    assert.equal(requests[1].selected, launch.provider);
    console.log(`Pi ${host.version}: packed parent and delegated child both routed to fixture/small offline.`);
  } finally {
    launch?.release?.();
    session?.dispose();
    await modelRuntime.dispose();
  }
}

async function main() {
  if (process.argv[2] === "--smoke") return smoke(process.argv[3]);
  const { values: { output, "expected-version": expected } } = parseArgs({
    options: { output: { type: "string" }, "expected-version": { type: "string" } },
  });
  // A local smoke can follow the manifest; retained releases need an independent pin.
  assert.ok(output === undefined || (output && expected), "--output requires --expected-version X.Y.Z");
  const manifest = json(join(root, "package.json"));
  const version = expected ?? manifest.version;
  assert.match(version, stableVersion);
  assert.equal(manifest.version, version, "Expected version does not match package.json");
  prepareScratch();
  const cwd = mkdtempSync(join(scratch, "pinkshift-pack-"));
  const created = ownedDirectory(cwd);
  try {
    verify(cwd, output, version);
  } finally {
    ownedDirectory(dirname(scratch));
    ownedDirectory(scratch);
    const current = ownedDirectory(cwd);
    assert.ok(current.dev === created.dev && current.ino === created.ino, `Scratch directory replaced: ${cwd}`);
    rmSync(cwd, { recursive: true });
  }
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) await main();
