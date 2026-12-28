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

The existing limits (three calls, $0.01 total, $0.002 per call, 800 ms, 1200 characters, 64 cached assessments) are provisional safety bounds, **not benchmark-derived optima**. This synthetic fake cannot establish classifier quality, real latency, token usage, prices, workload scaling or a suitable shared agent-tree budget; P5 coordination is not implemented. A real classifier's reported cost and timeouts require separate controlled validation. Follow-up reuse is prefix-based rather than a verified semantic task fingerprint. The benchmark does not validate permission filtering or actual classifier payload size through Pi's route API. Consequently P4-Q1 and data-derived limit selection remain open.
