---
artifact: revision
r: 15
date: 2026-12-29
generated_by: sassy-plan@0.19.13
status: applied
confirmed: true
supersedes: []
depends_on: [R14]
phases: [P1, P2, P3, P4, P5]
commit: ba4ac3dfeb50f6a76e8addb3704a9c5b1310effc
---

# R15 — Write an installation-first README

## Asked

> proper readme

## Shared context

> Let's properly ship this, that means publishing to NPM as well, proper readme, everything that we talked about

## Items

- **R15.1 — amend · P1–P5.** Write the public README for a Pi user starting without a checkout. Include verified install, first route, scoped and general Auto, configuration, realistic examples, adaptive behavior, explain and feedback, privacy and costs, recovery, compatibility, conditional companion features, troubleshooting and removal. Preserve development and QA instructions in linked maintainers’ docs. Avoid unsupported claims and private paths.
  - Superseded: none — complements existing setup and verification documentation.

## Interview

- R14 is applied. The user approved the public package identity and MIT license. Following disclosure review, the user chose “B” (“Publish the existing repository with its complete development history, including personal attribution and planning conversations.”). Keep the original repository and history; do not sanitize or rewrite commits. The README remains focused on product use rather than development history.
- **R15-Q1 — README audience and layout.** Recommend leading with a single-provider first run (no enrollment needed), then optional cross-provider Auto enrollment and a worked routing example. Show why a model stayed or switched, list commands, and distinguish standalone features from integrations that need a compatible host. Surface privacy and possible extra classifier cost early. Keep troubleshooting and removal in the README and move checkout setup, internal contracts, benchmarks and manual QA to linked contributor documentation. This changes the location of developer instructions, not routing behavior. Asked: “Do you approve this README structure?”
  - User: “approved”
  - Confirmed: product-first README with npm, license and tested compatibility badges, terminal examples, linked developer guidance, contributing and MIT license. No changes to routing or release permissions.

## Recorded

- R15.1 applied: installation-first README, scoped quick start, Auto enrollment, worked example, commands, privacy and costs, safety, companion requirements, and removal. Moved contributor setup and QA into CONTRIBUTING.md and linked supporting documentation. No routing changes. Local link checks, offline tarball verification with parent and child, and all 116 offline tests passed. Registry and external checks remain release steps.
