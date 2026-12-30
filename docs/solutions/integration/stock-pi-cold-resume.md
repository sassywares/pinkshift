---
title: Preserve the Pinkshift selection across cold stock Pi CLI resumes
category: integration
tags: [pi, resume, virtual-models]
created: 2026-12-30
---

## Problem
A resumed session could silently use the last physical responder instead of Pinkshift. A successful reply from the same model looks identical whether Pinkshift routed the turn or Pi bypassed it.

## Root cause
The branch can record `sassywares/pinkshift-fixture` in `model_change` and `fixture/small` on the last answer (`tests/resume.test.ts:83–85`). Stock Pi resolves the branch before `session_start` (`src/models.ts:33–40`). Once Pi has selected a physical model, switching back based on history could undo an explicit `--model` choice.

## Solution
Queue `pi.registerVirtualModel` in the factory for general Auto, scopes from bounded provider hints and known legacy pairs. Never guess collision aliases. At startup, `picker.refresh(modelRegistry, selected)` checks live availability and ownership; migrate only a selected Pinkshift router to its exact scope (`src/models.ts:18–41,57–97`; `src/index.ts:154–169`). Unknown cold scopes and SDK hosts that resolve before the queue runs can still miss restoration.

## Prevention
Restart the CLI after a routed answer. Assert both the selected virtual pair and a **second route**: two calls to `fixture/small` alone prove nothing. Then pass `--model fixture/large` and expect no third route (`tests/resume.test.ts:80–98`).
