// Whose size a watched page has while its PC shows it in a pane too (src/main/side-driver/cast-share.ts through
// SideCaster, src/main/workspace-lent.ts), on a manual clock: a PC nobody touched lends the page to the watcher, with
// its box named first; somebody at the PC keeps it until the watcher presses in it; back in the app's window it goes
// home, in another program only once the watcher has stopped too; no box and the end of the watch bring it home.
// Owns: these assertions only. Never: Electron, real pages or timers.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AWAY_MS } from '../../../src/main/side-driver/cast-share.ts';
import { SideCaster } from '../../../src/main/side-driver/caster.ts';
import { SideTab } from '../../../src/main/side-driver/tab.ts';
import { LentPages } from '../../../src/main/workspace-lent.ts';
import { FakeContents } from './side-driver-fakes.ts';

const TAB = 'web-1234';
const VIEW = { width: 984, height: 1280 };

function rig() {
  const clock = { now: 1_000_000 };
  const contents = new FakeContents(clock);
  const tab = new SideTab(TAB, contents, { now: () => clock.now, person: () => {} });
  const here = { touchedAt: clock.now, focused: false };
  const log: string[] = [];
  const lent = new LentPages({ painted: () => true, take: () => { log.push('lent'); return true; }, back: () => log.push('home') });
  const caster = new SideCaster({
    tab: (id) => (id === TAB ? tab : undefined), send: () => {}, now: () => clock.now, setTimer: () => ({}), clearTimer: () => {},
    size: (_id, box) => { log.push(box ? 'box' : 'own'); return true; },
    here: () => ({ idleMs: Math.floor((clock.now - here.touchedAt) / 1000) * 1000, focused: here.focused }),
    lend: (id, on) => lent.lend(id, on), release: (id) => { lent.lend(id, false); },
  });
  const renew = (view: typeof VIEW | undefined = VIEW) => caster.cast({ tab: TAB, on: true, ...(view ? { view } : {}) });
  const mouse = (type: string) => caster.input({ tab: TAB, commands: [{ method: 'Input.dispatchMouseEvent', params: { type, x: 10, y: 20, button: 'left', buttons: 1, clickCount: 1, modifiers: 0 } }] });
  const press = async () => { await mouse('mousePressed'); await mouse('mouseReleased'); };
  return { clock, here, log, caster, renew, press };
}

test('nobody at the PC: the watcher gets the page, its box first; an end of the watch brings it home', async () => {
  const r = rig();
  r.clock.now += AWAY_MS;
  await r.renew();
  assert.deepEqual(r.log, ['box', 'lent']);
  await r.renew();
  assert.deepEqual(r.log, ['box', 'lent'], 'a renewal moves nothing again');
  await r.caster.cast({ tab: TAB, on: false });
  assert.deepEqual(r.log, ['box', 'lent', 'home', 'own']);
});

test('somebody at the PC keeps the page until the watcher presses in it; in the app\'s window again it goes home', async () => {
  const r = rig();
  await r.renew();
  assert.deepEqual(r.log, ['box'], 'only named');
  r.clock.now += 5000;
  await r.press();
  assert.deepEqual(r.log, ['box', 'lent']);
  r.clock.now += 5000; r.here.touchedAt = r.clock.now;
  await r.renew();
  assert.deepEqual(r.log, ['box', 'lent'], 'at work in another program: the watcher goes on');
  r.here.focused = true;
  await r.renew();
  assert.deepEqual(r.log, ['box', 'lent', 'home']);
  r.clock.now += 5000;
  await r.press();
  assert.deepEqual(r.log.slice(3), ['lent'], 'used last by the watcher: theirs again');
});

test('in another program the PC gets the page back once the watcher has stopped too', async () => {
  const r = rig();
  r.clock.now += 5000;
  await r.renew();
  await r.press();
  r.clock.now += AWAY_MS; r.here.touchedAt = r.clock.now;
  await r.renew();
  assert.deepEqual(r.log, ['box', 'lent', 'home']);
});

test('a watcher that names no box holds nothing', async () => {
  const r = rig();
  r.clock.now += AWAY_MS;
  await r.renew();
  await r.caster.cast({ tab: TAB, on: true });
  assert.deepEqual(r.log, ['box', 'lent', 'home', 'own']);
});

test('lent pages: only a painted, loaded one; laid out again it stays, newly shown it does not', () => {
  const can = { painted: false, take: false };
  let home = 0;
  const lent = new LentPages({ painted: () => can.painted, take: () => can.take, back: () => { home++; } });
  assert.equal(lent.lend(TAB, true), false);
  can.painted = true;
  assert.equal(lent.lend(TAB, true), false);
  can.take = true;
  assert.equal(lent.lend(TAB, true), true);
  assert.equal(lent.stays(TAB, false), true);
  assert.equal(lent.stays(TAB, true), false);
  lent.lend(TAB, false);
  assert.equal(home, 0, 'already home');
});
