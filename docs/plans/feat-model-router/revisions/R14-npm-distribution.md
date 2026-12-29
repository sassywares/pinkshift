---
artifact: revision
r: 14
date: 2026-12-29
generated_by: sassy-plan@0.19.13
status: applied
confirmed: true
supersedes: []
depends_on: []
phases: [P1]
commit: 402bab59c1934f882046cf75f281442ca9cdef5c
---

# R14 — Prepare Pinkshift for public npm distribution

## Asked

> publishing to NPM as well

## Shared context

> Let's properly ship this, that means publishing to NPM as well, proper readme, everything that we talked about

## Items

- **R14.1 — scope · P1.** Prepare, inspect and verify the Pi extension as an installable npm artifact with host peers, the bundled capability catalog, explicit package identity, license and version. Keep the routing decisions intact. Verify the packed artifact with an isolated Pi installation before publishing and the registry artifact after publication. Do not assume npm permissions, repository visibility or companion release authority.
  - Existing D16: “Name the independent Pi model router Pinkshift. Focus this project on building the router; keep language and identity notes separate and lightweight (user-directed). Repository ownership was settled in D17; the npm package identifier is still proposed.”
  - Superseded: only the proposed npm identifier clause in D16; the approved identity is `@sassywares/pinkshift`.

## Interview

- **R14-Q1 — public distribution.** Recommend matching the companion’s public release model: public npm package `@sassywares/pinkshift@0.1.0`, MIT (Sassywares), and public GitHub source after a disclosure review. A public npm package exposes its shipped source even if the repository stays private. Public GitHub would additionally expose repository history, plans and discussions and enable the existing anonymous catalog URL. Asked: “Do you approve releasing Pinkshift as `@sassywares/pinkshift@0.1.0`, under MIT, with both GitHub and npm public?”
  - User: “Approved”
  - Confirmed: prepare the public package and MIT license, inspect distribution and verify clean installation. Public GitHub visibility is authorized after disclosure review; publication follows the separate shipping gate. No companion release or history rewrite is implied.

## Recorded

- R14.1 applied locally: D16 and P1 now specify `@sassywares/pinkshift@0.1.0` and the public MIT distribution. The packed artifact passed the independent inventory check and offline Pi-managed source resolution; both parent and delegated child used the expected fake model. No runtime selection changes. Public delivery and registry verification remain shipping steps, subject to resolving the disclosure review.
