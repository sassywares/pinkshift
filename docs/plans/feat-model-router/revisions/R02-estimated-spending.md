---
artifact: revision
r: 2
date: 2026-12-28
generated_by: sassy-plan@0.19.9
status: open
confirmed: true
supersedes: []
depends_on: []
phases: [P4, P5]
commit: null
---

# R02 — Use conservative cost estimates for classification admission

## Asked

> A

## Items

- **R02.1 — amend · P4.** Restore optional hybrid classification within the execution provider scope. Keep straightforward decisions local. Enforce application input bounds and a deadline for waiting, disable automatic classifier retries and request an output limit where supported. Estimate expenditure conservatively before dispatch and reconcile reported usage when available. A timeout does not establish cancellation or zero billing. Retain the reservation if usage is unknown; fall back locally if safe admission is unavailable. Distinguish estimates from reported charges.
  - Superseded: “D13: Use one adaptive classification budget across the orchestrator and all descendant agents. Scale with workload, not agent count; bound calls, latency and expenditure. Fall back to local routing when exhausted without interrupting execution. Determine numeric limits through benchmarks (user selected C).”
- **R02.2 — amend · P5.** Apply D13 across the entire tree. Keep hard call and shared admission limits; atomically reserve estimated expenditure before dispatch, account for overruns before allowing further calls, and fall back locally on exhaustion or unavailable coordination. Keep workload scaling and benchmark-derived limits. Test concurrent admission, overruns, unknown charges, timeouts and local fallback. The aggregate limit in P5-Q1 applies to admissions, not a guarantee about the provider invoice.
  - Superseded: none — clarifies P5 under the same D13 amendment.

## Interview

- **R02-Q1 — Financial guarantee.** Recommended A: use conservative estimated spending limits with hard application controls, rather than exclude all paid classifiers lacking enforceable provider-side spending limits. Pi 1.11.0 does not guarantee that cancellation stops billing or that estimates match invoices. A permits paid classification on eligible Auto routes; actual charges may exceed reservations.
  - Answer: “A”.
- **R02-Q2 — Confirmation to amend.** Confirm changing D13 for P4 and P5 on this basis and resuming the blocked work.
  - Answer: “sure” — confirmed the D13 amendment and resumption.

## Recorded
