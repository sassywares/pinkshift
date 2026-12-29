---
artifact: revision
r: 1
date: 2026-12-28
generated_by: sassy-plan@0.19.9
status: applied
confirmed: true
supersedes: []
depends_on: []
phases: [P3]
commit: 4b87688c2a88fed2f02b56f5ba81afa9c3331723
---

# R01 — Require explicit recovery when no model fits

## Asked

> A

## Items

- **R01.1 — amend · P3.** Replace D18’s automatic no-fit recovery with an actionable stop. Pinkshift initiates no summary and sends no oversize request. The user may explicitly compact when available and deliberately retry. Re-evaluate permissions, capabilities, input and working headroom on the rebuilt request. Never automatically replay a turn or completed tool action. Preserve ordinary Pi compaction and user controls. Defer transparent automatic no-fit recovery until public APIs support it.
  - Superseded: “D18: Controlled no-fit recovery (user selected C). If no suitable permitted model can continue without compaction, attempt at most one safe compaction for that request, only when enabled and permitted. Re-evaluate eligible destinations and remaining input plus working headroom after the attempt, before dispatch. If recovery is unavailable, fails, or still cannot establish a safe fit, stop with an actionable explanation. Never retry compaction in a loop or dispatch on the assumption that a summary will fit.”
- **R01.2 — amend · P3.** Align P3-Q2, fixtures and instructions with the explicit recovery path. Remove the large target at 450K; verify an actionable stop with zero automatic summaries or dispatches. Explicit compaction alone must not resume the request. Verify a deliberate retry dispatches only on fresh fit, and failed, disabled or insufficient recovery never results in unsafe dispatch. No summary calls in the disabled no-fit case.
  - Superseded P3-Q2: “Remove the large target from ordinary dispatch after 450K tokens. With a permitted summary path, verify at most one compaction and dispatch only after a fresh fit check. With an oversized retained message, failed summary, or disabled compaction, verify an actionable stop and no unsafe dispatch. Disabled compaction must make zero summary requests.”

## Interview

- **R01-Q1 — Recovery direction.** Recommended A: stop safely, allow explicit compaction and a deliberate retry, and defer transparent recovery. Pi 1.11.0 does not guarantee rerouting after threshold compaction. A avoids relying on a proxy or private APIs, but a user must intervene and the retry is a new turn, not transparent continuation.
  - Answer: “A”.
- **R01-Q2 — Confirmation to amend.** Confirm replacing D18 and P3-Q2 as above and resuming P3 on that basis.
  - Answer: “confirm” — approved the amendment and resumption through P5.

## Recorded

- R01.1 applied: D18 and no-fit guidance now require deliberate recovery and a fresh fit check; a counted SDK tool ran once through explicit recovery.
  - Superseded: “D18: Controlled no-fit recovery (user selected C). If no suitable permitted model can continue without compaction, attempt at most one safe compaction for that request, only when enabled and permitted. Re-evaluate eligible destinations and remaining input plus working headroom after the attempt, before dispatch. If recovery is unavailable, fails, or still cannot establish a safe fit, stop with an actionable explanation. Never retry compaction in a loop or dispatch on the assumption that a summary will fit.”
- R01.2 applied: updated P3-Q2, documented the procedure, and exercised 450K target loss, retained tails, failed summaries, disabled retry and permission changes with a disposable provider. Manual QA remains pending.
  - Superseded P3-Q2: “Remove the large target from ordinary dispatch after 450K tokens. With a permitted summary path, verify at most one compaction and dispatch only after a fresh fit check. With an oversized retained message, failed summary, or disabled compaction, verify an actionable stop and no unsafe dispatch. Disabled compaction must make zero summary requests.”
