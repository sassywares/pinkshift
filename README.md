# pinkshift

Intelligent model routing for Pi. `pinkshift-auto` routes only among explicitly enrolled providers. A scoped choice such as `pinkshift-anthropic` stays with that provider. Manual physical model selections bypass the router.

## Clean install

These steps load the extension from a trusted checkout; they are not an npm package installation.

1. Install Pi 1.11.0 and configure credentials for the provider you intend to use. Install [Bun](https://bun.sh/) and run `bun install --frozen-lockfile` from the checkout to install the matching development dependencies.
2. From the checkout, start Pi with the extension explicitly loaded:

   ```sh
   pi -e ./src/index.ts
   ```

   Alternatively, place the extension in a [Pi extension discovery location](https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/extensions.md#extension-locations) and reload Pi. Project-local extensions require project trust. Extensions run with your full system permissions; install only trusted code.
3. Keep your physical model selected until you want routing. For one provider, search `/model` for `pinkshift` and select its scoped entry, such as `pinkshift-openai-codex [pinkshift]`. This does not require enrollment. Optional project restrictions in `.pi/pinkshift.json` can restrict providers; manual physical selections are not subject to those restrictions.

4. For cross-provider routing, run `/pinkshift` or `/pinkshift enroll` in Pi’s interactive terminal. The checklist shows only configured providers with an available physical chat model. Use **↑/↓** to move, **Space** to check or uncheck providers, **Enter** to save once, or **Esc** to discard edits. Then select `pinkshift-auto [pinkshift]` in `/model`.

   If enrollment changed in another dialog, reopen `/pinkshift` before saving; simultaneous saves are rejected rather than overwriting each other. Enrollment persists in `pinkshift/config.json` under Pi's resolved agent directory (`~/.pi/agent` by default, or `--agent-dir` / `PI_CODING_AGENT_DIR`). Disconnected providers stay enrolled but hidden; to remove one, uncheck it after reconnecting or delete its ID from the file’s `{"providers":["provider-id"]}` list. If no providers are available, the command leaves enrollment unchanged. An absent or empty enrollment permits no general Auto requests; authenticated providers are not enrolled automatically.
5. Optionally add `.pi/pinkshift.json` in the project, for example `{"providers":["provider-id"]}`. It can only narrow general enrollment and also restricts provider-specific Auto. An empty array denies all Auto providers; omitting the file or `providers` leaves them unrestricted. Invalid configuration fails closed. Authentication and model eligibility are checked at dispatch.

Routing is quiet. After an Auto route, ask about the latest decision:

- `/pinkshift explain` shows the physical model and provider, effective thinking, task, why Auto stayed or switched, any quality uncertainty, context use, candidate counts and estimated classifier overhead.
- `/pinkshift explain full` adds capability evidence, continuity and any workload signal, context reserve, eligible models by provider, individual exclusions and classifier details.

Classifier calls and costs are cumulative in this process as of the decision, not the cost of that turn or the shared budget balance. The full view separates estimates from reported costs. Use `/pinkshift` or `/pinkshift enroll` to manage enrollment at any time.

Auto checks every new user message, including follow-ups. With all eleven Pi 1.11 Codex entries eligible and no ratings, “Hello!” selects GPT-6 Luna. Investigating a payment race with crash recovery and a deterministic concurrency test switches immediately to GPT-6.3 Astra. “Summarize that” stays on Astra. A complex label alone does not trigger that upgrade: the request must show a specific shortfall and an eligible model must meet the target.

Otherwise Auto looks for sustained changes in recent work on this branch. It moves to a cheaper match only for sustained routine work with meaningful savings even after cache loss and enough room for context growth. Missing evidence favors continuity; a fresh route without a proven match uses the best eligible fallback. `/pinkshift explain` gives the reason for staying or switching and any quality uncertainty. See [the switching rules and their limits](docs/catalog.md#when-auto-switches).

**Catalog network access:** Keep `catalog/v1.json` alongside `src/`. Eligible unpinned Auto routes trigger a background check of [one catalog URL](https://raw.githubusercontent.com/sassywares/pinkshift/main/catalog/v1.json) on the root host, normally at most daily. Idle hosts never poll. No prompts, provider details, credentials or history go with this request. Set `PI_OFFLINE=1` or use `pi --offline` for bundle/cache only. The live catalog is not yet published; failed checks leave the current catalog in use. See [catalog evidence, trust and publication](docs/catalog.md).

After a Pinkshift response finishes, use `/pinkshift feedback good` or `/pinkshift feedback bad` to rate it once before starting another run. Ratings are stored locally for the model that answered. If saving fails, retry the command.

Ambiguous assessments may use a classifier within the permitted provider scope, using estimated-cost admission and shared tree limits; unavailable admission falls back locally. Those limits constrain admissions, not provider invoices. The typed classifier SDK exposes no output-token cap, so the output allowance is an estimate rather than an enforced limit. Timeouts do not prove cancellation or zero billing. See [delegation integration](docs/delegation-integration.md) and the [synthetic benchmark](docs/p4-synthetic-benchmark.md) for current limitations.

With the compatible Sassy Pi Extensions **subagent** tool, a selected Pinkshift model also routes unpinned workers. Each worker loads this same extension (including a temporary `-e` load), shares the classifier budget, and chooses its own physical model and thinking within the allowed provider scope. Exact physical pins and selected profiles must be in scope and pass the same input, authentication, context and retry checks. They never switch to an alternative model. If a pin omits thinking, the child uses Pi’s override for that physical model before its default. Check the individual result or worker monitor for the model that answered. A manual parent keeps ordinary inheritance. See [delegation integration](docs/delegation-integration.md) for startup safeguards and the offline check.

With a compatible Sassy Pi Extensions **Usage** footer, a general route shows `pinkshift (openai-codex/gpt-6.3-astra) • high` and a provider-scoped route shows `pinkshift/deepseek (deepseek-flash) • medium`, for example. Usage replaces only the model label. Pinkshift never installs a footer and works without Usage.

Pinkshift emits `pinkshift:selection` on Pi’s event bus with `{ scope, virtualProvider, virtualModel, provider, model, thinkingLevel }`. `scope` is `"general"` or `"provider"`; `virtualProvider` and `virtualModel` identify the registered picker entry, including any collision escapes. `provider` and `model` identify the physical target; `thinkingLevel` is the effective clamped level. Model or thinking changes, tree navigation, session start and shutdown clear the explanation and emit `null` if a route was active. A pending route cannot restore the cleared selection. Manual selection returns to the standard label.

Use matching versions for routed labels: current Usage ignores older three-field payloads. Pinkshift’s `tests/p5-integration.test.ts` checks publication and resets; the companion’s `tests/usage.test.ts` checks rendering with fixture events. Neither test runs a live Pi session.

Loading Pinkshift does not change the selected model, Pi settings, enrollment or spending behavior. Ordinary Pi compaction remains separate from router-induced compaction. To remove Pinkshift, stop loading the extension and remove its checkout or discovery entry; optionally delete the `pinkshift` directory under the agent directory and project `.pi/pinkshift.json`. Pinkshift does not modify Pi settings or credentials.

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

## P1 manual test procedure: provider Auto and physical-model preservation

Run the existing fake-catalog SDK tests with `PI_OFFLINE=1 bun test tests/p1-sdk.test.ts` after installing dependencies. They use disposable directories, an in-memory session and fake credentials, without paid inference. Create the scratch parent first if needed: `mkdir -p /tmp/sassywares/scratch`. The tests cover only part of the checks below; they do not establish that every manual QA item passes. Do not substitute a live provider for the fake catalog. Run remaining checks against a supported Pi version in disposable working and agent directories; do not use or modify your real settings, credentials or session history. Record the Pi version, fixture output and pass/fail for each check.

### P1-Q1 — context-safe dispatch

1. In the disposable fake catalog, configure eligible physical models with 272K and 1M context windows under one provider. Select the named Pinkshift entry for that provider. Instrument physical requests and compaction/summary attempts.
2. Replay the 272K → 1M → 272K scenario with approximately 450K tokens of retained context, including the working headroom used by the fixture. Confirm that the request dispatches to the 1M model, no summary occurs and no request reaches the 272K target.
3. Repeat with Pi compaction disabled. Expect the same 1M dispatch, no summary and no smaller-model request.
4. Exercise a no-fit case. Confirm that it stops with an actionable explanation, without an automatic summary or oversized dispatch. Explicitly compact or select a suitable model/provider, then deliberately retry; confirm Auto checks fit and permissions again before dispatch.

### P3-Q2 — explicit no-fit recovery

In a disposable fake catalog, retain approximately 450K tokens and remove the 1M target, leaving the 272K target. Confirm the stop gives actionable guidance and causes no automatic summary or physical dispatch, with compaction enabled and disabled. When a permitted summary path is available, explicitly run Pi `/compact`: confirm it does not resume the failed request. Deliberately retry and inspect the actual routed payload estimate and headroom; dispatch is allowed only if permissions, capabilities and fit still pass. Repeat with an oversized retained tail and with a failed summary: neither may cause an unsafe dispatch. With compaction disabled, the no-fit case must make zero summary requests. Summary availability depends on Pi and the selected permitted model; do not assume `/compact` can succeed.

### P1-Q2 — opt-in installation

1. In a fresh disposable setup, select a physical model and capture the settings, enrollment state and fake request counters. Install and reload Pinkshift without selecting Auto.
2. Confirm that `/model` offers one `pinkshift-auto` and one scoped choice per configured, available provider, with no startup prompt, settings change, enrollment or extra inference. Send a test message and confirm the physical model still answers.
3. Select a provider’s named Pinkshift entry explicitly and confirm subsequent dispatch is through an eligible physical model of that provider. Verify the request and summary logs rather than relying only on the selected model label.
