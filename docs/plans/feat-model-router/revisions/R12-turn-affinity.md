---
artifact: revision
r: 12
date: 2026-12-28
generated_by: sassy-plan@0.19.9
status: applied
confirmed: true
supersedes: []
depends_on: []
phases: [P4]
commit: 76510d08df47c5937d24512c5d8bfc3309957907
---

# R12 — Re-evaluate an eligible previous route on new tasks

## Asked

> yes, also luna won again

## Shared context

> yes, also luna won again

The user approved the two interface changes separately and requested the routing-intelligence discussion next. No ranking or switching change has yet been approved.

## Items

- **R12.1 — gap · P4.** src/index.ts reuses the eligible previous model even when a new user request changes task difficulty. Merely changing ranking would not help such sessions. Preserve scope, context fit, no forced compaction, explicit pins and tool continuity.
  - Existing intent: “- Evaluate frequently, switch sparingly. Account for context growth after moving to a larger window before routing back to a smaller one. Compaction is acceptable, but switch frequency alone does not protect context continuity (user-directed, 272K → 1M → 272K example).”
  - Superseded: none — refines the continuity constraint.
- **R12.2 — amend · P4.** Reassess each user turn using bounded workload history, task continuity and capability evidence. Resist isolated spikes and dips; switch deliberately for meaningful sustained changes, or immediately for a demonstrated shortfall with an eligible remedy. Preserve pins, tool continuity and hard fit constraints. Consider cache and context costs without forcing compaction.
  - Superseded: none — appends to P4’s Done when.

## Interview

- **R12-Q1.** Recommend distinguishing a new task from a follow-up, requiring a material advantage to switch on a new task instead of pinning every user turn. Switching can lose cache benefits. If a simple rename becomes an investigation into duplicate charges in the same conversation, should Pinkshift reassess every new user message and switch for a material capability gain even within the same task, or wait until it detects a separate task? Recommend reassessing every user message, keeping the current model on close calls and preserving tool continuity.
  - Answer: “C” — adaptive switching. Reassess every new user message, including changes within a task. Escalate readily for a meaningful quality gain, downgrade cautiously for worthwhile savings, and preserve continuity during tool execution. Do not force compaction to switch.
- **R12-Q2 — Brief follow-ups.** After a difficult investigation, should a single easy follow-up such as “summarize that” cause a downgrade? Recommend retaining the current eligible model for isolated follow-ups and considering a downgrade for a clearly separate simple task or sustained lighter work, only if the cheaper route meets the quality target, fits safely and offers meaningful savings after cache effects. This may cost more for one turn but avoids a switch back on “now implement it.”
  - Answer: “C, but also just one simple message in a complex conversation doesn't justify a downgrade, similarly one complex request in a stream of simple messages doesn't justify an upgrade, it has to be adaptive”
  - Clarifies Q1: apply continuity in both directions. A turn’s complexity label alone is not a switching decision. Assess it against recent workload, task continuity and evidence of a shift, not a fixed message count. Reassess hard eligibility independently on every dispatch.
- **R12-Q3 — Quality shortfall versus an isolated spike.** If the current route remains eligible but task-specific evidence shows it falls short of a new request’s quality requirement and another eligible model meets it, should that evidence allow a first-turn switch? Recommend yes for a clear shortfall, not merely a higher score or one complex label. Waiting protects continuity but could assign the only consequential turn to an underqualified model.
  - Answer: “A” — allow an immediate upgrade when task-specific evidence shows the current model falls short and another eligible model meets the requirement. A single complex label or a marginally higher score is insufficient.
- **R12-Q4 — Confirmation to amend.** Confirm adaptive switching in both directions without fixed turn counts, with the demonstrated capability-shortfall exception. Preserve mandatory eligibility, explicit pins, tool continuity and no forced compaction to switch.
  - Answer: “confirmed” — approved adaptive switching and implementation of R11 and R12.

## Recorded

- R12.1 applied: an eligible previous model no longer prevents consideration of other candidates on user turns. D24 protects tool continuity, pins and eligibility; classification uses verified user input, not appended extension context.
- R12.2 applied: bounded adaptive workload evidence, cache economics and headroom guide switches in both directions. A demonstrated shortfall can justify an immediate upgrade. Offline SDK fixtures observed Luna → Astra → Astra and Luna ×4 → Astra ×3 → Luna without compaction. Full offline suite: 113 passed, 0 skipped. No earlier decision removed. Manual QA pending.
