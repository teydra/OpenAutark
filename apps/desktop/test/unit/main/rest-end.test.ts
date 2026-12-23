// The end of a company that stood still (main/shutdown.ts rest, asked by main/company-rest.ts): the same orderly quit as a
// person's – release, drafts, goodbye, runtime, wake helper, tray, launcher task – with the run state saying that it rests
// and the goodbye telling the linked PCs so. An update, an install or a quit under way goes first: then nothing happens
// and the watch hears that it does not rest.
// Owns: these assertions only. Never: Electron, a helper process or a runtime (stop-harness.ts).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readRunState } from '../../../src/main/launcher.ts';
import { stopHarness } from './stop-harness.ts';

const tmp = (t: TestContext) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'rest-end-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('a rest is an orderly end: everything is saved, the linked PCs hear it, and the wake helper takes over', async (t) => {
  const dir = tmp(t);
  const byes: unknown[][] = [];
  const h = stopHarness(dir, { bye: async (reason, _ms, rests) => { byes.push([reason, rests]); h.calls.push(reason); return { sleeper: true }; } });
  assert.equal(h.stop.rest(false), true);
  await h.done;
  assert.deepEqual(h.calls, ['commit', 'disable-gpu-process-crash-limit', 'drafts', 'quit', 'stop', 'helper', 'power', 'tray', 'due:rest', 'finished']);
  assert.deepEqual(byes, [['quit', true]]);
  assert.ok(h.lines.includes('quitting: rest'), h.lines.join('\n'));
  const run = readRunState(dir);
  assert.equal(run?.state, 'quit');
  assert.equal(run?.by, 'rest');
  assert.equal('awake' in run!, false, 'the PC may sleep');
});

test('a company that keeps its PC awake says so to the helper that goes on for it', async (t) => {
  const dir = tmp(t);
  const h = stopHarness(dir);
  assert.equal(h.stop.rest(true), true);
  await h.done;
  assert.equal(readRunState(dir)?.awake, true);
});

test('the helper starts even when no linked PC answered the goodbye', async (t) => {
  const h = stopHarness(tmp(t), { bye: async () => { throw new Error('no answer'); } });
  assert.equal(h.stop.rest(false), true);
  await h.done;
  assert.ok(h.calls.includes('helper'));
});

test('a person\'s quit tells the linked PCs nothing of a rest', async (t) => {
  const byes: unknown[][] = [];
  const h = stopHarness(tmp(t), { bye: async (reason, _ms, rests) => { byes.push([reason, Boolean(rests)]); return { sleeper: true }; } });
  h.stop.requestStop('person');
  await h.done;
  assert.deepEqual(byes, [['quit', false]]);
});

test('an install in progress, an update ready to go and a quit under way go first: no rest, nothing written', async (t) => {
  const installing = stopHarness(tmp(t), { installLockTime: () => 0 });
  assert.equal(installing.stop.rest(false), false);
  assert.deepEqual([installing.calls, installing.writes(), installing.marks.by], [[], 0, undefined]);

  const updating = stopHarness(tmp(t), { updates: { phase: 'drained', commitQuit() { throw new Error('not a quit'); } } });
  assert.equal(updating.stop.rest(false), false);
  assert.deepEqual([updating.calls, updating.writes(), updating.marks.by], [[], 0, undefined]);

  const quitting = stopHarness(tmp(t));
  quitting.stop.requestStop('person');
  assert.equal(quitting.stop.rest(false), false);
  await quitting.done;
  assert.equal(quitting.marks.by, 'person', 'the person closed it, and it stays closed');
});
