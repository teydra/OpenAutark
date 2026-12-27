// The look that lets a still company rest (main/company-rest.ts): main's own reasons, the wake helper it needs, and what
// happens when an answer is missing or the end is refused. The rule itself: test/unit/shared/company-rest.test.ts.

import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { mainReasons, REST_LOOK_MS, watchRest, type CompanyRestDeps } from '../../../src/main/company-rest.ts';
import { WAKE_FILE } from '../../../src/main/sleeper.ts';
import { REST_AFTER_MS } from '../../../src/shared/model/company-rest.ts';

const LOOKS = REST_AFTER_MS / REST_LOOK_MS;
type Answer = Awaited<ReturnType<CompanyRestDeps['ask']>>;
const quiet: Answer = { busy: [], next: null, mark: 'a', awake: false };

/** A closed company with everything it needs to rest; `patch` changes one thing. */
function closed(patch: Partial<CompanyRestDeps> = {}) {
  let time = Date.UTC(2026, 11, 23, 12);
  let armed: { fn(): void; ms: number } | undefined;
  const rests: boolean[] = [], lines: string[] = [];
  const count = { asked: 0 };
  const deps: CompanyRestDeps = {
    packaged: true,
    waker: { script: 'sleeper.js', helper: 'WakeHelper.exe', dataDir: 'data' } as CompanyRestDeps['waker'],
    holds: async () => true, wakeHelper: () => true, window: () => false, bubble: () => false, passingScreen: false, unseen: false, appImage: false, updating: () => false,
    ask: async () => quiet,
    rest: (awake) => { rests.push(awake); return true; },
    log: (line) => { lines.push(line); },
    now: () => time, exists: () => true,
    setTimer: (fn: () => void, ms: number) => { armed = { fn, ms }; return armed; },
    clearTimer: () => { armed = undefined; },
    ...patch,
  } as CompanyRestDeps;
  const ask = deps.ask;
  deps.ask = (still) => { count.asked++; return ask(still); };
  const watch = watchRest(deps);
  return {
    deps, rests, lines, count, watch, armed: () => armed,
    /** `n` looks, one a minute, each started by its own timer. */
    looks: async (n: number) => {
      for (let i = 0; i < n; i++) {
        time += REST_LOOK_MS;
        const due = armed;
        armed = undefined;
        due?.fn();
        for (let turn = 0; turn < 5; turn++) await new Promise<void>((resolve) => setImmediate(resolve));
      }
    },
  };
}

test('a closed company that stands still ends once after 30 minutes, and looks no more', async () => {
  const c = closed();
  assert.equal(c.armed()?.ms, REST_LOOK_MS);
  await c.looks(LOOKS);
  assert.deepEqual(c.rests, [], '29 minutes since the first look');
  await c.looks(1);
  assert.deepEqual(c.rests, [false]);
  assert.equal(c.armed(), undefined);
  await c.looks(LOOKS * 2);
  assert.deepEqual(c.rests, [false]);
});

test('main sees its own reasons: window, bubble, update, a screen that would end with it, an AppImage', async () => {
  assert.deepEqual(mainReasons(closed().deps), []);
  for (const [patch, word] of [[{ window: () => true }, 'window'], [{ bubble: () => true }, 'bubble'], [{ updating: () => true }, 'update'], [{ passingScreen: true }, 'passing-screen'], [{ appImage: true }, 'app-image']] as const) {
    const c = closed(patch);
    assert.deepEqual(mainReasons(c.deps), [word]);
    await c.looks(LOOKS * 3);
    assert.deepEqual(c.rests, [], word);
  }
});

test('while the window is open the runtime is not even asked, and closing it starts the 30 minutes', async () => {
  let open = false;
  const c = closed({ window: () => open });
  await c.looks(LOOKS - 5);
  open = true;
  const before = c.count.asked;
  await c.looks(3);
  assert.equal(c.count.asked, before);
  open = false;
  await c.looks(LOOKS);
  assert.deepEqual(c.rests, []);
  await c.looks(1);
  assert.deepEqual(c.rests, [false]);
});

test('on a virtual screen of ours an open window keeps nothing awake: nobody sees it or can close it', async () => {
  const c = closed({ window: () => true, unseen: true });
  assert.deepEqual(mainReasons(c.deps), []);
  await c.looks(LOOKS + 1);
  assert.deepEqual(c.rests, [false]);
});

test('without a wake helper to bring it back it never rests', async () => {
  const waker = (patch: object) => ({ waker: { script: 'sleeper.js', helper: 'WakeHelper.exe', dataDir: 'data', ...patch } as CompanyRestDeps['waker'] });
  const missing: Array<[string, Partial<CompanyRestDeps>]> = [
    ['"Wake while closed" is off', { wakeHelper: () => false }],
    ['the settings are not loaded yet', { wakeHelper: () => undefined }],
    ['no program to start', waker({ script: undefined, helper: undefined })],
    ['no wake file', { exists: (file) => file !== path.join('data', WAKE_FILE) }],
  ];
  for (const [name, patch] of missing) {
    const c = closed(patch);
    assert.deepEqual(mainReasons(c.deps), ['no-helper'], name);
    await c.looks(LOOKS * 3);
    assert.deepEqual(c.rests, [], name);
  }
  const script = closed(waker({ helper: undefined }));
  await script.looks(LOOKS + 1);
  assert.deepEqual(script.rests, [false], 'the script alone is a helper too');
});

test('"Keep this PC awake" goes on only with a native helper that runs', async () => {
  const ask = async () => ({ ...quiet, awake: true });
  const native = closed({ ask });
  await native.looks(LOOKS + 1);
  assert.deepEqual(native.rests, [true], 'the end is told to keep the PC awake');
  for (const [name, holds] of [['refused by Windows', async () => false], ['no answer', async () => { throw new Error('no answer'); }]] as const) {
    let asked = 0;
    const refused = closed({ ask, holds: () => { asked++; return holds(); } });
    await refused.looks(LOOKS * 3);
    assert.deepEqual(refused.rests, [], name);
    assert.match(refused.lines.join('\n'), /keep-awake/);
    assert.equal(asked, 1, 'one try for this run: Windows may show a notice at each');
  }
  let tried = 0;
  const off = closed({ holds: async () => { tried++; return false; } });
  await off.looks(LOOKS + 1);
  assert.deepEqual([off.rests, tried], [[false], 0], 'the setting is off: the helper is not tried, and the company rests');
});

test('a runtime that is busy or does not answer keeps the company up', async () => {
  const busy = closed({ ask: async () => ({ ...quiet, busy: ['call'] }) });
  await busy.looks(LOOKS * 3);
  assert.deepEqual(busy.rests, []);
  assert.match(busy.lines[0]!, /kept awake by call/);

  let minute = 0;
  const once = closed({ ask: async () => { if (++minute === 20) throw new Error('no answer'); return quiet; } });
  await once.looks(LOOKS + 1);
  assert.deepEqual(once.rests, [], 'one missing answer starts the time again');
  await once.looks(20);
  assert.deepEqual(once.rests, [false]);
});

test('the runtime hears whether the last look found nothing, its own reasons in main included', async () => {
  let bubble = true;
  const told: boolean[] = [];
  const c = closed({ bubble: () => bubble, ask: async (still) => { told.push(still); return quiet; } });
  await c.looks(3);
  bubble = false;
  await c.looks(2);
  bubble = true;
  await c.looks(2);
  assert.deepEqual(told, [false, false, false, false, true, true, false]);
});

test('what opens while the runtime answers still counts', async () => {
  let open = false, asks = 0;
  const c = closed({ window: () => open, ask: async () => { if (++asks === LOOKS + 1) open = true; return quiet; } });
  await c.looks(LOOKS + 1);
  assert.deepEqual(c.rests, []);
});

test('a refused end starts the time again; a stopped watch never ends anything', async () => {
  let tries = 0;
  const refused = closed({ rest: () => { tries++; return false; } });
  await refused.looks(LOOKS + 1);
  assert.equal(tries, 1);
  await refused.looks(LOOKS);
  assert.equal(tries, 1);
  await refused.looks(1);
  assert.equal(tries, 2);

  const stopped = closed();
  await stopped.looks(LOOKS);
  stopped.watch.stop();
  assert.equal(stopped.armed(), undefined);
  await stopped.watch.look();
  assert.deepEqual(stopped.rests, []);
});

test("a developer's own run never rests", async () => {
  const c = closed({ packaged: false });
  assert.equal(c.armed(), undefined);
  await c.looks(LOOKS * 3);
  assert.deepEqual(c.rests, []);
});
