// The steps of another PC's work travel only while somebody looks at the PC that hears of them (24.12.2026, devices/sync/live.ts
// and live-wire.ts): otherwise it hears of starts, moves and ends, and a sign of life. Lost, late and swapped messages heal by
// the next one, and PCs of both versions understand each other. What another CEO's PC may hear of: co-ceo-pc.test.ts.
// Owns: these assertions. Never: network, Electron or engines.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { AgentActivity } from '../../../src/shared/model/runs.ts';
import { chatLiveOf } from '../../../src/runtime/chat/live.ts';
import { beginLook } from '../../../src/runtime/chat/looking.ts';
import { LiveSync } from '../../../src/runtime/devices/sync/live.ts';
import { FOLLOW_METHOD, type LiveNotice } from '../../../src/runtime/devices/sync/live-wire.ts';
import { CHANGED_METHOD } from '../../../src/runtime/devices/sync/pull.ts';
import { agent } from '../chat/harness.ts';
import { Net, link, makePc, settle, type Pc } from './sync-net.ts';

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const tom = (runId: string, extra: Partial<AgentActivity> = {}): AgentActivity => ({ agentId: 'ag_tom', runId, conversationId: 'ch_1', note: 'bash', startedAt: 100, ...extra });
const lost = () => new WorkforceError('timeout', 'The linked device did not answer in time.');

function startLive(pc: Pc, { pulseMs = 60_000, ttlMs = 60_000, keepMs = 0 }): void {
  pc.sync.core.notices.attachLive(new LiveSync(pc.h.services, chatLiveOf(pc.h.bus)!, async () => undefined, 0, pulseMs, ttlMs, keepMs));
}

/** Two PCs of one CEO; A works, and `look` says whether somebody looks at B. `old`: the PC that has the version before this. */
async function pair(options: { pulseMs?: number; ttlMs?: number; keepMs?: number; old?: 'a' | 'b' } = {}) {
  const net = new Net();
  const a = makePc(net, 'pc_a');
  const b = makePc(net, 'pc_b');
  after(() => { a.detach(); b.detach(); });
  link(a, b);
  for (const pc of [a, b]) pc.h.org.add(agent('ag_tom', 'Tom'));
  const fresh = [a, b].filter((pc) => pc.id !== `pc_${options.old}`);
  for (const pc of fresh) pc.handlers.set(FOLLOW_METHOD, (params, from) => pc.sync.core.notices.follow(params, from));
  for (const pc of fresh) startLive(pc, options);
  await settle();
  let watched = false;
  const still = () => watched;
  return {
    net, a, b,
    look: async (on: boolean) => { watched = on; if (on) beginLook(b.h.bus, still); await settle(); },
    /** A runs these now. */
    work: async (...active: AgentActivity[]) => { a.h.bus.emit('agent.activity', { active }); await settle(); },
    step: async (file: string, runId = 'run_1') => {
      a.h.bus.emit('run.item', { id: `ri_${file}`, runId, seq: 1, kind: 'tool_call', name: 'Read', data: { callId: file, args: { file_path: `C:/data/${file}` } }, createdAt: 1 });
      await settle();
    },
    /** What A told B of its running work, and how often B asked. */
    told: () => net.calls.filter((call) => call.method === CHANGED_METHOD && call.from === 'pc_a').map((call) => call.params as LiveNotice).filter((notice) => 'runs' in notice || 'live' in notice),
    asks: () => net.calls.filter((call) => call.method === FOLLOW_METHOD && call.from === 'pc_b').map((call) => (call.params as { look: boolean }).look),
    /** A's runs as B has them. */
    held: () => chatLiveOf(b.h.bus)!.all().filter((run) => run.deviceId === 'pc_a'),
    /** The next `count` messages of A about its work do not reach B. */
    lose: (count: number) => {
      const receive = b.handlers.get(CHANGED_METHOD)!;
      b.handlers.set(CHANGED_METHOD, async (params, from) => {
        if (params && typeof params === 'object' && ('runs' in params || 'live' in params) && count-- > 0) throw lost();
        return receive(params, from);
      });
    },
  };
}

test('nobody looks at B: it hears of a start, a move and an end, of no step; who looks has everything at once and then each step', async () => {
  const { work, step, look, told, asks, held } = await pair();
  assert.deepEqual(asks(), [false]);
  await work(tom('run_1'));
  assert.deepEqual(held().map((run) => [run.runId, run.agentId, run.startedAt, run.chats, run.note, run.step]), [['run_1', 'ag_tom', 100, ['ch_1'], '', undefined]]);
  await step('one.pdf');
  await step('two.pdf');
  assert.equal(told().length, 1, 'no step travelled');
  await work(tom('run_1', { conversationId: 'ch_2' }));
  assert.deepEqual([told().length, held().map((run) => run.chats)], [2, [['ch_2']]], 'it works for another chat now');

  await look(true);
  assert.deepEqual(asks(), [false, true]);
  assert.match(held()[0]!.step ?? '', /two\.pdf/, 'the whole list, without waiting for a round');
  assert.equal(held()[0]!.note, 'bash');
  await step('three.pdf');
  assert.match(held()[0]!.step ?? '', /three\.pdf/);
  assert.equal(told().length, 3);

  await look(false);
  await step('four.pdf'); // this one still comes, and B says that nobody looks any more
  assert.deepEqual(asks(), [false, true, false]);
  const before = told().length;
  await step('five.pdf');
  assert.equal(told().length, before, 'no step again');
  await work();
  assert.deepEqual([told().length, held()], [before + 1, []], 'the end comes at once');
});

test('a look a moment ago still counts: who changes between two windows starts nothing anew', async () => {
  const { work, step, look, asks, held } = await pair({ keepMs: 60_000 });
  await work(tom('run_1'));
  await look(true);
  await look(false);
  await step('one.pdf');
  assert.match(held()[0]!.step ?? '', /one\.pdf/);
  assert.deepEqual(asks(), [false, true]);
});

test('the sign of life is small, repeats the last number and goes only while A works', async () => {
  const { work, told, held } = await pair({ pulseMs: 40, ttlMs: 10_000 });
  await work(tom('run_1'));
  await wait(300);
  const signs = told().slice(1);
  assert.ok(signs.length >= 2, `${signs.length}`);
  const { n } = (told()[0] as { live: { n: number } }).live;
  for (const sign of signs) assert.deepEqual(sign, { live: { n, look: false } });
  assert.equal(held().length, 1);
  await work();
  const count = told().length;
  await wait(200);
  assert.equal(told().length, count);
});

test('a lost end leaves B with the next sign of life; the very last one when A stays silent', async () => {
  const first = await pair({ pulseMs: 100, ttlMs: 10_000 });
  await first.work(tom('run_1'), tom('run_2'));
  first.lose(1);
  await first.work(tom('run_2'));
  await wait(400);
  assert.deepEqual(first.held().map((run) => run.runId), ['run_2']);

  const last = await pair({ ttlMs: 1_500 });
  await last.work(tom('run_1'));
  last.lose(1);
  await last.work();
  assert.equal(last.held().length, 1, 'B did not hear of the end');
  await wait(2_000);
  assert.deepEqual(last.held(), []);
  await last.work(tom('run_3'));
  assert.deepEqual(last.held().map((run) => run.runId), ['run_3'], 'and the next start arrives');
});

test('a question that got lost is asked again with A\'s next message', async () => {
  const { a, work, step, look, told, asks, held } = await pair();
  await work(tom('run_1'));
  const answer = a.handlers.get(FOLLOW_METHOD)!;
  a.handlers.set(FOLLOW_METHOD, async () => { throw lost(); });
  await look(true);
  assert.equal(held()[0]!.step, undefined);
  a.handlers.set(FOLLOW_METHOD, answer);
  await work(tom('run_1'), tom('run_2'));
  await step('one.pdf');
  assert.match(held()[0]!.step ?? '', /one\.pdf/);
  assert.deepEqual(asks(), [false, true, true]);
  assert.ok(told().every((notice) => 'live' in notice));
});

test('a step that overtakes the answer is not lost: B asks once more', async () => {
  const { a, work, look, asks, held } = await pair();
  await work(tom('run_1'));
  const follow = a.handlers.get(FOLLOW_METHOD)!;
  let slow = true;
  a.handlers.set(FOLLOW_METHOD, async (params, from) => {
    const answer = await follow(params, from);
    if (slow) {
      slow = false;
      a.h.bus.emit('agent.activity', { active: [tom('run_1', { note: 'newer' })] });
      await wait(60);
    }
    return answer;
  });
  await look(true);
  assert.equal(held()[0]!.note, 'newer');
  assert.deepEqual(asks(), [false, true, true]);
});

test('a drop only A saw: A begins anew with B, and B asks', async () => {
  const { a, b, work, step, told, held, look } = await pair();
  await look(true);
  await work(tom('run_1'));
  a.sync.core.offline(b.id);
  a.sync.core.online(b.id);
  await settle();
  assert.ok('runs' in told().at(-1)!, 'A does not know what B holds');
  await step('one.pdf');
  assert.match(held()[0]!.step ?? '', /one\.pdf/);
  assert.ok('live' in told().at(-1)!);
});

test('a link that takes over from one that died without a word: B starts from the whole list, and a question that hangs in the dead one neither holds it back nor counts later', async () => {
  const { a, b, work, look, asks, held, lose } = await pair(); // no sign of life and no expiry within this test
  const takesOver = () => { b.sync.core.notices.linkUp('pc_a'); };
  await work(tom('run_1'));
  lose(1);
  await work();
  assert.equal(held().length, 1, 'the last end went into the dead link, and nobody was offline');
  takesOver();
  assert.equal(held().length, 1, 'the bar does not blink');
  await settle();
  assert.deepEqual(held(), []);

  await work(tom('run_2'));
  const follow = a.handlers.get(FOLLOW_METHOD)!;
  let arrive = () => {};
  a.handlers.set(FOLLOW_METHOD, async (params, from) => {
    const answer = await follow(params, from);
    await new Promise<void>((resolve) => { arrive = resolve; });
    return answer;
  });
  void look(true); // settle would wait for the question that hangs
  await wait(60);
  a.handlers.set(FOLLOW_METHOD, follow);
  assert.equal(held()[0]!.note, '', 'its answer is not here');
  takesOver();
  await wait(60);
  assert.equal(held()[0]!.note, 'bash');
  void work();
  await wait(60);
  assert.deepEqual(held(), []);
  arrive();
  await settle();
  assert.deepEqual(held(), [], 'the late answer names a run that is over');
  assert.deepEqual(asks(), [false, false, true, true]);
});

test('an older PC gets whole lists only: starts and ends at once, the steps with the round', async () => {
  let list: AgentActivity[] = [];
  let pulls = 0;
  const older = async (pulseMs?: number) => {
    const pcs = await pair({ old: 'b', pulseMs });
    pcs.b.handlers.set(CHANGED_METHOD, async (params) => { // as the version before took it
      if (params && typeof params === 'object' && 'runs' in params) list = params.runs as AgentActivity[]; else pulls++;
      return { ok: true };
    });
    return pcs;
  };
  const first = await older(); // no round within this part
  await first.work(tom('run_1'), tom('run_2'));
  assert.deepEqual(list.map((run) => [run.runId, run.note]), [['run_1', 'bash'], ['run_2', 'bash']]);
  await first.step('one.pdf');
  assert.equal(first.told().length, 1, 'no step by itself');
  await first.work(tom('run_2'));
  assert.deepEqual(list.map((run) => run.runId), ['run_2'], 'the end at once, the other run stays');

  const second = await older(100);
  await second.work(tom('run_1'));
  await second.step('two.pdf');
  await wait(400);
  assert.match(list[0]!.step ?? '', /two\.pdf/);
  assert.equal(pulls, 0, 'nothing it takes for "pull now"');
});

test('an older PC is asked once for each link and shown as it sends', async () => {
  const { a, b, look, asks, held } = await pair({ old: 'a' });
  await look(true);
  const say = async (...runs: AgentActivity[]) => { await a.h.services.devices.call('pc_b', CHANGED_METHOD, { runs }); await settle(); };
  await say(tom('run_1', { step: 'Reading' }), tom('run_2'));
  await say(tom('run_1', { step: 'Writing' }));
  assert.deepEqual(held().map((run) => [run.runId, run.step]), [['run_1', 'Writing']]);
  assert.deepEqual(asks(), [false]);
  b.sync.core.offline(a.id);
  b.sync.core.online(a.id);
  await settle();
  assert.deepEqual(asks(), [false, true], 'it may have the new version now');
});

test('a PC that could not be reached is not taken for an older one: B asks again also when it hears a whole list', async () => {
  const { a, look, work, step, asks, held } = await pair();
  await work(tom('run_1'));
  const answer = a.handlers.get(FOLLOW_METHOD)!;
  a.handlers.set(FOLLOW_METHOD, async () => { throw new WorkforceError('unavailable', 'PC A is not reachable.'); }); // as devices/mesh.ts says it
  await look(true);
  a.handlers.set(FOLLOW_METHOD, answer);
  await a.h.services.devices.call('pc_b', CHANGED_METHOD, { runs: [tom('run_1')] }); // A began anew and was not asked yet
  await settle();
  assert.deepEqual(asks(), [false, true, true]);
  await step('one.pdf');
  assert.match(held()[0]!.step ?? '', /one\.pdf/);
});

test('whatever is lost, late or looked at in between: B holds A\'s list again one round after the line is good', async () => {
  const { a, b, look, held } = await pair({ pulseMs: 30, ttlMs: 10_000 });
  let seed = 5;
  const random = (below: number) => { seed = (seed * 48271) % 2147483647; return seed % below; };
  let bad = true;
  const receive = b.handlers.get(CHANGED_METHOD)!;
  b.handlers.set(CHANGED_METHOD, async (params, from) => {
    if (bad && !random(4)) throw lost();
    if (bad && !random(4)) await wait(random(12)); // overtaken
    return receive(params, from);
  });
  const follow = a.handlers.get(FOLLOW_METHOD)!;
  a.handlers.set(FOLLOW_METHOD, async (params, from) => {
    if (bad && !random(5)) throw lost();
    const answer = await follow(params, from);
    if (bad && !random(3)) await wait(random(12));
    if (bad && !random(5)) throw lost(); // answered, and the answer lost
    return answer;
  });
  let watched = false;
  for (let round = 0; round < 6; round++) {
    bad = true;
    for (let i = 0; i < 25; i++) {
      const active = [tom('run_keep', { note: `n${random(5)}` }), ...['x', 'y', 'z'].filter(() => random(2)).map((id) => tom(`run_${id}`, { note: `n${random(5)}`, conversationId: `ch_${random(3)}` }))];
      if (random(2)) active.reverse();
      a.h.bus.emit('agent.activity', { active });
      if (!random(6)) void look(watched = !watched);
      await wait(random(6));
    }
    bad = false;
    await wait(250);
    await settle();
    const here = chatLiveOf(a.h.bus)!.snapshot().map((run) => [run.runId, run.chats, watched ? run.note : '']);
    assert.deepEqual(held().map((run) => [run.runId, run.chats, run.note]), here, `round ${round}, ${watched ? 'looked at' : 'nobody looks'}`);
  }
});

/** What `pc` sends to B with the times of the app, `now` saying what runs on it: for the tests that turn the clock themselves. */
function bare(pc: Pc) {
  let runs: AgentActivity[] = [];
  let changed = () => {};
  const sent: LiveNotice[] = [];
  const live = new LiveSync(pc.h.services, { snapshot: () => runs, all: () => runs, of: () => [], setRemote: () => {}, onChange: (listener: () => void) => { changed = listener; return () => {}; } } as never, async () => undefined);
  const off = live.attach({ peers: () => ['pc_b'], send: (_peer, notice) => { sent.push(notice); } });
  return { live, sent, off, now: (active: AgentActivity[]) => { runs = active; changed(); } };
}

test('rapid steps are gathered into one message, an end never waits for it', async (t) => {
  const { a } = await pair();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const { live, sent, off, now } = bare(a);
  now([tom('run_1'), tom('run_2')]);
  live.follow({ look: true }, 'pc_b');
  t.mock.timers.tick(1);
  for (const note of ['one', 'two', 'three']) { now([tom('run_1', { note }), tom('run_2')]); t.mock.timers.tick(100); }
  assert.equal(sent.length, 0);
  t.mock.timers.tick(300);
  assert.deepEqual(sent.map((notice) => (notice as { live: { runs?: AgentActivity[] } }).live.runs?.map((run) => run.note)), [['three']]);
  now([tom('run_1', { note: 'three' })]);
  t.mock.timers.tick(1);
  assert.deepEqual((sent.at(-1) as { live: { ended?: string[] } }).live.ended, ['run_2']);
  off();
});

// The same work as in rpc/follow-runs.test.ts: 47 runs, about four steps a second, 615 seconds. The version before sent the whole list at most twice a second.
test('the bytes between two PCs: a small part while somebody looks, next to nothing otherwise', async (t) => {
  const { a } = await pair();
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const row = (i: number, step: string, at: number): AgentActivity => ({ agentId: 'ag_tom', runId: `run_${i}`, note: `Turn ${i}: ${'what it was asked to do, in a line or two. '.repeat(6)}`.slice(0, 300), startedAt: 1, step, stepSince: at, conversationId: `ch_${i}`, chats: [`ch_${i}`] });
  const bytes: Record<string, number> = { before: 0 };
  for (const [name, look] of [['looked at', true], ['idle', false], ['an older PC', undefined]] as const) {
    let runs = Array.from({ length: 47 }, (_, i) => row(i, 'Reading a file', 0));
    const { live, sent, off, now } = bare(a);
    now(runs);
    const answer = look === undefined ? '' : JSON.stringify(live.follow({ look }, 'pc_b'));
    for (let i = 1; i <= 615 * 4; i++) {
      const at = i % 47;
      runs = runs.with(at, i % 40 ? row(at, `Step ${i} of its work, with the file it reads`, i) : row(47 + i, 'Starting', i)); // every ten seconds one ends and another begins
      now(runs);
      t.mock.timers.tick(250);
      if (look && i % 2 === 0) bytes.before! += JSON.stringify({ runs }).length;
    }
    off();
    bytes[name] = answer.length + sent.reduce((sum, notice) => sum + JSON.stringify(notice).length, 0);
  }
  t.diagnostic(`bytes in 615 s between two PCs: ${JSON.stringify(bytes)}`);
  assert.ok(bytes['looked at']! < bytes.before! / 15, 'looked at');
  assert.ok(bytes.idle! > 0 && bytes.idle! < bytes.before! / 300, 'idle');
  assert.ok(bytes['an older PC']! < bytes.before! / 4, 'an older PC');
});
