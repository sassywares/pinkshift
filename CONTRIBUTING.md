# Contributing to Pinkshift

For normal installation and routing, start with the [README](README.md). For a bug report, include your Pi version, the selected picker row, the smallest reproducible prompt using synthetic data, and expected vs. actual behavior. Redact secrets, private model names and identifying paths from diagnostics.

## Run from a checkout

Use Pi 1.11.0, Node 24 for the package checks and benchmark, and [Bun](https://bun.sh/). From a trusted checkout:

```sh
bun install --frozen-lockfile
pi -e ./src/index.ts
```

The second command loads the source for one invocation. For interactive routing, configure a provider in Pi and follow the [single-provider walkthrough](README.md#try-one-provider). Normal inference can incur charges. Keep `catalog/v1.json` alongside `src/`. Alternatively, use Pi extension discovery and reload; project-local discovery requires project trust. Extensions run with your full permissions. To stop loading this copy, omit `-e` or remove its discovery entry and restart Pi.

## Offline verification and contracts

Use disposable working and agent directories, fake credentials and synthetic providers for QA. `PI_OFFLINE=1` alone does not disable inference. Commands below assume a shell with `timeout`.

- **Package:** `PI_OFFLINE=1 timeout 120 node scripts/verify-package.mjs` checks the exact tarball inventory, installs it in a disposable Pi prefix and routes a fake parent and delegated child. This is not a registry install or publication check.
- **Resume:** `PI_OFFLINE=1 timeout 120 bun test tests/resume.test.ts` runs separate offline Pi processes with fake inference and isolated homes. It uses `~/.pi/agent/bin/pi` when installed, otherwise the pinned CLI.
- **Routing:** See [catalog evidence, switching rules and refresh trust](docs/catalog.md) and the [synthetic benchmark](docs/p4-synthetic-benchmark.md) for test and build commands, estimates and limits. Classifier output allowances are estimates: the typed SDK exposes no output-token cap. A timeout does not establish cancellation or zero cost.
- **Companions:** See [delegation contracts and offline check](docs/delegation-integration.md) and [Usage footer events](docs/delegation-integration.md#usage-footer-contract). Test publication and rendering separately.

## Release Pinkshift

Release only `@sassywares/pinkshift` from public `sassywares/pinkshift`. Include [release notes](CHANGELOG.md) for the intended stable version in the reviewed PR. Finish documentation and plan close-out and merge **with history intact** into `main`. Record the reviewed merge SHA. Serialize merges and releases: finish verification before starting another release.

Protect `main` and `v*` tags with GitHub rulesets before the first tag. Restrict tag creation to release maintainers and prevent updates/deletions. Require review of `.github/workflows/publish.yml`, the verifier, hook and release tooling. The authorized release maintainer must be able to push the automatic version-only commit to `main` and the annotated tag. If policy forbids direct commits, include an explicit reviewed version bump in the PR instead; never force or disable protections. Use a normal maintainer Git identity that triggers Actions, not a workflow's `GITHUB_TOKEN`. Confirm both fetch and push URLs for `origin` identify this public repository.

The repository vendors [sassy-release v2](https://github.com/sassywares/sassy-release/tree/cae23b881914d978189cf83852b119c4dd5d8c50) unchanged as `bin/release` (MIT notice alongside). **Do not run it directly**: it pushes even a non-main branch and doesn't know the bootstrap gate. Test the release chain offline with `PI_OFFLINE=1 timeout 180 bun test tests/release.test.ts tests/package-output.test.ts` after installing dependencies (Git, Bash, jq, Node 24, npm and Bun required). Git changes stay in disposable local repositories.

### Trust the release hook before loading it

**Maintainer prerequisite, not a check a PR can perform on itself:** never grant a PR checkout project trust or load its Sassy configuration or hooks by default. Use this procedure from an independently reviewed, immutable copy on protected public `main`, not instructions supplied by the PR. Use a trusted shell, PATH, Git configuration and machine, without repository overrides, redirects, preload modules or concurrent edits. Independently verify on GitHub the exact `https://github.com/sassywares/pinkshift/pull/<number>` from the hook, MERGED state, base repository and branch `sassywares/pinkshift:main`, head ref and full head SHA against the run. Record GitHub’s **merge commit** (not the head) as `REVIEWED_SHA`. Review that protected merge, including release code, before authorizing it. If this cannot be done before hook loading, **block automation** and use the maintainer fallback below. Never authorize untrusted forks or a different checkout’s hooks.

From the run’s repository root in Bash, use this trusted definition. `pinkshift_release check` must pass **before** allowing Sassy to load project hooks. The check fetches the verified GitHub commit without updating local refs, and compares the checked-in, staged and on-disk hook files with its blobs. Use the installed Sassy `detect.sh --root <same project context> --project-skill pinkshift-release` resolver; require the exact checked root `.agents/skills/pinkshift-release/SKILL.md` and load only its result. Stop on any mismatch, unsafe path, error or missing trust; never substitute a nested, personal or native skill. The run modes repeat the checks and feed Node the reviewed dispatcher blob, never a PR module.

```bash
pinkshift_release() (
  set -euo pipefail
  export GIT_NO_REPLACE_OBJECTS=1 GIT_TERMINAL_PROMPT=0 GIT_OPTIONAL_LOCKS=0
  [[ ${REVIEWED_SHA:?} =~ ^[0-9a-f]{40}$ ]] || exit 1
  [[ $(pwd -P) == "$(git rev-parse --show-toplevel)" ]] || exit 1
  fetch=$(git remote get-url --all origin) || exit 1
  push=$(git remote get-url --push --all origin) || exit 1
  for url in "$fetch" "$push"; do
    [[ $url =~ ^(https://github\.com/|git@github\.com:|ssh://git@github\.com/)sassywares/pinkshift(\.git)?$ ]] || exit 1
  done
  git fetch --no-tags --no-prune --no-recurse-submodules --no-auto-maintenance \
    --no-write-fetch-head --refmap= origin "$REVIEWED_SHA" || exit 1
  [[ $(git cat-file -t "$REVIEWED_SHA") == commit ]] || exit 1
  skill=.agents/skills/pinkshift-release
  dispatcher=$skill/scripts/after-merge.mjs
  for path in .sassywares/config.yaml "$skill/SKILL.md" "$dispatcher" scripts/verify-package.mjs; do
    [[ -f $path && ! -L $path ]] || exit 1
    trusted=$(git rev-parse --verify "$REVIEWED_SHA:$path") || exit 1
    committed=$(git rev-parse --verify "HEAD:$path") || exit 1
    staged=$(git rev-parse --verify ":$path") || exit 1
    actual=$(git hash-object --no-filters -- "$path") || exit 1
    [[ $committed == "$trusted" && $staged == "$trusted" && $actual == "$trusted" ]] || {
      echo "Untrusted checkout: $path" >&2; exit 1;
    }
  done
  case ${1:?} in
    check) exit 0 ;;
    run) set -- ;;
    bootstrap) set -- --bootstrap-integrity "${INTEGRITY:?}" ;;
    *) exit 1 ;;
  esac
  source=$(git cat-file blob "$REVIEWED_SHA:$dispatcher") || exit 1
  node --input-type=module - --base main --merged "$REVIEWED_SHA" "$@" <<<"$source"
)
```

Run each command alone and stop on failure (do not suppress Bash `errexit` with a conditional). Require owned, non-symlink `/tmp/sassywares` and `scratch` directories without group or other write access. Create missing directories with `umask 077` before starting.

### First publication: 0.1.0

**Publish first, tag second.** Freeze `main` at the reviewed public tip. Reproduce the Actions build on **Ubuntu 24.04 x86-64**, official **Node 24.22.1** with bundled **npm 11.19.1** and **Bun 1.3.10**. Use two independent fresh, clean checkouts of that exact SHA with `core.autocrlf=false`, LF, original file modes, no filters or local overrides and `umask 022`. Do not substitute another platform or packer. The post-merge hook blocks while `v0.1.0` is missing. An authorized maintainer must publish interactively; neither the hook nor Actions can bootstrap npm. A scoped registry can override `--registry`. In the same shell and checkout, require `@sassywares:registry` to be unset or point to public npm before querying, authenticating or publishing. Keep shell tracing off and never share npm configuration or credentials.

```sh
check_registry() (
  scoped=$(npm config get '@sassywares:registry') || exit 1
  case "$scoped" in
    undefined|https://registry.npmjs.org/|https://registry.npmjs.org) ;;
    *) echo 'Unexpected @sassywares registry; stop.' >&2; exit 1 ;;
  esac
)
check_registry && npm view @sassywares/pinkshift@0.1.0 version --registry=https://registry.npmjs.org/
```

Proceed only on a confirmed missing version, not a configuration, authentication or network error. Set `SECOND_CHECKOUT` to the independent checkout’s absolute path. Compare both verified archives **before** the irreversible publication; any difference blocks release, even if the file lists agree.

```bash
set -euo pipefail
umask 022
test "$(node -v)" = v24.22.1
test "$(npm --version)" = 11.19.1
test "$(bun --version)" = 1.3.10
release=$(mktemp -d /tmp/sassywares/scratch/release.XXXXXXXX)
pack_bootstrap() (
  cd "$1"
  test "$(git rev-parse HEAD)" = "${REVIEWED_SHA:?}"
  status=$(git status --porcelain --ignored)
  test -z "$status"
  git ls-files --eol | awk '$2 == "w/crlf" || $2 == "w/mixed" { exit 1 }'
  bun install --frozen-lockfile --ignore-scripts
  PI_OFFLINE=1 timeout 300 bun test
  PI_OFFLINE=1 timeout 120 node scripts/verify-package.mjs --expected-version 0.1.0 --output "$2"
)
pack_bootstrap . "$release/pinkshift.tgz"
pack_bootstrap "${SECOND_CHECKOUT:?}" "$release/second.tgz"
cmp "$release/pinkshift.tgz" "$release/second.tgz"
```

Stop on any failure. Save the printed `sha512-…` integrity. `--output` requires a new `.tgz` under `/tmp/sassywares/scratch` with existing, owned, non-symlink parents that aren’t group- or world-writable. Without it, the verifier deletes the archive. Authenticate with `check_registry && npm login --registry=https://registry.npmjs.org/` and confirm the account with `check_registry && npm whoami --registry=https://registry.npmjs.org/`. Immediately before publishing, recheck that anonymous [public main](https://api.github.com/repos/sassywares/pinkshift/git/ref/heads/main) still names `git rev-parse HEAD` and that the version is absent. Publish **that file**, not the directory; complete npm’s authentication challenge:

```sh
check_registry && npm publish "$release/pinkshift.tgz" --ignore-scripts --access public --registry=https://registry.npmjs.org/
```

Wait for `check_registry && npm view @sassywares/pinkshift@0.1.0 name version dist.integrity --registry=https://registry.npmjs.org/` to confirm the tested bytes. If `main` moved or integrity differs, **stop**. Set `REVIEWED_SHA` to the recorded full 40-hex SHA and `INTEGRITY` to the verifier's saved `sha512-…` (not a value copied from npm). Only now create the first tag:

```sh
pinkshift_release bootstrap
```

The dispatcher requires that exact tip and matching public registry bytes. The `v0.1.0` push verifies the package, confirms npm already has it and skips the OIDC job. No trusted publisher connection is needed for this tag.

### Subsequent stable versions

1. Create a GitHub environment named `npm` with required release reviewers. Under deployment branches and tags choose **Selected branches and tags** and add a **tag** rule `v*`, not a branch rule for `main`. Require the tag ruleset above: unprotected tags are not eligible.
2. When the next version is ready, open the npm package’s **Settings → Trusted Publisher → GitHub Actions**. Enter owner `sassywares`, repository `pinkshift`, workflow filename `publish.yml` (no path) and environment `npm`. Explicitly allow **`npm publish`**; staging alone isn’t enough. Dist-tag management is not needed. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) requires the first successful use within two days of setup. Recreate expired or incorrect connections. Do not add npm tokens or repository secrets.
3. When Sassy observes a merged PR targeting `main`, `.sassywares/config.yaml` routes `after_merge` to the project `pinkshift-release` skill. This does not authorize merging. Require the [maintainer trust checks](#trust-the-release-hook-before-loading-it) first. The dispatcher serializes locally, rejects dirty, ahead or diverged local `main`, and runs only in a private disposable clone of verified `origin/main` attached to `main`. It never updates the run’s index, branches, tags or worktrees. **A GitHub-only merge does not run this hook.** After the same independent PR and trust checks, a maintainer can run the reviewed dispatcher from a trusted checkout:

   ```sh
   pinkshift_release run
   ```

4. `bin/release` tags an explicitly higher stable `package.json` version as-is. Otherwise it compares against the highest release tag and commits a patch bump for consumer changes, including `README.md`, `LICENSE`, the catalog, source and **all three shipped docs**. `bin/release-ignore` excludes plans, tooling, tests, notes and other internal files. Ignored-only changes and clean retries do nothing. Keep the ignore list aligned with the package inventory. No verifier constant needs changing: release checks pin the tag version independently, while an ordinary local smoke follows the manifest.
5. The protected `vX.Y.Z` push starts **Actions → Publish Pinkshift**. Before approving `npm`, review the tag commit, workflow, version, tests and logged integrity. The read-only job checks the tag peels to the tested commit on public `main` history, then packs, installs and exercises one archive. Matching published versions skip approval. The isolated GitHub-hosted OIDC job rechecks the same archive, live tag and ancestry and public registry after approval; it refuses registry errors and `latest` rollback. It publishes only that tarball without checkout, dependency installation or package scripts, then checks the published version and integrity.

### Finish or recover

After npm and tag verification succeed, create the GitHub release using the **existing tag** and that version’s changelog entry. An automatic patch tag points to the version commit, not its parent merge. Independently check `npm view @sassywares/pinkshift@0.1.0 name version dist.integrity dist.tarball --registry=https://registry.npmjs.org/` (substitute the released version). Compare integrity with the verifier log, check provenance for OIDC releases, and test `pi install npm:@sassywares/pinkshift@0.1.0` in a disposable Pi setup. Confirm [the raw catalog](https://raw.githubusercontent.com/sassywares/pinkshift/main/catalog/v1.json) returns anonymous HTTPS 200 without redirects and matches `catalog/v1.json` on public `main` byte for byte.

If publication fails or times out, check the registry before doing anything else. If the version exists with matching integrity, finish only missing steps. Never republish it. If bytes differ, stop and investigate; fixes require a new version. A delayed registry update may fail the final check. Wait for visibility and **re-run all jobs** on the original tag run (artifacts are attempt-specific). If absence is confirmed, correct the failure and repeat the applicable full verification, including interactive authorization for bootstrap. Never bypass failed OIDC checks with a token.

If a tag push failed, inspect public refs and the reported private pending tag under `/tmp/sassywares/scratch`. Retry the same command with the original reviewed SHA; only that exact main tip or its sole version-only automatic patch commit is eligible. A matching pending tag is reused if remote tags are unchanged. A later merge requires its own review and observation. After a rejected branch push, dirty, ahead or diverged checkout, inspect and reconcile manually before retrying. An existing `pinkshift-release.lock` blocks dispatch; after interruption verify no release is running and inspect any private clone and public refs before manual cleanup. Never reset another checkout, move a public tag or manufacture a replacement to retrigger Actions. If there was no run, investigate tag protections and trigger permissions before proceeding.

## Enrollment and selection

`/pinkshift` and `/pinkshift enroll` require the interactive terminal. With no available choices, the command leaves enrollment unchanged. Simultaneous saves and edits based on stale data are rejected; reopen the dialog to try again. Unavailable providers remain enrolled but hidden. Deleting a disconnected provider’s physical ID from the `providers` array removes it without reconnecting.

## Model picker and migration

In Pi 1.11, Pinkshift uses the same ID and name so `/model` shows just the ID and provider badge. In the **all** view, look for these rows:

| Picker row | Selection ID |
| --- | --- |
| `pinkshift [sassywares]` | `sassywares/pinkshift` |
| `pinkshift-anthropic [sassywares]` | `sassywares/pinkshift-anthropic` |
| `pinkshift-deepseek [sassywares]` | `sassywares/pinkshift-deepseek` |
| `pinkshift-openai-codex [sassywares]` | `sassywares/pinkshift-openai-codex` |

Only the general row is unconditional. After startup, a new scoped choice requires a configured provider with an available physical chat model in Pi’s snapshot, not merely a catalog listing. A selected scope that loses access stays visible but cannot route until a permitted model is available. After changing credentials, open `/pinkshift` (Esc leaves enrollment unchanged) or reload to refresh the group. Pinkshift also checks on session start and model selection; Pi exposes no login/logout event. General is registered first, but Pi prioritizes the current and default models, and search and scoped views can reorder or filter rows.

**Upgrading:** Stock Pi resolves CLI defaults and branch selections before `session_start`. The extension factory queues general Auto and known scopes, including temporary `pinkshift/pinkshift-auto` and `pinkshift/pinkshift-<provider>` aliases. Startup removes unselected aliases and stale scopes. Only a selected Pinkshift router can move to its exact live counterpart, retaining Pi’s effective thinking level. When a provider disappears or a collision occurs, the selected row stays registered until Pi switches away: removing it earlier can immediately select a hidden physical model with the same pair. Update stored defaults, scoped lists and host configuration to the new pairs yourself. A direct SDK host that resolves before applying the extension queue may already have selected a physical fallback; Pinkshift will not override it.

Pi wraps virtual routes and returns no registration handle. On stock Pi, each definition’s explicit `input` array reaches the registry model by reference. Pinkshift checks that per-registration identity before claiming any queued row, then verifies the registry model object before removal. Hosts that copy the array cannot support this handoff: unmatched rows are not adopted, migrated or removed. This distinguishes independent registrations, not a security boundary against extensions sharing the same objects.

The private cache under `~/.sassywares/pinkshift/` contains at most 64 public provider IDs per agent directory, not credentials or a map of picker aliases. Saved defaults and enrollment can also identify scopes on first use. If a scope is unknown or evicted, stock Pi may select a physical fallback. Writes are atomic, last writer wins. Only an exact saved canonical default can seed a collision-generated namespace or leading `provider-` escape before startup. A provider list cannot identify the historical suffix or escape, and queuing every guess could replace unrelated virtual rows. With no exact default, or for escaped legacy aliases, check the selection before sending and reselect the intended scope.

Migrate by **scope**, not by prefix alone. Older `<physical-provider>/pinkshift-auto` entries were scoped to that provider, even if the provider was called `pinkshift`. A previous `pinkshift/pinkshift-deepseek` could have meant the literal provider `pinkshift-deepseek`, now `sassywares/pinkshift-pinkshift-deepseek`. Review saved selections even if the ID still resolves: Pinkshift cannot detect providers removed before startup.

- If the `sassywares` namespace is occupied, use the badge shown for the whole group: `sassywares-general`, `sassywares-general-2`, etc.
- Scoped IDs start with `pinkshift-`. Physical `auto` and IDs starting with `provider-` receive an extra `provider-` after that prefix (for example, `pinkshift-provider-auto`). If the result matches a previous scoped ID for a provider seen in the catalog, new registrations gain a leading `provider-` (for example, `provider-pinkshift-deepseek`). If the conflict appears later, the existing row keeps its ID until it is removed. Enrollment and project restrictions always use physical provider IDs.

## Compaction and recovery (Pi 1.11.0 and 1.12.0)

Pi’s native threshold is `contextTokens > contextWindow - reserveTokens` (default reserve 16,384). For virtual models Pi uses the responding model’s limits when checking a completed turn. It can check the next routed model’s limits only **after** the router returns. Pinkshift must first admit the request: `input + max(16,384, model.maxTokens, ceil(input × 0.2)) < model.contextWindow`. Some Pi transports clamp output, but custom streams and provider compatibility flags need not enforce that clamp. Never assume an oversized route will compact or be clamped before dispatch.

With auto-compaction enabled, `src/context.ts` uses Pi’s public `turn_end` boundary after a successful Auto response. It tests one more working allowance (Pi’s reserve, bounded to 1–16,384 tokens), recomputing 20% headroom at that projected size. Equality is already unsafe for routing, even if Pi’s threshold has not fired. An earlier native threshold already crossed by the response stays with Pi while the request still fits. Pinkshift uses Pi’s in-memory settings resolver for the **selected** model ID (the virtual entry), including validation of ordinary and override values, without changing settings. It keeps at least `keepRecentTokens` (default 20,000) and the last assistant/tool exchange. An uncuttable tail, pending messages or other boundary drafts can prevent a checkpoint.

The checkpoint uses Pi’s `generateSummaryWithUsage` on the same physical model, rechecking permissions, authentication and fit of the serialized summary prompt. It returns a `compaction` entry, not a continuation request. This is a boundary draft, not a native `session_before_compact` event. Calling `ctx.compact()` here would abort the active run. Only a normal, nonempty completion is eligible. Pinkshift previews the checkpoint with Pi’s in-memory session manager, including the system message, summary wrappers and retained tail. The projected estimate must shrink and fit. The next natural request routes again against the new projection; measurements from before a checkpoint or context edit no longer count. Summary failure preserves the original context. If it still cannot fit, routing stops.

Pi counts reported usage on the accepted draft. For discarded results, Pinkshift records valid provider-reported usage separately with `appendUsage`. A request may still incur charges if the stream throws or supplies no usable usage; Pinkshift cannot reconstruct those costs. Pi also lets later boundary handlers replace a draft before commit, so draft accounting depends on that commit.

Pinkshift cancels threshold compaction for its selected Auto model before a run or after an error turn, where the incoming request or a successful route cannot be assumed. If Pinkshift already attempted a summary, it cancels a duplicate native threshold attempt for that same selected model and unchanged turn boundary. Other in-run threshold checks, manual `/compact`, overflow recovery, and physical model selections are not cancelled by this guard. Pi can compact between tool turns and can attempt one compact-and-retry for a provider context overflow or early length response. A failed or cancelled recovery does not schedule that internal retry. Separate Pi transient retries have their own settings (default agent maximum 3, provider maximum 0); Pi decides whether to retry and controls backoff. Pinkshift limits Auto retry routing to three attempts per consecutive failure sequence, even if Pi's limit is higher. On the second or later retry after a recognized transient error, it marks the failed model unhealthy and prefers an eligible alternative when available; this preference resets after a successful turn or when the run settles.

Before every Auto dispatch, Pinkshift rereads permissions and checks authentication, text/image capability, and estimated context plus headroom. It reconsiders an eligible previous route on user turns and normally keeps the eligible failed route on retry. It never requests compaction to make a switch possible. For recognized transient failures, the unhealthy-model preference can switch the route on the second or later retry. During a tool-bearing turn, Pinkshift does not switch models; if the failed model is no longer eligible, routing stops. Estimates are not a guarantee against provider overflow. If nothing fits, routing reports estimated input, headroom and model capacity separately from authentication or modality failures. A failed route or oversized new prompt does not trigger a Pinkshift summary, unsafe dispatch or replay of completed tools. When a permitted summary model is available, the user may explicitly run Pi `/compact` and then deliberately retry; compaction alone does not resume the failed request. If a summary is unavailable, select a suitable model/provider instead. A fresh Auto route checks eligibility and fit again, and can still fail if the summary or retained tail is too large. Summary requests can themselves fail; inspect Pi's error rather than assuming recovery succeeded. Physical selections bypass Pinkshift's routing restrictions and fit checks.

The offline SDK regressions in `tests/p1-sdk.test.ts` exercise the 500,000-token window / 128,000-token output case: usage 372,017 plus a 209-token tool result crosses the strict limit before Pi’s 483,616 threshold. Expect one checkpoint and one natural continuation, with the tool executed once. With auto-compaction disabled, summary failure or an uncuttable tail, expect a safe stop instead. These tests do not establish live-provider behavior.

## Manual QA: provider Auto, recovery and physical-model preservation

Run the fake-catalog SDK tests with `PI_OFFLINE=1 timeout 120 bun test tests/p1-sdk.test.ts` after installing dependencies. They use disposable directories, an in-memory session and fake credentials, without paid inference. Create the scratch parent first if needed: `mkdir -p /tmp/sassywares/scratch`. The tests cover only part of the checks below; they do not establish that every manual QA item passes. Do not substitute a live provider for the fake catalog. Run remaining checks against a supported Pi version in disposable working and agent directories; do not use or modify your real settings, credentials or session history. Record the Pi version, fixture output and pass/fail for each check.

### P1-Q1 — context-safe dispatch

1. In the disposable fake catalog, configure eligible physical models with 272K and 1M context windows under one provider. Select the named Pinkshift entry for that provider. Instrument physical requests and compaction/summary attempts.
2. Replay the 272K → 1M → 272K scenario with approximately 450K tokens of retained context, including the working headroom used by the fixture. Confirm that the request dispatches to the 1M model, no summary occurs and no request reaches the 272K target.
3. Repeat with Pi compaction disabled. Expect the same 1M dispatch, no summary and no smaller-model request.
4. Exercise a no-fit case. Confirm that it stops with an actionable explanation, without an automatic summary or oversized dispatch. Explicitly compact or select a suitable model/provider, then deliberately retry; confirm Auto checks fit and permissions again before dispatch.

### P3-Q2 — explicit no-fit recovery

In a disposable fake catalog, retain approximately 450K tokens and remove the 1M target, leaving the 272K target. Confirm the stop gives actionable guidance and causes no automatic summary or physical dispatch, with compaction enabled and disabled. When a permitted summary path is available, explicitly run Pi `/compact`: confirm it does not resume the failed request. Deliberately retry and inspect the actual routed payload estimate and headroom; dispatch is allowed only if permissions, capabilities and fit still pass. Repeat with an oversized retained tail and with a failed summary: neither may cause an unsafe dispatch. With compaction disabled, the no-fit case must make zero summary requests. Summary availability depends on Pi and the selected permitted model; do not assume `/compact` can succeed.

### P1-Q2 — opt-in installation

1. In a fresh disposable setup, select a physical model and capture the settings, enrollment state and fake request counters. Load the checkout with `-e` and reload without selecting Auto.
2. Confirm that `/model` offers one `pinkshift [sassywares]` and one scoped choice per configured, available provider, with no startup prompt, settings change, enrollment or extra inference. Send a test message and confirm the physical model still answers.
3. Select a provider’s named Pinkshift entry explicitly and confirm subsequent dispatch is through an eligible physical model of that provider. Verify the request and summary logs rather than relying only on the selected model label.
