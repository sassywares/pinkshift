---
type: feat
status: active
created: 2026-12-28
updated: 2026-12-29
---

# Model router and adaptive compaction

## Intent

Investigate how a single Auto selection could choose models for the main orchestrator and subagents while reducing manual per-model compaction tuning. Compare existing Pi extensions and consider both provider-specific and cross-provider use.

## Decisions

- D1: Treat routing and compaction as a joint problem for both the orchestrator and subagents (user-directed).
- D2: Prioritize quality while considering subscription capacity, cost, and speed together. Do not ask users to choose an optimization strategy (user-directed).
- D3: Use hybrid model intelligence: ship initial capability knowledge, discover models automatically, and refine estimates using local outcomes. The router should work without prior runs (user selected C over curated-only or discovery-only).

- D4: Offer provider-specific Auto for each configured provider. Selecting it limits automatic routing to that provider and does not require enrollment in general Auto. General Auto routes only among providers the user explicitly enrolls; configuring or authenticating a provider does not enroll it (user-directed refinement of C). In the general Pinkshift picker, “configured” means explicitly checked in /pinkshift and still available in Pi, never all authenticated providers (R05).

- D5: General Auto uses global user enrollment. A project may restrict that set but never expand it. Without project restrictions the global set applies; with restrictions only the intersection is eligible (user selected C).

- D6: Under Auto, unpinned subagents inherit the orchestrator’s permitted provider scope, not its physical model or thinking level. Each routes independently within that scope. Honor explicit pins and profiles within scope; reject conflicts clearly rather than bypassing restrictions or silently substituting a model. Preserve existing inheritance when the orchestrator selects a physical model (user selected C).

- D7: Project provider restrictions apply to both general and provider-specific Auto. Provider-specific Auto still requires no general enrollment, but cannot bypass a project restriction. Leave manual physical model selection outside router enforcement (user selected B).

- D8: Permit router-induced compaction only when no eligible model with the capabilities required for the task can continue without it, for example after provider exhaustion. Never trigger compaction solely to switch for lower cost, speed or speculative quality gains. This does not restrict ordinary Pi compaction (user selected B).

- D9: Investigate adaptive thresholds for natural compaction under Auto based on physical capacity, effective reasoning quality, task characteristics, cache economics and observed performance. Respect explicit user overrides and Pi’s global compaction controls. Verify feasibility against Pi’s public APIs; D8 still governs compaction induced by a switch (user selected C).

- D10: Allow inexpensive, focused AI assistance for routing alongside built-in capability knowledge and local evidence. The router must make useful choices on a fresh install and keep cumulative overhead low across the orchestrator and all subagents. Do not require zero inference or treat the illustrative one to three calls as a fixed limit (user-directed).

- D11: Use hybrid classification. Resolve straightforward decisions locally; when inference is warranted, prefer a suitable specialized classifier, with inexpensive general-purpose models as an alternative. Enforce the same provider permissions as execution, require no separate classifier configuration or subscription, and support local-only operation when neither is available (user selected C).

- D12: Use adaptive classification context. Start with the latest message or task brief and reuse applicable task assessments. Include only bounded, relevant context when needed to resolve ambiguity; do not send the entire session by default. Investigate a compact task fingerprint for related turns (user selected C).

- D13: Use one adaptive classification budget across the orchestrator and all descendants (R02, user confirmed A). Scale with workload, not agent count; derive numeric limits from benchmarks. Enforce hard call and shared admission limits, bounded input, a caller deadline and no automatic classifier retries. Request an output limit where supported. Atomically reserve conservative estimated expenditure before dispatch; reconcile reported usage and account for overruns before further admission. Retain reservations when usage is unknown. Separate estimates from reported charges: provider billing may exceed reservations even after cancellation. Fall back locally without interrupting execution when exhausted or unable to admit safely.

- D14: Use bounded, failure-aware recovery. Retry transient faults, temporarily deprioritize unhealthy routes, and fail over or escalate only when justified. Respect provider scope, pins and context constraints; fall back to local decisions on classifier failure. Prevent retry loops and duplicate tool side effects (user selected C).

- D15: Restrict historical investigation to local aggregate metadata, not task briefs, prompts, message bodies, tool payloads, errors or credentials. Compare public router implementations and inspect Pi’s installed runtime without changing the checkout, settings or model assignments (user selected B).

- D16: Name the independent Pi model router Pinkshift. Focus this project on building the router; keep language and identity notes separate and lightweight (user-directed). Repository ownership was settled in D17; publish `@sassywares/pinkshift@0.1.0` publicly under MIT, with public GitHub source after disclosure review. (R14, user confirmed)

- D17: Continue planning and building in the independent `sassywares/pinkshift` repository (user confirmed). Keep the Sassywares brand handoff separate from the router. The existing `sassy-pi-extensions` repository remains a reference, not the implementation destination.

- D18: Explicit no-fit recovery (R01, user confirmed A). If no suitable permitted model fits, stop with an actionable explanation. Pinkshift initiates no summary and sends no oversized request. The user may explicitly compact when available and deliberately retry. Re-evaluate permissions, capabilities, input and working headroom on the rebuilt request. Never automatically replay a turn or completed tool action. Preserve ordinary Pi compaction and user controls. Defer transparent automatic no-fit recovery until public APIs support it.

- D19: Pinkshift owns `pinkshift/config.json` and `pinkshift/learning.db` under Pi’s resolved agent directory (default `~/.pi/agent/`). `/pinkshift` manages global enrollment interactively; users may also edit the JSON. Optional `.pi/pinkshift.json` restricts the project. Both configs use a `providers` array. General Auto intersects enrollment with project restrictions; provider-specific Auto needs no enrollment but respects project restrictions. Do not depend on `.sassywares/config.yaml` or write Pi’s `settings.json` (user confirmed).

- D20: Keep routine routing quiet. Lead with the route and reason in a compact `/pinkshift explain` summary, with quality uncertainty, context fit, candidate counts and classifier overhead. Offer grouped diagnostics via `/pinkshift explain full`, including evidence, continuity, context, candidates by provider, individual exclusions and classifier details. Use readable, aligned labels and Pi theme colors. (R13) In the compatible Usage footer show `pinkshift (provider/model) • thinking` for general and `pinkshift/provider (model) • thinking` for provider-specific selection. Use the actual physical route, effective level, literal spaces and bullet shown. The sassy-pi-extensions Usage integration is authorized (R06).

- D21: Pinkshift exposes structured routing information and never takes footer ownership. A compatible Usage extension renders D20's integrated label. Without Usage, leave Pi’s native rendering intact; do not require or install a companion extension (user selected B).

- D22: Pinkshift is opt-in. Register Auto models without changing the current model, default provider, spending behavior or existing configuration. No first-run prompt or automatic enrollment. Routing begins only when the user selects Auto (user selected A).

- D23: Use task-specific capability evidence for each provider/model, combining a curated baseline, verified external benchmarks and local outcomes. Never infer quality solely from price, version or reasoning support. Among eligible models, meet task quality requirements first, then weigh cost, speed and subscription capacity. If no model is proven to qualify, choose the best eligible candidate quietly and explain uncertainty in `/pinkshift explain`; permissions, pins, compatibility and safe fit remain mandatory. Bundle the catalog and periodically check for verified updates in the background. Never wait on a download to route. Cache the last known good version and request the same catalog for everyone without sending prompts, provider configuration, credentials or usage history. (R11, user confirmed)

- D24: Reassess each new user message against the recent workload, task continuity, capability evidence, cache economics and context growth. Do not switch merely for one spike or dip, a marginal score difference or a fixed number of turns. Switch deliberately for a meaningful workload change. Upgrade immediately when task-specific evidence establishes a shortfall and an eligible alternative meets the requirement. Preserve explicit pins, eligible tool continuations and hard routing safeguards. Never force compaction to switch. (R12, user confirmed)

## Constraints

- Evaluate frequently, switch sparingly. Account for context growth after moving to a larger window before routing back to a smaller one. Compaction is acceptable, but switch frequency alone does not protect context continuity (user-directed, 272K → 1M → 272K example).

- Keep the router lightweight even at a million historical runs. Project-aware local learning must not make token consumption grow with accumulated history (user concern before confirming persistence design).

- Pi 1.11.0 feasibility evidence: in isolated SDK tests the physical window and selected virtual reserve were combined; a completed compaction could retain an estimated 349,116 tokens before a 272K dispatch. A failed summary did not stop that dispatch. Route errors also triggered a summary with an unspecified virtual window unless a targeted threshold hook cancelled it. See installed dist/core/agent-session.js:520–523, 582–586, 2581–2597, 2696–2698 and the 2026-12-28 synthetic experiment. Treat estimates as estimates and test on supported versions.

## Deferred

- F1: Defer the wider Sassywares brand system, logo, reusable template and splitting other extensions. None blocks Pinkshift (user-directed).

## Assumptions

## Phase tracking

| Phase | Goal | Status |
|-------|------|--------|
| P1 | Route safely under provider-specific Auto | Done |
| P2 | Enroll providers for general Auto | Done |
| P3 | Recover without losing context | Done |
| P4 | Classify selectively and learn locally | Done |
| P5 | Coordinate delegated work | Done |

## Phases

### P1 — Route safely under provider-specific Auto

**Goal:** Select a configured provider’s Auto in Pi and make a context-safe physical dispatch using local capability information.

**Why this slice:** Prove the smallest independent path from selection through dispatch without paid classification, historical data, or any other extension.

**Review:** logic

**Work (vertical):**
- Register through Pi’s public extension API; filter for permitted provider, authentication, physical model, input, and context eligibility before ranking. Respect project restrictions. Keep manual model choices intact. Include disposable SDK fixtures, a clean-install guide and a named test procedure.

**Done when:** The 272K → 1M → 272K fixture avoids a premature downshift and the no-fit behavior matches the confirmed policy. A physical selection is unaffected. Group Pinkshift models where Pi permits. Use matching IDs and names `pinkshift-auto` and `pinkshift-<provider>` so the native provider badge is the only suffix. Exclude unconfigured providers, preserve scoped and general permissions, physical selections, collision safety and footer labels. (R08) Verify the public Pi package includes the router and bundled catalog, declares the host peers and license, and loads from a clean local tarball installation before publishing. Verify the public package again after delivery. (R14) The public README leads with installation and a scoped first run, explains routing and recovery across P1–P5, and links to development and QA instructions. (R15) Include release notes and GitHub Actions automation for publishing verified Pinkshift packages, independently of the companion. (R16) Use the vendored Sassywares release script after merging to main: bump for consumer changes, tag, then publish the verified artifact with OIDC on version tags. Skip an existing npm version and preserve manual bootstrap. (R17)

#### QA — P1 (Manual)

| ID | Check | Mode | Status | Notes |
|---|---|---|---|---|
| P1-Q1 | In the documented fake catalog select provider Auto and replay the 450K case. Confirm the 1M model stays selected for dispatch, no summary occurs and no request reaches the smaller provider target. Repeat with compaction disabled. | Manual | Done | User confirmed: “all checks passed” (2026-12-29). |
| P1-Q2 | Start with a physical model selected. Install and reload Pinkshift in the disposable setup. Verify Auto appears as a choice without a prompt, altered settings, enrollment or extra inference. The physical model must still answer until Auto is selected. | Manual | Done | User confirmed: “all checks passed” (2026-12-29). |

### P2 — Enroll providers for general Auto

**Goal:** Offer a cross-provider Auto that can never broaden enrollment.

**Why this slice:** Make cross-provider selection useful while retaining the boundaries of provider-specific Auto.

**Review:** logic

**Work (vertical):**
- Keep user enrollment separate from project restrictions. Intersect permissions before model or classifier selection. Handle empty enrollment, revoked authorization and explicit provider selections. Include setup and removal instructions.

**Done when:** An empty set makes no external requests. Only globally enrolled and project-permitted providers can receive general Auto requests. Use a persistent configured-provider checklist in /pinkshift: Space toggles without resetting the cursor, Enter saves once and confirms “You’re all set. Let’s get to work.”, and Escape cancels. Preserve conflict checks and disconnected enrollments unless explicitly removed. (R03) Explain in the checklist that enrollment applies only to general Auto, not to the availability of provider-specific models. (R09)

#### QA — P2 (Manual)

| ID | Check | Mode | Status | Notes |
|---|---|---|---|---|
| P2-Q1 | With two fake providers enrolled, restrict the project to one. Confirm general Auto and provider Auto cannot use the excluded one; add a third provider to the project and confirm it is not enrolled. | Manual | Done | User confirmed: “all checks passed” (2026-12-29). |
| P2-Q2 | In a disposable Pi agent directory with no Sassywares config, use `/pinkshift` to enroll a fake provider, restart and confirm the enrollment persists. Cancel a second edit and check that neither enrollment nor Pi settings changed. | Manual | Done | User confirmed: “all checks passed” (2026-12-29). |

### P3 — Recover without losing context

**Goal:** Handle provider failures and context transitions while preserving user settings and task continuity.

**Why this slice:** Establish safe recovery before optimizing selection with additional inference.

**Review:** logic

**Work (vertical):**
- Exercise threshold and overflow behavior, physical vs virtual overrides, summary failure, retained tails, permissions, tool continuation, and retry bounds. Investigate adaptive thresholds within public API limits. Do not infer a successful downshift from a compaction event alone.

**Done when:** The documented recovery path never sends an estimated oversize request to a smaller model or replays completed tool actions. Explicit compaction controls remain effective.

#### QA — P3 (Manual)

| ID | Check | Mode | Status | Notes |
|---|---|---|---|---|
| P3-Q1 | Replay the long- and short-tail fixtures plus a failed summary. Inspect the selected physical model and the dispatched payload estimate after each event. Check that manual compaction is still available. | Manual | Done | User confirmed: “all checks passed” (2026-12-29). |
| P3-Q2 | Remove the large target at 450K. Verify an actionable stop with zero automatic summaries or dispatches. Explicit compaction alone must not resume the request. Verify a deliberate retry dispatches only on fresh fit, and failed, disabled or insufficient recovery never results in unsafe dispatch. Verify zero summary requests in the disabled no-fit case. | Manual | Done | User confirmed: “all checks passed” (2026-12-29). |

### P4 — Classify selectively and learn locally

**Goal:** Improve decisions using bounded, optional classification and project-aware evidence.

**Why this slice:** Measure incremental benefits against the working local-only baseline.

**Review:** logic

**Work (vertical):**
- Implement reusable assessments, a local fallback, scoped provider permissions, aggregate observations and benchmark-derived limits. Separate operational outcomes from validated quality. Measure overhead under cold start and a million synthetic observations.

**Done when:** Routing works without prior data or a classifier. At exhausted budget the session continues locally; prompt size does not grow with historical run count. Accept `/pinkshift feedback good` and `/pinkshift feedback bad` alongside `explain`, replacing the standalone command without changing what can be rated or how ratings are stored. (R10) Demonstrate quality-first selection on a fresh install, best-available fallback when evidence is insufficient, and uninterrupted local routing when catalog updates are unavailable or invalid. (R11) Show in multi-turn tests that isolated spikes and dips preserve continuity, sustained changes can move in both directions, and a demonstrated capability gap can trigger an immediate safe upgrade. (R12) Both explanation views describe the same decision on demand, without changing routing or exposing user content. (R13)

#### QA — P4 (Manual)

| ID | Check | Mode | Status | Notes |
|---|---|---|---|---|
| P4-Q1 | Use the fake classifier in normal, failed and exhausted-budget modes. Compare repeated follow-ups to a new task, then repeat with the large synthetic history. Check the reported inference and storage totals. | Manual | Done | User confirmed: “all checks passed” (2026-12-29). |

### P5 — Coordinate delegated work

**Goal:** Preserve routing scope and a shared classification budget across the full agent tree.

**Why this slice:** Prove independent child choices do not multiply spending or bypass restrictions.

**Review:** logic

**Work (vertical):**
- Test standalone operation and a separate optional subagent integration. Handle scopes, explicit pins/profiles, parallel and background jobs, partial failure and cleanup. Document the integration boundary; do not silently change other repositories.

**Done when:** Children can choose distinct eligible models; conflicting pins are rejected clearly and concurrent descendants cannot each consume the whole pool. In P5-Q1, the aggregate limit applies to admissions, not the provider invoice (R02). Connect the optional sassy-pi-extensions subagent host to Pinkshift. An unpinned Auto child must load the router even for an explicit parent -e load, inherit provider scope and the shared budget, and select its own physical model and thinking level. Respect explicit pins and profiles and leave non-Pinkshift launches unchanged. (R07) Keep the footer and quiet operation unchanged. The compact explanation points to the full view. (R13)

#### QA — P5 (Manual)

| ID | Check | Mode | Status | Notes |
|---|---|---|---|---|
| P5-Q1 | Dispatch twenty synthetic children with a shared limit and an excluded pinned provider. Confirm the aggregate stays within the limit and the conflicting child never dispatches. | Manual | Done | User confirmed: “all checks passed” (2026-12-29). |
| P5-Q2 | Use the Usage footer with fake reasoning routes. Verify `pinkshift (openai-codex/gpt-6.3-astra) • high` for general and `pinkshift/deepseek (deepseek-flash) • medium` for scoped, once each without a routine notification. Check `/pinkshift explain` and verify manual selection restores the standard label. | Manual | Done | User confirmed: “all checks passed” (2026-12-29). |

## Revisions

| R | Date | Class | Target | Summary | Status |
|---|---|---|---|---|---|
| [R01](revisions/R01-explicit-recovery.md) | 2026-12-28 | amend | P3 | Stop safely and require explicit compaction and retry on no-fit | applied |
| [R02](revisions/R02-estimated-spending.md) | 2026-12-28 | amend | P4, P5 | Reserve estimated costs across the agent tree and enforce admission limits | applied |
| [R03](revisions/R03-provider-multiselect.md) | 2026-12-28 | amend | P2 | Select configured providers with Space and save with Enter | applied |
| [R04](revisions/R04-model-picker.md) | 2026-12-28 | amend | P1, P2 | Group distinct Pinkshift model names | applied |
| [R05](revisions/R05-general-eligibility.md) | 2026-12-28 | amend | P2 | Keep general routing opt-in | applied |
| [R06](revisions/R06-route-footer.md) | 2026-12-28 | amend | P5 | Render actual general and provider routes in Usage | applied |
| [R07](revisions/R07-subagent-routing.md) | 2026-12-28 | amend | P5 | Wire real subagent dispatch to Pinkshift | applied |
| [R08](revisions/R08-compact-model-ids.md) | 2026-12-28 | amend | P1, P2 | Use compact matching picker IDs and names | applied |
| [R09](revisions/R09-enrollment-copy.md) | 2026-12-28 | amend | P2 | Clarify general vs provider-scoped enrollment in the checklist | applied |
| [R10](revisions/R10-feedback-subcommand.md) | 2026-12-28 | amend | P4 | Consolidate feedback under /pinkshift | applied |
| [R11](revisions/R11-capability-evidence.md) | 2026-12-28 | gap, amend | P4 | Rank by task quality with a bundled and refreshable capability catalog | applied |
| [R12](revisions/R12-turn-affinity.md) | 2026-12-28 | gap, amend | P4 | Reassess user turns and switch only for material changes or proven shortfalls | applied |
| [R13](revisions/R13-readable-explanations.md) | 2026-12-28 | amend | P4, P5 | Split routing explanations into a compact summary and grouped full diagnostics | applied |
| [R14](revisions/R14-npm-distribution.md) | 2026-12-29 | scope | P1 | Prepare the public MIT-licensed Pi package and verify distribution | applied |
| [R15](revisions/R15-release-readme.md) | 2026-12-29 | amend | P1, P2, P3, P4, P5 | Lead with installation and first use in the public README; link developer guidance | applied |
| [R16](revisions/R16-release-automation.md) | 2026-12-29 | amend | P1 | Add release notes and GitHub Actions publishing for Pinkshift only | applied |
| [R17](revisions/R17-tag-releases.md) | 2026-12-29 | amend | P1 | Standardize post-merge release tagging and trusted publication | applied |
