---
artifact: revision
r: 16
date: 2026-12-29
generated_by: sassy-plan@0.19.13
status: applied
confirmed: true
supersedes: []
depends_on: [R14, R15]
phases: [P1]
commit: dd3ca29ad574c6bd6cfe317272d2d945936dc837
---

# R16 — Release notes and GitHub Actions publishing

## Asked

> you don't need to worry about releasing the extensions for now, it's being done elsewhere, approved

## Shared context

> Let's properly ship this, that means publishing to NPM as well, proper readme, everything that we talked about

## Items

- **R16.1 — amend · P1.** Add release notes for the first Pinkshift distribution and GitHub Actions automation for publishing verified npm artifacts. Preserve public package identity, full Git history and the approved order of delivery. The first publication must be authenticated; future trusted publication requires configuration in npm. Do not publish or alter the separate extensions project.
  - Superseded: none — adds release tooling to the package prepared by R14 and documented by R15.

## Interview

- **R16-Q1 — complete delivery.** Proposed final documentation and plan close-out, release notes and GitHub Actions publishing, PR and history-preserving merge into main, public GitHub visibility, public npm distribution, GitHub v0.1.0 release and independent registry and catalog verification. Asked: “Approve the complete Pinkshift release sequence above?”

  - User: “you don't need to worry about releasing the extensions for now, it's being done elsewhere, approved”
  - Confirmed: ship only Pinkshift; no changes to the companion repository.

## Recorded

- R16.1 applied: prepared the 0.1.0 release notes, added retention and integrity checks for the smoke-tested tarball, and a manually triggered GitHub Actions workflow for subsequent npm releases with trusted publishing. The standalone suite passed 122 tests with the optional companion check skipped. The first registry publish and public checks remain separate delivery actions. No companion changes.
