// Owns: running one piece of work again and again on a fresh temporary PC, stopped at its first change on the disk, then at its
// second and so on until it comes through (stopped-worker.mjs), with a look at each PC it left. Never: a real company folder.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import type { App } from '../../../src/runtime/root/person.ts';

const WORKER = path.join(import.meta.dirname, 'stopped-worker.mjs');
const MOST = 80;

export interface Work { work: 'notes' | 'create' | 'join'; app: App; input: unknown; on: boolean }

/** `look` gets the PC as the stopped work left it. Answers with the number of places it was stopped at. */
export function stoppedEverywhere<P>(make: () => P, workOn: (pc: P) => Work, look: (pc: P, stopAt: number) => void): number {
  for (let stopAt = 1; stopAt <= MOST; stopAt++) {
    const pc = make();
    const { stdout, stderr, status } = spawnSync(process.execPath, ['--no-warnings', WORKER, JSON.stringify({ ...workOn(pc), stopAt })], { encoding: 'utf8', timeout: 60_000 });
    if (status === 0) {
      assert.match(stdout, /^done after \d+$/);
      look(pc, 0);
      return stopAt - 1;
    }
    assert.equal(stdout, 'stopped', `an error of its own, not the stop: ${stderr}`);
    look(pc, stopAt);
  }
  throw new Error(`still changing the disk after ${MOST} changes`);
}
