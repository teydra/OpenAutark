// R22 (main/side-driver/hung.ts, cdp.ts): a side tab whose renderer hung is restarted – its renderer ended, the page
// loaded again once the old one is gone – and the timed-out command tells the agent so in one line. Hung: Electron's
// hang monitor said 'unresponsive' and a command timed out, or MISSES commands in a row timed out. Not hung: one slow
// answer, a tab whose DevTools are open, a second hang within RESTART_GAP_MS. A fake debugger whose page never answers
// one method, and mocked timers.
// Owns: these assertions only. Never: a real page.

import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { TabCdp } from '../../../src/main/side-driver/cdp.ts';
import { HUNG_RESTARTED, MISSES, RESTART_GAP_MS } from '../../../src/main/side-driver/hung.ts';
import { FakeContents } from './side-driver-fakes.ts';

const BUSY = 'The page did not answer in time – it may be busy; try again.';
const COMMAND_MS = 10_000;

class HungContents extends FakeContents {
  readonly events = new Map<string, Set<(...args: any[]) => void>>();
  crashed = 0;
  reloads = 0;
  devtools = false;
  /** The old renderer reports it is gone when it is ended (false: it never says so). */
  reportsGone = true;
  on(event: string, listener: (...args: any[]) => void): this {
    let set = this.events.get(event);
    if (!set) this.events.set(event, (set = new Set()));
    set.add(listener);
    return this;
  }
  removeListener(event: string, listener: (...args: any[]) => void): this { this.events.get(event)?.delete(listener); return this; }
  fire(event: string): void { for (const listener of [...(this.events.get(event) ?? [])]) listener({}, { reason: 'killed' }); }
  forcefullyCrashRenderer(): void { this.crashed++; if (this.reportsGone) queueMicrotask(() => this.fire('render-process-gone')); }
  reload(): void { this.reloads++; }
  override isDevToolsOpened(): boolean { return this.devtools; }
}

function rig() {
  const clock = { now: 0 };
  const contents = new HungContents(clock);
  let hanging = true;
  contents.debugger.handlers['Runtime.evaluate'] = () => (hanging ? new Promise(() => {}) : { result: { value: 1 } });
  const cdp = new TabCdp(contents);
  const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };
  /** One command; the clock runs past its time limit; its error text (or 'answered'). */
  const command = async (): Promise<string> => {
    const sent = cdp.send('Runtime.evaluate', { expression: '1' }).then(() => 'answered', (error: Error) => error.message);
    await flush();
    mock.timers.tick(COMMAND_MS);
    await flush();
    return sent;
  };
  return { contents, cdp, command, flush, answer: (on: boolean) => { hanging = !on; } };
}

test('MISSES timed-out commands in a row: the tab is restarted and the last one says so; the reload waits for the old renderer to go', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const t = rig();
    for (let i = 1; i < MISSES; i++) assert.equal(await t.command(), BUSY);
    assert.equal(t.contents.crashed, 0);
    assert.equal(await t.command(), HUNG_RESTARTED);
    assert.equal(t.contents.crashed, 1);
    await t.flush();
    assert.equal(t.contents.reloads, 1, 'reloaded after render-process-gone');
    assert.equal(t.contents.events.get('render-process-gone')?.size ?? 0, 0, 'its listener is gone again');
    t.cdp.dispose();
  } finally { mock.timers.reset(); }
});

test('Electron\'s "unresponsive" and one timed-out command restart at once; "responsive" in between does not', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const t = rig();
    t.contents.fire('unresponsive');
    t.contents.fire('responsive');
    assert.equal(await t.command(), BUSY, 'it answered again in time');
    t.contents.fire('unresponsive');
    assert.equal(await t.command(), HUNG_RESTARTED);
    assert.equal(t.contents.crashed, 1);
  } finally { mock.timers.reset(); }
});

test('not hung: an answer between timeouts, open DevTools, a second hang within the gap; one that never reports gone still reloads', async () => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  try {
    const t = rig();
    for (let i = 1; i < MISSES; i++) await t.command();
    t.answer(true);
    assert.equal(await t.command(), 'answered');
    t.answer(false);
    for (let i = 1; i < MISSES; i++) assert.equal(await t.command(), BUSY, 'the answer started the count again');

    t.contents.devtools = true;
    assert.equal(await t.command(), 'The page did not answer in time – it may be paused in its DevTools.');
    t.contents.devtools = false;
    assert.equal(t.contents.crashed, 0);

    t.contents.reportsGone = false;
    t.contents.fire('unresponsive');
    assert.equal(await t.command(), HUNG_RESTARTED);
    assert.equal(t.contents.reloads, 0, 'waits for the old renderer to go');
    mock.timers.tick(3_000);
    assert.equal(t.contents.reloads, 1, 'reloads after 3 s anyway');

    t.contents.fire('unresponsive');
    assert.equal(await t.command(), BUSY, 'no second restart within the gap');
    mock.timers.tick(RESTART_GAP_MS);
    t.contents.fire('unresponsive');
    assert.equal(await t.command(), HUNG_RESTARTED, 'after the gap again');
    assert.equal(t.contents.crashed, 2);
  } finally { mock.timers.reset(); }
});
