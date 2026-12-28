// Run with Node 24 after bundling learning.ts; all data is disposable and synthetic.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';

const { RouterLearning, CAPS, counters } = await import(process.argv[2]);
const dir = mkdtempSync('/tmp/sassywares/scratch/p4-bench-');
const project = '/synthetic/project', model = 'fake/model';
const hash = value => createHash('sha256').update(value).digest('hex');
const prompt = 'Consider this task with several possible approaches';
const measure = async fn => { const start = performance.now(); const result = await fn(); return { ms: +(performance.now() - start).toFixed(3), result }; };
try {
  const cold = new RouterLearning(dir, project);
  const coldRead = await measure(() => cold.evidence([model], 'complex'));
  assert.equal(coldRead.result.get(model), 0);
  const writeBefore = counters.storageWrites;
  const write = await measure(() => cold.observe('fake/write-check', 'complex', 'validated-good'));
  assert.equal(counters.storageWrites, writeBefore + 1);
  assert.ok((await new RouterLearning(dir, project).evidence(['fake/write-check'], 'complex')).get('fake/write-check') > 0);
  const seed = new DatabaseSync(join(dir, 'learning.db'));
  seed.exec('DELETE FROM observations');
  const insert = seed.prepare('INSERT INTO observations VALUES (?, ?, ?, ?, 1) ON CONFLICT(project, model, assessment, outcome) DO UPDATE SET n=n+1');
  const projectHash = hash(project), modelHash = hash(model);
  const seedTime = await measure(() => {
    seed.exec('BEGIN');
    for (let i = 0; i < 1_000_000; i++) insert.run(projectHash, modelHash, 'complex', i % 2 ? 'validated-good' : 'success');
    seed.exec('COMMIT');
  });
  assert.equal(seed.prepare('SELECT SUM(n) AS n FROM observations').get().n, 1_000_000);
  seed.close();
  const warm = new RouterLearning(dir, project);
  const warmRead = await measure(() => warm.evidence([model], 'complex'));
  assert.ok(warmRead.result.get(model) > 1.99);
  const before = { ...counters };
  let invocations = 0, chars = 0;
  const classify = async () => { invocations++; chars += prompt.length; return 'complex'; };
  const assessment = await measure(async () => {
    assert.equal(await warm.assess(prompt, classify, 0.001), 'complex');
    assert.equal(await warm.assess(prompt, classify, 0.001), 'complex');
    assert.equal(await warm.assess('also follow up', classify, 0.001), 'complex');
    for (let i = 0; i < CAPS.calls + 1; i++) await warm.assess(`Consider another task with various approaches number ${i}`, classify, 0.001);
  });
  assert.equal(invocations, CAPS.calls);
  assert.ok(counters.exhausted > before.exhausted);
  assert.equal(counters.storageFailures, before.storageFailures);
  console.log(JSON.stringify({ runtime: process.version, caps: CAPS, coldReadMs: coldRead.ms, observationWriteMs: write.ms, millionSeedMs: seedTime.ms, millionReadMs: warmRead.ms, assessmentMs: assessment.ms, databaseBytes: statSync(join(dir, 'learning.db')).size, aggregateRows: 2, observations: 1_000_000, fakeCalls: invocations, fakePromptChars: chars, estimatedDollars: counters.estimatedDollars - before.estimatedDollars, reportedDollars: counters.reportedDollars - before.reportedDollars, reused: counters.reused - before.reused, exhausted: counters.exhausted - before.exhausted, storageFailures: counters.storageFailures - before.storageFailures }, null, 2));
} finally { rmSync(dir, { recursive: true, force: true }); }
