---
title: Keep Auto tool continuations routable before Pi reaches its compaction threshold
category: integration
tags: [pi, routing, compaction, tools]
created: 2026-12-31
---

## Problem

In the reported Terra session, Auto stopped after a tool ran even though the 500,000-token window still had 127,774 tokens free. The responder reported 372,017 tokens and the tool result added an estimated 209. **Removing the tool result would not have fixed it.** The response alone was already 17 tokens past the 372,000 boundary for a model with a 128,000-token output limit.

## Root cause

Pinkshift requires `input + reserve(input, model.maxTokens) < model.contextWindow` (`src/context.ts:17–19`, `src/affinity.ts:64–66`). Here the full output limit dominates: 372,226 + 128,000 = 500,226. Pi’s default reserve of 16,384 puts its native threshold above 483,616 tokens. The virtual router must return a model before Pi can check the routed window (`CONTRIBUTING.md:182`). Waiting for that check cannot rescue a rejected route. Even matching the two reserves would leave a gap at equality: routing rejects equality, while Pi triggers only above its threshold.

For a tool continuation, check the **original responder**, not whether some other model in the catalog fits. Pinkshift distinguishes missing access, unsupported input and insufficient capacity in that order (`src/index.ts:328–342`). A capacity error is not a reason to rotate credentials.

## Solution

Checkpoint at the successful `turn_end`, while Pi still has the completed exchange and before it asks for another route. Test the next working allowance with `fits(input + buffer, model)` so the reserve grows with the projected input. Keep the tool call and result together. Return a compaction draft, not a request to run the turn again (`src/index.ts:259–265`, `src/context.ts:64–101`).

Compare the full before and after projections using the same estimator. Comparing a provider measurement against a local estimate could make an unchanged prompt look smaller. Accept only a smaller, compatible projection that fits, then let Pi route its natural continuation. If no safe route remains, stop rather than replaying the tool (`src/context.ts:142–155`, `CONTRIBUTING.md:190–192`).

## Prevention

Keep the Terra numbers in the offline SDK fixture. Assert one tool execution and one checkpoint on success, and a capacity diagnostic with no checkpoint when compaction is disabled, fails or cannot cut the tail. Exercise a transient retry after the checkpoint: retry the continuation, never the completed tool (`tests/p1-sdk.test.ts:572–608,713–732`).
