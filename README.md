# Pinkshift

Automatic model selection for Pi.

[![npm version](https://img.shields.io/npm/v/@sassywares/pinkshift)](https://www.npmjs.com/package/@sassywares/pinkshift)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/sassywares/pinkshift/blob/main/LICENSE)
![Tested with Pi 1.11.0](https://img.shields.io/badge/tested%20with-Pi%201.11.0-6250BD)

Choose a provider once. Pinkshift can use a lighter model for a greeting, switch for a tricky bug, then keep that model for follow-ups. Select a regular model in `/model` to bypass routing.

## Install

You need Pi and a chat provider. Like other Pi extensions, Pinkshift runs with your user permissions.

For a published release, install from npm and start Pi:

```sh
pi install npm:@sassywares/pinkshift
pi
```

If Pi is already open, use `/reload` instead of restarting. Installing Pinkshift doesn’t turn routing on. To try an unpublished version, [run from a checkout](https://github.com/sassywares/pinkshift/blob/main/CONTRIBUTING.md#run-from-a-checkout).

## Try one provider

Provider-specific Auto keeps both the normal Pi chat request and any **extra, billable classifier call** with one provider. No enrollment needed.

1. If you need to sign in, run `/login`, then open `/pinkshift` to refresh the provider list. Press **Esc** to close it without enrolling.
2. In `/model` → **all**, search for `pinkshift` and select `pinkshift-openai-codex [sassywares]` or your provider’s equivalent.
3. Send `Hello!` and wait for the reply.
4. Run `/pinkshift explain` to see which model answered and why.

## Resume a session

On stock Pi, the extension registers known routers before Pi resolves the saved selection. You can resume on the same router even when the last reply shows a physical model. No fork or separate launcher is needed. An SDK host that resolves the model earlier may already have selected a physical fallback. Pinkshift won’t override that choice or a manual selection.

**Upgrading to 0.2.0?** Use `sassywares/pinkshift` for general Auto or `sassywares/pinkshift-<provider>` for one provider, such as `sassywares/pinkshift-openai-codex`. Pinkshift migrates identifiable `pinkshift/pinkshift-auto` and `pinkshift/pinkshift-<provider>` selections for the session only. Update saved defaults and model lists yourself, matching the original scope.

Pinkshift remembers up to 64 public provider IDs per Pi agent directory in `~/.sassywares/pinkshift/`, prioritizing the selected and connected providers. This history grants no access. A known disconnected selection stays on its router and refuses to send until a permitted model is available. On first use, the agent’s saved Pinkshift default and enrollment can also identify scopes.

If a scope is unknown or evicted, Pi may restore a physical model instead. Collision names such as `sassywares-general` or `provider-pinkshift-deepseek` need an exact saved `sassywares`-family default for early restore; provider history alone cannot identify them. Pinkshift does not guess escaped legacy aliases. Check the selection and reselect the intended router in `/model` before sending.

## Commands

| In Pi | What it does |
| --- | --- |
| `/pinkshift` or `/pinkshift enroll` | Choose providers for general Auto. |
| `/pinkshift explain` | Show the latest route, thinking level, reason, context use and estimated classifier cost. |
| `/pinkshift explain full` | Inspect evidence, eligible and excluded models, output reserve and reported vs. estimated classifier costs. |
| `/pinkshift feedback good` or `/pinkshift feedback bad` | Rate the last successful Auto reply once, after it finishes and before the next run. Retry if saving fails. |

Both explanations are local. Classifier totals are cumulative for this process at decision time, not the price of the reply or your remaining balance.

## Privacy and cost

- **Classification:** Pinkshift tries local rules and cached results first. If the task is ambiguous, it may send up to the first 1,200 characters of your current prompt and a difficulty question to a permitted classifier. That extra request excludes conversation history.
- **Limits:** The first routed prompt sets a budget of 3–30 classifier calls shared with workers. Pinkshift allows calls estimated at $0.002 or less each, waits up to 800 ms and falls back locally on failure. These aren’t billing caps. Even a timed-out call may cost money.
- **Learning:** `pinkshift/learning.db` in Pi’s agent directory stores counts by hashed project and model, task type and outcome, not transcripts. Your ratings inform future choices for similar tasks in that project. Success and error counts aren’t quality votes.
- **Catalog:** Eligible Auto requests can trigger a background check for [catalog updates](https://github.com/sassywares/pinkshift/blob/main/docs/catalog.md#update-trust-and-limits), normally at most daily. GitHub sees your IP and timing, not prompts, credentials or ratings. Pinkshift uses the bundled catalog or a newer validated cache even if the endpoint is unavailable. `pi --offline` or `PI_OFFLINE=1` skips remote catalog checks; **neither blocks chat or classifier inference**.

## Let Auto choose across providers

In Pi’s terminal, run `/pinkshift`. Move with **↑/↓**, toggle with **Space**, then **Enter** to save or **Esc** to cancel. Select `pinkshift [sassywares]` in `/model`.

Enroll only providers you trust with the conversation. General Auto can send chat context to a different provider on a later turn. The classifier and chat model can also use different permitted providers.

- **Personal:** `~/.pi/agent/pinkshift/config.json` holds your enrollment. Missing or empty enrollment allows no general Auto requests. If you use `--agent-dir` or `PI_CODING_AGENT_DIR`, look under that directory instead.
- **Project:** `.pi/pinkshift.json` in the working directory can narrow **both** Auto modes. It cannot enroll providers or restrict manual models.

Use provider IDs, not picker labels. To allow only Codex in a project:

```json
{ "providers": ["openai-codex"] }
```

Omit the project file or its `providers` field for no extra restriction. `{"providers":[]}` blocks all Auto routes. Invalid configuration stops routing when read.

## Why Auto switches or stays

Here’s one offline Pi test with all eleven Codex models eligible and no ratings. The second prompt is shortened.

| You ask | Model | Why |
| --- | --- | --- |
| “Hello!” | GPT-6 Luna | A routine greeting fits Luna’s recommendation. |
| “Investigate a payment race. Prevent duplicate charges after a crash and specify a deterministic concurrency test.” | GPT-6.3 Astra | The catalog recommends Astra over Luna for this combination of failure and recovery constraints. |
| “Summarize that” | GPT-6.3 Astra | One short follow-up isn’t a sustained change in workload. |

Excerpt from `/pinkshift explain` after that follow-up:

```text
Pinkshift · Routing decision

Model       gpt-6.3-astra
Provider    openai-codex
Thinking    off
Task        routine general

Decision    Stayed
Reason      lighter work not sustained
```

Auto checks credentials, input support and context space, then weighs task fit and local ratings before price. Sustained harder work can trigger a switch. A [switch for savings](https://github.com/sassywares/pinkshift/blob/main/docs/catalog.md#when-auto-switches) requires sustained lighter work, room for context growth and savings even after losing cache reuse.

The bundled catalog covers eleven `openai-codex` IDs. Other models can still answer. Without a proven match, Auto can stay put or choose an eligible fallback and flag uncertainty in `/pinkshift explain`.

## Troubleshooting and recovery

- **No Pinkshift rows?** Check `pi list` and `pi config` in your shell, then `/reload` in Pi. Project installs require project trust.
- **Missing a provider?** Confirm a regular chat model is available in Pi. After login, open `/pinkshift` and press **Esc** to refresh without saving. Disconnected providers stay enrolled but hidden. Reconnect to uncheck one, or remove its ID from the enrollment file.
- **General Auto won’t run?** Check that the project allows an enrolled provider. Reopen `/pinkshift` if enrollment changed during editing.
- **Long runs:** With Pi auto-compaction enabled, Auto can summarize older history after a successful response and any tool results, before routing the next request. It does this when the responding model is running low on room for the next turn. This uses the responding model and can incur a charge even if the summary is discarded. Auto keeps the original context unless the summary is complete and the resulting context is smaller and fits. It respects Pi’s retention settings, leaves settings untouched and never summarizes just to switch models. A tool exchange continues on its original model or stops.
- **Not enough context?** Compare the estimated input and required headroom with the reported model capacity. Shorten the prompt or choose a larger permitted model. If a permitted model can summarize the history, run `/compact`, verify it succeeded, then deliberately retry. Compaction alone won’t resume a stopped request. Check completed tool actions before retrying. Missing credentials and unsupported inputs are reported separately.
- **No route to explain?** Ask after an Auto reply. Model or thinking changes, tree navigation and new sessions clear the previous decision.

## Optional companions

Pinkshift works alone. With [compatible Sassy Pi Extensions companions](https://github.com/sassywares/pinkshift/blob/main/docs/delegation-integration.md):

- **subagent** workers choose independently within inherited restrictions and share the classifier budget. Exact model or profile pins must qualify or the worker stops.
- **Usage** can show the answering model and thinking level. Pinkshift itself installs no footer.

## Update or remove

```sh
pi update npm:@sassywares/pinkshift
```

To uninstall instead, select a regular model, run `pi remove npm:@sassywares/pinkshift` and restart Pi. Add `--local` for a project install. To erase enrollment, learning and catalog state, close Pi and delete `pinkshift/` under the agent directory. To clear provider history for all agent directories, delete `~/.sassywares/pinkshift/`. Remove `.pi/pinkshift.json` separately if no longer needed.

## Contributing

See the [contributor guide](https://github.com/sassywares/pinkshift/blob/main/CONTRIBUTING.md) for checkout setup, integration contracts, offline benchmarks and manual QA.

## License

[MIT](https://github.com/sassywares/pinkshift/blob/main/LICENSE)
