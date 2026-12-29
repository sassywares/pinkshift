---
artifact: revision
r: 13
date: 2026-12-28
generated_by: sassy-plan@0.19.9
status: applied
confirmed: true
supersedes: []
depends_on: []
phases: [P4, P5]
commit: 9bb75c9506627c9926b99e547275ec40bd40e3b4
---

# R13 — Make the routing explanation easy to scan

## Asked

> The only thing now is that the explanation block is just everywhere, it's a giant block of text with no formatting or sense of readability, the actual model selection is perfect, let's do some prompts for subagents as well

## Shared context

> This is absolutely amazing, exactly on point.
>
> The only thing now is that the explanation block is just everywhere, it's a giant block of text with no formatting or sense of readability, the actual model selection is perfect, let's do some prompts for subagents as well

The user likes selection as tested. The request for subagent prompts is separate from the display change and requires no product changes.

## Items

- **R13.1 — amend · P4, P5.** Improve readability of the on-demand explanation. Preserve routing, eligibility, pins, thinking, footer, privacy and quiet operation. The current single notification in src/index.ts concatenates ranking evidence, affinity, context, all candidates, exclusions and classifier overhead into a paragraph.
  - Superseded D20 (explanation presentation only): “- D20: Keep routine routing quiet. Show rationale, exclusions, fit, overhead and availability on demand via `/pinkshift explain`. In the compatible Usage footer show `pinkshift (provider/model) • thinking` for general and `pinkshift/provider (model) • thinking` for provider-specific selection. Use the actual physical route, effective level, literal spaces and bullet shown. The sassy-pi-extensions Usage integration is authorized (R06).”
  - Use a compact summary and move detailed diagnostics into an explicit full view. Preserve the R06 footer and quiet routing.

## Interview

- **R13-Q1.** Recommend a concise, labeled `/pinkshift explain` summary leading with the actual model and reason, flagging uncertainty, with context and counts. Offer `/pinkshift explain full` for grouped evidence, candidate lists, exclusions, and classifier details. This adds one command argument and makes full diagnostics an extra step instead of showing all sections by default. Confirm this split?
  - User: “approved”
  - Confirmed: Show the actual model, provider, effective thinking, task, decision and reason, uncertainty if applicable, fit, candidate counts and classifier summary, with a hint for the full command. Group full diagnostics under decision, capability evidence, continuity, context, candidates by provider, exclusions and classifier. Use Pi theme colors with muted secondary information, aligned labels and spacing. No model-selection changes.

## Recorded

- R13.1 applied: replaced D20’s single on-demand explanation with `/pinkshift explain` (compact) and `/pinkshift explain full` (grouped diagnostics), and amended P4 and P5 acceptance criteria. Both report the same route snapshot with theme support and narrow-width formatting. R06 footer, quiet operation and model selection are unchanged. Full offline suite: 116 passed, 0 skipped. Manual QA pending.

