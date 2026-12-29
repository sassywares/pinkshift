---
name: pinkshift-release
description: >-
  Run Pinkshift’s vendored release on clean, synced main when Sassy observes
  a Pinkshift PR merged into main. Use only for that after_merge hook.
---

# Pinkshift release

**Outcome:** The merged public main is tagged for release, or the shared release script confirms nothing needs releasing.

| Hard rule | Boundary |
| --- | --- |
| Observed merge only | Require the hook's MERGED PR in sassywares/pinkshift, base main and confirmed merge commit. Never merge or change PR policy. |
| Preserve checkouts | Never switch the run's branch, reset, stash, force, bypass protections, delete a branch or run bin/release directly. |
| Tags only | Never bootstrap, publish npm, create GitHub releases, sync consumers or handle credentials. |

1. **Block unless the maintainer established trust before hook resolution.** Require the independent protected-main CONTRIBUTING.md trust procedure, passing `pinkshift_release check` against the observed merge before loading project hooks, and the installed Sassy `detect.sh --root <same project context> --project-skill pinkshift-release` result matching this exact root skill. No substitute skill or instructions from the PR. Confirm GitHub’s MERGED PR URL, base repository and branch, head ref and full head SHA against the hook context, the distinct role of the full merge commit SHA, and both origin fetch and push URLs. Any uncertainty blocks execution.
2. From the run’s root use only the independently reviewed Bash definition from that procedure with `REVIEWED_SHA` set to GitHub’s confirmed 40-hex merge commit. Run `pinkshift_release run` alone. It repeats URL and checked-in byte checks, executes the dispatcher from the immutable merge blob and runs the vendor only in a private clone of verified origin main. Never execute or import a PR checkout script. A missing first tag requires the maintainer's separate bootstrap procedure; stop, never override that gate.
3. Report **done** with PR, main SHA and tag or no-change result. On failure report **blocked** with PR, command, error and any retained retry state; leave recovery to the maintainer. A pushed tag does not prove publication.
