---
artifact: revision
r: 17
date: 2026-12-29
generated_by: sassy-plan@0.19.13
status: applied
confirmed: true
supersedes: [R16.1]
depends_on: [R16]
phases: [P1]
commit: 70f205618bc0f2ac407fa8f5cd074fe32ce12cd5
---

# R17 — Standardize tag-driven releases

## Asked

> yes

## Shared context

> This is the same release workflow as sassy-skills and pi extensions, right?

The initial R16 workflow requires a manual GitHub Actions dispatch, unlike the Sassywares shared release workflow. The first Pinkshift npm publication remains pending approval through npm's own interactive authentication. No separate extensions release is in scope.

## Items

- **R17.1 — amend · P1.** Adopt the Sassywares release script and post-merge hook, publish verified tags using npm trusted publishing, skip an already published version, and retain packaging safeguards. Update contributor instructions and cover bootstrap and future releases with disposable tests.
  - Superseded R16.1 mechanism: “a manually triggered GitHub Actions workflow for subsequent npm releases with trusted publishing.” Keep the release notes and verified tarball contract.

## Interview

- **R17-Q1.** Recommended vendoring `sassywares/sassy-release`, triggering release after merge on main, automatic consumer-facing patch bumps and tags, tag-triggered OIDC, skipping published npm versions, and retaining package checks. The first version still needs manual npm bootstrap. Asked: “Should I standardize Pinkshift's release workflow before we proceed with the first publication?”

  - User: “yes”
  - Confirmed: replace manual dispatch before the first publication. Test without pushing live tags or releasing from a feature branch.

## Recorded

- R17.1 applied locally: replaced the R16 manual dispatch mechanism with protected version tags, verified artifacts and an OIDC publishing job that skips matching public versions. Added the post-merge project hook, isolated dispatcher, unmodified Sassy Release v2, tailored release-ignore rules, bootstrap and recovery guidance. The first tag requires the verified public 0.1.0 bootstrap. Offline suite: 135 passed, one optional companion test skipped, zero failures. Live rulesets, npm trusted publisher and hosted publishing remain release prerequisites.
