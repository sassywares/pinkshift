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
- **Routing:** See [catalog evidence, switching rules and refresh trust](docs/catalog.md) and the [synthetic benchmark](docs/p4-synthetic-benchmark.md) for test and build commands, estimates and limits. Classifier output allowances are estimates: the typed SDK exposes no output-token cap. A timeout does not establish cancellation or zero cost.
- **Companions:** See [delegation contracts and offline check](docs/delegation-integration.md) and [Usage footer events](docs/delegation-integration.md#usage-footer-contract). Test publication and rendering separately.

## Release Pinkshift

Update `package.json`, the independent version in `scripts/verify-package.mjs` and [release notes](CHANGELOG.md) together. Finish documentation and plan close-out, review the PR, then merge **with history intact** into `main`. Confirm `sassywares/pinkshift` is public before publishing. Record the reviewed commit SHA. Release only `@sassywares/pinkshift`.

### First publication: 0.1.0

Use a clean checkout at that exact public `main` tip, Node 24, npm ≥11.5.1 and Bun. An authorized maintainer must publish interactively. **Do not dispatch Actions for this version.** A scoped registry can override `--registry`. In the same shell and checkout, require `@sassywares:registry` to be unset or point to public npm before querying, authenticating or publishing. Keep shell tracing off and never share npm configuration or credentials.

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

Proceed only on a confirmed missing version, not a configuration, authentication or network error.

```sh
bun install --frozen-lockfile --ignore-scripts
(umask 077 && mkdir -p /tmp/sassywares/scratch)
PI_OFFLINE=1 timeout 300 bun test
release=$(mktemp -d /tmp/sassywares/scratch/release.XXXXXXXX)
PI_OFFLINE=1 timeout 120 node scripts/verify-package.mjs --output "$release/pinkshift.tgz"
```

Stop on any failure. Save the printed `sha512-…` integrity. `--output` requires a new `.tgz` under `/tmp/sassywares/scratch` with existing, owned, non-symlink parents that aren’t group- or world-writable. Without it, the verifier deletes the archive. Authenticate with `check_registry && npm login --registry=https://registry.npmjs.org/` and confirm the account with `check_registry && npm whoami --registry=https://registry.npmjs.org/`. Immediately before publishing, recheck that anonymous [public main](https://api.github.com/repos/sassywares/pinkshift/git/ref/heads/main) still names `git rev-parse HEAD` and that the version is absent. Publish **that file**, not the directory; complete npm’s authentication challenge:

```sh
check_registry && npm publish "$release/pinkshift.tgz" --ignore-scripts --access public --registry=https://registry.npmjs.org/
```

### Subsequent stable versions

1. Protect `main` and create a GitHub environment named `npm`, restricted to `main` with required release reviewers. Review changes to `.github/workflows/publish.yml` and the verifier as release-critical code.
2. When the next version is ready, open the npm package’s **Settings → Trusted Publisher → GitHub Actions**. Enter owner `sassywares`, repository `pinkshift`, workflow filename `publish.yml` (no path) and environment `npm`. Explicitly allow **`npm publish`**; staging alone isn’t enough. Dist-tag management is not needed. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/) requires the first successful use within two days of setup. Recreate expired or incorrect connections. Do not add npm tokens or repository secrets.
3. In **Actions → Publish Pinkshift → Run workflow**, choose `main` and enter the exact new stable version, e.g. `0.1.1`, without `v`. Pushes, tags and GitHub releases do not publish. Before approving the environment, check the SHA, version, tests and printed integrity. The separate GitHub-hosted OIDC job checks those bytes, npm’s published versions and the current public `main` tip, then publishes without installing dependencies or executing package scripts.

### Finish or recover

After npm succeeds, create the GitHub release (`v0.1.0` for the first release) at the recorded SHA using that version’s changelog entry. Independently check `npm view @sassywares/pinkshift@0.1.0 name version dist.integrity dist.tarball --registry=https://registry.npmjs.org/` (substitute the released version). Compare integrity with the verifier log, check provenance for OIDC releases, and test `pi install npm:@sassywares/pinkshift@0.1.0` in a disposable Pi setup. Confirm [the raw catalog](https://raw.githubusercontent.com/sassywares/pinkshift/main/catalog/v1.json) returns anonymous HTTPS 200 without redirects and matches `catalog/v1.json` on public `main` byte for byte.

If publication fails or times out, check the registry before doing anything else. If the version exists with matching integrity, finish only missing release or verification steps. Never republish it. If bytes differ, stop and investigate; fixes require a new version. If absence is confirmed, correct the failure, recheck `main` and restart verification (a fresh dispatch for Actions). Don’t bypass failed OIDC checks with a token.

## Enrollment and selection

`/pinkshift` and `/pinkshift enroll` require the interactive terminal. With no available choices, the command leaves enrollment unchanged. Simultaneous saves and edits based on stale data are rejected; reopen the dialog to try again. Unavailable providers remain enrolled but hidden. Deleting a disconnected provider’s physical ID from the `providers` array removes it without reconnecting.

## Model picker and migration

In Pi 1.11, Pinkshift uses the same ID and name so `/model` shows just the ID and provider badge. In the **all** view, look for these rows:

| Picker row | Selection ID |
| --- | --- |
| `pinkshift-auto [pinkshift]` | `pinkshift/pinkshift-auto` |
| `pinkshift-anthropic [pinkshift]` | `pinkshift/pinkshift-anthropic` |
| `pinkshift-deepseek [pinkshift]` | `pinkshift/pinkshift-deepseek` |
| `pinkshift-openai-codex [pinkshift]` | `pinkshift/pinkshift-openai-codex` |

Only the general row is unconditional. Each scoped row requires a configured provider with an available physical chat model in Pi’s snapshot, not merely a catalog listing. After changing credentials, open `/pinkshift` (Esc leaves enrollment unchanged) or reload to refresh the group. Pinkshift also checks on session start and model selection; Pi exposes no login/logout event. General is registered first, but Pi prioritizes the current and default models, and search and scoped views can reorder or filter rows.

**Upgrading:** Restart Pi and reselect the intended row in `/model`. Replace `pinkshift/general` with `pinkshift/pinkshift-auto` and scoped IDs such as `pinkshift/deepseek` with `pinkshift/pinkshift-deepseek`. Update saved defaults, scoped lists and host configuration yourself. There are no aliases or automatic settings edits. Public entries register at session start, so startup may fall back to a physical model.

Migrate by **scope**, not by prefix alone. Older `<physical-provider>/pinkshift-auto` entries were scoped to that provider, even if the provider was called `pinkshift`. A previous `pinkshift/pinkshift-deepseek` could have meant the literal provider `pinkshift-deepseek`, now `pinkshift/pinkshift-pinkshift-deepseek`. Review saved selections even if the ID still resolves: Pinkshift cannot detect providers removed before startup.

- If the `pinkshift` namespace is occupied, use the badge shown for the whole group: `pinkshift-general`, `pinkshift-general-2`, etc.
- Scoped IDs start with `pinkshift-`. Physical `auto` and IDs starting with `provider-` receive an extra `provider-` after that prefix (for example, `pinkshift-provider-auto`). If the result matches a previous scoped ID for a provider seen in the catalog, new registrations gain a leading `provider-` (for example, `provider-pinkshift-deepseek`). If the conflict appears later, the existing row keeps its ID until it is removed. Enrollment and project restrictions always use physical provider IDs.

## Compaction and recovery (Pi 1.11.0)

Pinkshift does not set an adaptive Pi compaction threshold or change Pi settings. Pi's public virtual-model API routes each request to a physical model; context checks use the latest responding physical model's limits (or declared virtual limits before a response), then the routed model's limits. Pi's threshold is `contextTokens > contextWindow - reserveTokens` (default reserve 16,384); `compaction.enabled`, `reserveTokens`, `keepRecentTokens`, and per-model overrides remain Pi settings. Threshold compaction after routing retains that route, so compaction alone does not guarantee a downshift. Pi retains a recent tail (20,000 tokens by default); a summary plus retained messages can still be too large.

Pinkshift cancels threshold compaction for its selected Auto model before a run or after an error turn, where the incoming request or a successful route cannot be assumed. Ordinary in-run threshold checks, manual `/compact`, overflow recovery, and physical model selections are not cancelled by this guard. Pi can compact between tool turns and can attempt one compact-and-retry for a provider context overflow or early length response. A failed or cancelled recovery does not schedule that internal retry. Separate Pi transient retries have their own settings (default agent maximum 3, provider maximum 0); Pi decides whether to retry and controls backoff. Pinkshift limits Auto retry routing to three attempts per consecutive failure sequence, even if Pi's limit is higher. On the second or later retry after a recognized transient error, it marks the failed model unhealthy and prefers an eligible alternative when available; this preference resets after a successful turn or when the run settles.

Before every Auto dispatch, Pinkshift rereads permissions and checks authentication, text/image capability, and estimated context plus headroom. It reconsiders an eligible previous route on user turns and normally keeps the eligible failed route on retry. It never requests compaction to make a switch possible. For recognized transient failures, the unhealthy-model preference can switch the route on the second or later retry. During a tool-bearing turn, Pinkshift does not switch models; if the failed model is no longer eligible, routing stops. Estimates are not a guarantee against provider overflow. If nothing fits, routing stops with guidance: it does not automatically summarize, dispatch an oversized request, or replay completed tool actions. When a permitted summary model is available, the user may explicitly run Pi `/compact` and then deliberately retry; compaction alone does not resume the failed request. If a summary is unavailable, select a suitable model/provider instead. A fresh Auto route checks eligibility and fit again, and can still fail if the summary or retained tail is too large. Summary requests can themselves fail; inspect Pi's error rather than assuming recovery succeeded. Physical selections bypass Pinkshift's routing restrictions and fit checks.

These behaviors describe the public Pi integration, not a guarantee of adaptive downshifting or a replacement for Pi's own compaction and retry controls. The fake SDK tests do not establish all tool-continuation, summary-failure, or live-provider behavior.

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
2. Confirm that `/model` offers one `pinkshift-auto` and one scoped choice per configured, available provider, with no startup prompt, settings change, enrollment or extra inference. Send a test message and confirm the physical model still answers.
3. Select a provider’s named Pinkshift entry explicitly and confirm subsequent dispatch is through an eligible physical model of that provider. Verify the request and summary logs rather than relying only on the selected model label.
