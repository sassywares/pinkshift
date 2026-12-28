# P4 synthetic learning benchmark

Run from the repository root with Bun and Node 24 (Pi 1.11.0's Node runtime); no provider, credentials, real settings, or session history are used:

```sh
mkdir -p /tmp/sassywares/scratch
timeout 120 bun test tests/learning.test.ts tests/p1-sdk.test.ts
timeout 120 bun build src/learning.ts --target=node --outfile=/tmp/sassywares/scratch/p4-learning.mjs
timeout 180 node tests/p4-benchmark.mjs file:///tmp/sassywares/scratch/p4-learning.mjs
```

The Node benchmark uses `node:sqlite`, checks an actual learner write and reopened read, then inserts one million synthetic observations as SQLite upserts in a transaction into two aggregate rows. Project and model hashes are computed once before timing the seed loop. A fresh learner reads the persisted validated-quality evidence; the test asserts the count and score. This is not a million learner API calls or a million distinct keys. The temporary database is removed afterwards. The fake classifier test covers failure and subsequent new-task classification; the benchmark covers normal classification, exact and follow-up reuse, new tasks and exhaustion. SDK regressions use fake models. This is automated partial evidence for P4-Q1, not a completed manual QA sign-off.

Example on Node v24.22.1: cold evidence read 1.100 ms; one learner write 0.344 ms; million transactional synthetic upserts 689.781 ms; reopened evidence read 0.283 ms; fake assessment sequence 0.518 ms; SQLite database 12,288 bytes. Three fake calls used 153 recorded prompt characters in this synthetic callback, estimated $0.003 and reported $0, with two reuses and two exhausted decisions. The callback is not the Pi classifier API and its character count is not a measurement of the actual classifier payload or tokens. Timings vary by machine and filesystem; storage grows with distinct project/model/assessment/outcome keys, not observation count alone. Seeding bypasses learner writes and does not measure concurrent writes or operational overhead at a million distinct keys.

The workload sweep models ten independent ambiguous requests per child at $0.001 and 800 ms each, applying the actual root-prompt formula; it does not execute tree calls or simulate reuse, contention, overruns or provider billing. On Node v24.22.1, a 57-character root yielded 3 calls / $0.006 / 2,400 ms, admitting 3 of 10. A 1,970-character, 20-step root yielded 20 calls / $0.04 / 16,000 ms, admitting 10 of 10; with the same root and 100 children it still admitted 20 of 1,000. Cold and million-observation histories produced identical limits. These synthetic demand/coverage tradeoffs motivate the finite policy, not a claim of statistical optimality.

The shared root policy uses the greater of root prompt length rounded up per 500 characters (capped at 15,000) or the number of numbered/bulleted lines (capped at 30), clamped to 3–30 calls; each call contributes $0.002 and 800 ms to the shared admission caps. The first routed root prompt fixes the pool; fan-out, later turns and history cannot grow it. Per-call estimates remain bounded at $0.002, inputs at 1,200 characters and classifier wait at 800 ms. No per-child pool is added. Cost and latency are aggregate admission reservations, not invoice or wall-clock guarantees. Unknown charges remain reserved and timeout does not establish cancellation. This synthetic model cannot establish classifier quality, real latency, token usage, pricing, optimal budgets, permission filtering or actual Pi classifier payload size. Real-provider validation and P4-Q1 remain open.
