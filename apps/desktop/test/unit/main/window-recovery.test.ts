// The window's crash rule (main/window-recovery.ts): a crash reloads, more than MAX_RELOADS within WINDOW_MS
// stops and asks; a clean exit or a killed process is left alone; a blocked renderer is never retried.

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAX_RELOADS, PageReload, RendererRecovery, WINDOW_MS, stuckDialog } from '../../../src/main/window-recovery.ts';

test('a crash reloads; too many within a minute stop and ask; reset starts over', () => {
  let now = 0;
  const recovery = new RendererRecovery({ now: () => now });
  for (let i = 0; i < MAX_RELOADS; i++) assert.equal(recovery.gone('crashed').kind, 'reload');
  assert.deepEqual(recovery.gone('oom'), { kind: 'stuck', why: 'repeated' });
  recovery.reset();
  assert.equal(recovery.gone('crashed').kind, 'reload');
  now += WINDOW_MS;
  for (let i = 0; i < MAX_RELOADS - 1; i++) assert.equal(recovery.gone('crashed').kind, 'reload', 'older crashes are forgotten');
});

test('clean exits and killed processes are left alone; a blocked renderer is never retried', () => {
  const recovery = new RendererRecovery({ now: () => 0 });
  assert.equal(recovery.gone('clean-exit').kind, 'ignore');
  assert.equal(recovery.gone('killed').kind, 'ignore');
  assert.deepEqual(recovery.gone('integrity-failure'), { kind: 'stuck', why: 'blocked' });
  assert.match(stuckDialog('blocked').detail, /blocked the window's code/);
  assert.deepEqual(stuckDialog('repeated').buttons, ['Try again', 'Close window']);
});

// PageReload: the one way the page is loaded; a pending delayed reload never adds a second load.
function reloader(alive = () => true) {
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout'] });
  const loads: string[] = [];
  const logs: string[] = [];
  let now = 0;
  const recovery = new RendererRecovery({ now: () => now });
  const reload = new PageReload({ recovery, load: () => { loads.push('load'); return Promise.resolve(); }, alive, log: (line) => logs.push(line) });
  return { reload, recovery, loads, logs };
}

test('a crash reload waits its delay; an asked-for reload meanwhile loads once and the waiting one is gone', () => {
  const { reload, loads } = reloader();
  reload.run({ delayMs: 1000 });
  assert.equal(loads.length, 0);
  reload.run({ fresh: true });
  assert.equal(loads.length, 1);
  mock.timers.tick(5000);
  assert.equal(loads.length, 1, 'one failure never loads the page twice');
  mock.timers.reset();
});

test('closing the window drops a waiting reload; a destroyed window is not loaded', () => {
  const closed = reloader();
  closed.reload.run({ delayMs: 1000 });
  closed.reload.cancel();
  mock.timers.tick(5000);
  assert.equal(closed.loads.length, 0);
  let alive = true;
  const gone = reloader(() => alive);
  gone.reload.run({ delayMs: 1000 });
  alive = false;
  mock.timers.tick(5000);
  assert.equal(gone.loads.length, 0);
  mock.timers.reset();
});

test('only a fresh reload resets the crash count', () => {
  const { reload, recovery } = reloader();
  for (let i = 0; i < MAX_RELOADS; i++) recovery.gone('crashed');
  reload.run({ delayMs: 1000 });
  assert.equal(recovery.gone('crashed').kind, 'stuck', 'a crash reload keeps the budget');
  reload.run({ fresh: true });
  assert.equal(recovery.gone('crashed').kind, 'reload');
  mock.timers.reset();
});

test('window.ts loads the page through PageReload only', () => {
  const source = readFileSync(new URL('../../../src/main/window.ts', import.meta.url), 'utf8');
  assert.equal(source.match(/loadURL\(/g)?.length, 1);
  assert.doesNotMatch(source, /recovery\.reset\(/);
});