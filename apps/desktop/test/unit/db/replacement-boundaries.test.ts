import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { spawnSync } from '../../../src/host/child-process.ts';

const child = fileURLToPath(new URL('./replacement-boundary-child.mjs', import.meta.url));
// Pin counts so a missing flush or move cannot quietly shrink the matrix.
// Restore and import are the replacing entries left (repair restore and old-profile moves removed, D2 20.12.2026).
const scenarios = { restore: [55, 19], import: [39, 17] };

for (const [action, expected] of Object.entries(scenarios)) {
  test(action + ' restarts after each replacement boundary', { skip: process.platform !== 'linux' }, t => {
    const record = 'first/restore-result.json';
    const outcomes = { old: 0, new: 0, refused: 0 };
    function attempt(mode: string, prefix: string[] = []) {
      const { bavail, bsize } = fs.statfsSync(os.tmpdir());
      assert.ok(bavail * bsize > 15 * 2 ** 30 + 16 * 2 ** 20, 'temporary disk reserve');
      const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-boundary-'));
      try {
        function run(step: string, ...args: string[]) {
          const output = path.join(cwd, step + '.trace');
          const fd = fs.openSync(output, 'wx');
          const proc = spawnSync(process.execPath, [child, action, step, String(prefix.length), ...args], {
            cwd, stdio: ['ignore', fd, 'inherit'], timeout: 15000,
          });
          fs.closeSync(fd);
          if (proc.error) throw proc.error;
          const context = [step, prefix.length, prefix.at(-1)].join(' ');
          if (step === 'kill') assert.equal(proc.signal, 'SIGKILL', context);
          else assert.equal(proc.status, 0, context);
          return fs.readFileSync(output, 'utf8').trim();
        }
        const events = run(mode).split('\n');
        if (mode !== 'trace') assert.deepEqual(events.slice(0, prefix.length), prefix);
        const intent = ' .first.workforce-replacing';
        // Faults occur before the attempted operation, kills after it.
        const done = mode === 'error' ? events.slice(0, -1) : events;
        const started = done.includes('file' + intent);
        const cleared = done.includes('unlinkSync' + intent);
        const outcome = started && !cleared ? 'refused' : cleared ? 'new' : 'old';
        const published = done.includes('renameSync ' + record);
        run('restart-' + mode, outcome, published ? 'published' : 'pending');
        outcomes[outcome]++;
        return events;
      } finally {
        fs.rmSync(cwd, { recursive: true, force: true });
      }
    }

    const events = attempt('trace');
    const directory = (event: string) => event.startsWith('directory ');
    assert.deepEqual([events.length, events.filter(directory).length], expected);
    assert.deepEqual(events.slice(-6), [
      'file ' + record + '.replacing', 'writeFileSync ' + record + '.replacing',
      'renameSync ' + record, 'directory first', 'unlinkSync .first.workforce-replacing', 'directory .',
    ]);
    let errors = 0;
    for (const [i, event] of events.entries()) {
      const prefix = events.slice(0, i + 1);
      attempt('kill', prefix);
      if (directory(event) || (['file ' + record + '.replacing', 'renameSync ' + record, 'unlinkSync .first.workforce-replacing'].includes(event))) {
        attempt('error', prefix);
        errors++;
      }
    }
    t.diagnostic(JSON.stringify({ crashes: events.length, errors, ...outcomes }));
  });
}
