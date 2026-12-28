---
artifact: revision
r: 11
date: 2026-12-28
generated_by: sassy-plan@0.19.9
status: applied
confirmed: true
supersedes: []
depends_on: []
phases: [P4]
commit: 4e4dbc54896e372c55bc63a309e4926148aba047
---

# R11 — Differentiate models on complex tasks

## Asked

> yes, also luna won again

## Shared context

> yes, also luna won again

The user approved the two interface changes separately and requested the routing-intelligence discussion next. No ranking or switching change has yet been approved.

## Items

- **R11.1 — gap · P4.** The repeated Luna result exposes a gap in cold-start capability knowledge. For the 11 installed Codex models with equal evidence and short inputs, src/learning.ts gives every reasoning-capable candidate the same complex-task bonus. Price ranks gpt-6-luna first for both the greeting and the payment-race prompt. No live request contents were inspected.
  - Existing intent: “- D3: Use hybrid model intelligence: ship initial capability knowledge, discover models automatically, and refine estimates using local outcomes. The router should work without prior runs (user selected C over curated-only or discovery-only).”
  - Superseded: none — extends D2 and D3.
- **R11.2 — amend · P4.** Implement the quality-first capability catalog and verified nonblocking refresh in D23. Combine task-specific evidence and local learning, retain the last known good catalog and explain the best-available fallback. Keep eligibility safeguards independent of the quality assessment.
  - Superseded: none — appends to P4’s Done when.

## Interview

- **R11-Q1.** Recommend shipping evidence-backed capability assessments by task and exact provider/model ID. Prefer models meeting the quality requirement, then consider capacity, cost and speed within comparable candidates. Unknown does not mean weak; avoid inferring quality from price or version. Costs: maintain the evidence and handle models without coverage. Should a known, material capability advantage take priority for the first complex turn despite higher estimated cost?
  - Answer: “A” — quality first. Establish the task’s capability requirements, then optimize for cost, speed and subscription capacity among models that meet them. Do not let price compensate for a known quality shortfall or routinely start with a weaker model and escalate.

- **R11-Q2 — Source of model intelligence.** Ship only a manually maintained catalog (A), obtain assessments automatically from external benchmarks (B), or ship a curated baseline, periodically refresh it from verified external sources, and refine it with local outcomes (C, recommended).
  - Answer: “C” — hybrid. This settles the evidence sources, not permission to contact external services from an installation or a change to turn affinity.
- **R11-Q3 — Delivering refreshes.** Ship updates only with releases (A), download a versioned catalog independently (B), or bundle a baseline and periodically check for newer verified versions in the background (C, recommended). Independent updates require a network request, verification and local caching.
  - Answer: “C” — bundle the baseline, check for verified updates in the background, cache the last known good version and never wait for the network to route. Request the same catalog for everyone; send no prompts, provider configuration, credentials or usage history.

- **R11-Q4 — No proven match.** If eligible models fit the context and support the required inputs and tools but none is proven to meet the task’s quality target, should Auto proceed with the strongest available evidence or pause for a manual choice? Recommend proceeding, exposing uncertainty in `/pinkshift explain` without routine interruptions. Never bypass provider scope, pins or hard compatibility checks.
  - Answer: “A” — select the best eligible model without a warning or prompt. Explain the evidence gap on demand in `/pinkshift explain`. Lack of quality evidence is not a hard incompatibility; if no request fits safely, the existing explicit no-fit recovery still applies.

- **R11-Q5 — Confirmation to amend.** Confirm the quality-first hybrid catalog, background refresh and best-available fallback from Q1–Q4. This may choose a more expensive route for demanding tasks and introduces background catalog requests. R12 separately governs when an existing route is reconsidered.
  - Answer: “Confirmed” — approved R11 as described. R12 remains a separate decision.

## Recorded

- R11.1 applied: fresh ranking distinguishes the greeting (Luna) from the complex payment-race investigation (Astra) in the disposable Codex fixture. It combines task-specific evidence and validated local outcomes before economics. Pi 1.11 does not expose remaining subscription capacity.
- R11.2 applied: D23 and P4 now cover curated evidence, quiet best-available fallback and verified, nonblocking, activity-driven catalog refresh with persistent last-good cache. Offline transport tests passed; live delivery requires publication. No prior decision was removed. Manual QA pending.
