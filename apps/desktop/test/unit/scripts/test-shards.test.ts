// The split of the test files over the shards of a CI round (test/shards/test-shards.mjs, .github/workflows/build.yml).
// Owns: the proof that the shards of the workflow together run every test file exactly once. Never: runs those tests.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { SETS, filesOf, split, timesFromLogs, timesOf, type TestSet } from '../../shards/test-shards.mjs';

const workflow = readFileSync(path.join('..', '..', '.github', 'workflows', 'build.yml'), 'utf8').replaceAll('\r\n', '\n');

// The shards of a job, as the workflow's matrix names them.
function shardsOf(set: TestSet): number {
  const job = new RegExp(`\\n  ${set}:\\n[\\s\\S]*?\\n        shard: \\[([\\d, ]+)\\]\\n[\\s\\S]*?test-shards\\.mjs ${set} "\\$SHARD" "\\$TOTAL"`).exec(workflow);
  assert.ok(job, `build.yml: the job ${set} takes its files from test-shards.mjs`);
  const shards = job[1].split(',').map(Number);
  assert.deepEqual(shards, shards.map((_, at) => at + 1), 'the shards are numbered 1 to N');
  return shards.length;
}

for (const set of Object.keys(SETS) as TestSet[]) {
  test(`the ${set} shards of the workflow run every file of ${SETS[set]} exactly once, and none of them is empty`, () => {
    const all = globSync(SETS[set]).map((file) => file.replaceAll('\\', '/')).sort();
    assert.ok(all.length > 50, 'the glob finds the files');
    const shards = shardsOf(set);
    const run: string[] = [];
    for (let shard = 1; shard <= shards; shard++) {
      const printed = spawnSync(process.execPath, ['test/shards/test-shards.mjs', set, String(shard), String(shards)], { encoding: 'utf8' });
      assert.equal(printed.status, 0, printed.stderr);
      const files = printed.stdout.trimEnd().split('\n');
      assert.ok(files[0], `shard ${shard} has files`);
      run.push(...files);
    }
    assert.deepEqual(run.sort(), all);
  });
}

test('a new test file runs without being listed; more shards than files, or no such shard, is an error', () => {
  const times = { other: 2, files: { 'test/unit/slow.test.ts': 10, 'test/unit/gone.test.ts': 99 } };
  const files = ['test/unit/a.test.ts', 'test/unit/b.test.ts', 'test/unit/new.test.ts', 'test/unit/slow.test.ts'];
  const shards = split(files, times, 2);
  assert.deepEqual(shards.map((shard) => shard.files), [['test/unit/slow.test.ts'], ['test/unit/a.test.ts', 'test/unit/b.test.ts', 'test/unit/new.test.ts']]);
  assert.throws(() => split(files, times, 5), /shards empty/);
  assert.throws(() => split(files, times, 0), /not a number of shards/);
  const beyond = spawnSync(process.execPath, ['test/shards/test-shards.mjs', 'window', '7', '6'], { encoding: 'utf8' });
  assert.notEqual(beyond.status, 0);
  assert.equal(beyond.stdout, '');
});

test('the listed times and the ones read from a round\'s log have the shape the split expects', () => {
  for (const set of Object.keys(SETS) as TestSet[]) {
    const times = timesOf(set);
    assert.ok(times.other > 0);
    for (const seconds of Object.values(times.files)) assert.ok(seconds > 0);
    assert.ok(filesOf(set).some((file) => file in times.files), 'the table names files that exist');
  }
  const log = '2026-12-26T20:00:00.0Z test-file-time 12.5 test/unit/a.test.ts\n2026-12-26T20:00:01.0Z test-file-time 3.0 test/ui/b-window.test.mjs\nother\n';
  assert.deepEqual([...timesFromLogs([log])], [['test/unit/a.test.ts', 12.5], ['test/ui/b-window.test.mjs', 3]]);
});
