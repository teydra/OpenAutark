// wf.on('state'), the whole way inside the window: what a plugin's code writes reaches its open dashboards by itself. The
// window's side (plugins/live-state.ts), the frame and the helper in it run for real (wf-view.ts), and so does the rule
// when the runtime tells (runtime/plugins/kept.ts). The store and the connection between them stand in, with a delay.
// Who hears the event over a real connection is in test/unit/plugins/kept.test.ts.
// Owns: these assertions. Never: a runtime.

import assert from 'node:assert/strict';
import { tellKept } from '../../../src/runtime/plugins/kept.ts';
import { test } from '../../helpers/esbuild-gate.ts';
import { plain, view, type Connection } from './wf-view.ts';

const wait = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms); });
/** Longer than the runtime's gap and a few answers. */
const QUIET = 450;

/** What several windows of one Autark share: the values and who listens. `late`: how long an answer takes. */
function runtime(late = 5) {
  const kept = new Map<string, string>();
  const heard = new Set<(data: { id: string }) => void>();
  const opened = new Set<() => void>();
  const at = { late, reads: 0, told: 0, refuses: false, online: true };
  const bus = { emit: (_event: string, data: unknown) => { at.told += 1; if (at.online) for (const fn of heard) fn(data as { id: string }); } } as unknown as Parameters<typeof tellKept>[0];
  /** As plugins.keep does it. */
  const keep = (id: string, state: unknown): void => { kept.set(id, JSON.stringify(state ?? null)); tellKept(bus, id); };
  const connection: Connection = {
    call: async (method, { id, state }) => {
      if (method === 'plugins.keep') {
        await wait(at.late);
        if (at.refuses) throw new Error('This value is too large.');
        keep(id, state);
        await wait(at.late);
        return { ok: true };
      }
      assert.equal(method, 'plugins.state');
      at.reads += 1;
      const now = kept.get(id); // as it is when the call arrives; the answer takes its time
      await wait(at.late);
      return { state: now === undefined ? null : JSON.parse(now) as unknown };
    },
    on: (event, fn) => { assert.equal(event, 'plugins.kept'); heard.add(fn); return () => heard.delete(fn); },
    onOpen: (fn) => { opened.add(fn); return () => opened.delete(fn); },
  };
  const open = async (id: string) => {
    const { wf, close } = await view({ live: { id, connection } });
    const news: unknown[] = [];
    wf.on('state', (value) => { news.push(plain(value)); });
    return { wf, close, news };
  };
  return { at, keep, open, value: (id: string) => kept.get(id), listening: () => heard.size, reconnect: () => { at.online = true; for (const fn of opened) fn(); } };
}

test('twenty values in one second: the page ends with the newest, hears a few on the way, and another plugin\'s page none', async () => {
  const there = runtime();
  const [garden, second, weather] = [await there.open('garden'), await there.open('garden'), await there.open('weather')];
  for (let n = 1; n <= 20; n += 1) { there.keep('garden', { n }); await wait(50); }
  await wait(QUIET);
  for (const { news } of [garden, second]) {
    assert.deepEqual(news.at(-1), { n: 20 });
    assert.ok(news.length >= 3 && news.length <= 7, `${news.length} pieces of news in a second`);
    const order = news.map((one) => (one as { n: number }).n);
    assert.deepEqual(order, [...order].sort((a, b) => a - b), 'never an older one after a newer');
  }
  assert.deepEqual(weather.news, []);
  assert.ok(there.at.told <= 7, `${there.at.told} words from the runtime`);
});

test('a single value comes at once, null as undefined like wf.state.get gives it, and the same value again is no news', async () => {
  const there = runtime();
  const { wf, news } = await there.open('garden');
  assert.equal(await wf.state.get(), undefined);
  there.keep('garden', 'beans');
  await wait(100);
  assert.deepEqual(news, ['beans']);
  await wait(QUIET);
  there.keep('garden', 'beans');
  await wait(QUIET);
  assert.deepEqual(news, ['beans']);
  there.keep('garden', null);
  await wait(QUIET);
  assert.deepEqual(news, ['beans', undefined]);
});

test('its own write is no news to a page, the same page in another window hears it', async () => {
  const there = runtime(20);
  const [here, other] = [await there.open('garden'), await there.open('garden')];
  await here.wf.state.set({ filter: 'today' });
  await wait(QUIET);
  for (const filter of ['a', 'b', 'c']) await here.wf.state.set({ filter });
  await wait(QUIET);
  assert.deepEqual(here.news, []);
  assert.deepEqual(other.news.at(-1), { filter: 'c' });
  assert.deepEqual(plain(await here.wf.state.get()), { filter: 'c' });
});

test('a value of the code right after or during the page\'s own write arrives, and nothing older', async () => {
  const there = runtime(30);
  const { wf, news } = await there.open('garden');
  const mine = wf.state.set('mine');
  while (there.value('garden') !== '"mine"') await wait(1); // stored, and the answer is on its way
  there.keep('garden', 'code');
  await mine;
  await wait(QUIET);
  assert.deepEqual(news, ['code']);

  there.keep('garden', 'code again'); // its reading is under way while the page writes
  await wait(10);
  await wf.state.set('mine again');
  await wait(QUIET);
  assert.ok(!news.includes('mine again'));
  assert.equal(await wf.state.get(), 'mine again');
});

test('a write that is refused says why, and the page still hears what is there', async () => {
  const there = runtime();
  const { wf, news } = await there.open('garden');
  there.keep('garden', 'beans');
  await wait(QUIET);
  there.at.refuses = true;
  await assert.rejects(wf.state.set('weeds'), /too large/);
  there.at.refuses = false;
  there.keep('garden', 'weeds'); // the value its own write did not bring
  await wait(QUIET);
  assert.deepEqual(news, ['beans', 'weeds']);
});

test('after a lost connection it looks again; a page that is closed listens no more', async () => {
  const there = runtime();
  const { news, close } = await there.open('garden');
  const reads = there.at.reads;
  assert.equal(reads, 0, 'a page that asks for nothing costs no call');
  there.at.online = false;
  there.keep('garden', 'missed');
  await wait(QUIET);
  assert.deepEqual(news, []);
  there.reconnect();
  await wait(100);
  assert.deepEqual(news, ['missed']);

  assert.equal(there.listening(), 1);
  close();
  await wait(50);
  assert.equal(there.listening(), 0);
  there.keep('garden', 'later');
  await wait(QUIET);
  assert.deepEqual(news, ['missed']);
});
