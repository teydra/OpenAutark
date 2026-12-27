// Races between a tap, hearing of a removal, the company's start, and the final send.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPrivateKey, sign } from 'node:crypto';
import { signLoad, type Load } from '../../../src/runtime/person/companies/ask.ts';
import { Hand, type HandDeps } from '../../../src/runtime/person/companies/hand.ts';
import { realTimers } from '../../../src/runtime/flow/timers.ts';

const examples = JSON.parse(readFileSync(new URL('../../link-vectors/person-load-v1.json', import.meta.url), 'utf8'));
const ask: Load = examples.loads[0].body;
const secret = createPrivateKey({
  key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.from(examples.keys.person.seed, 'hex')]),
  format: 'der', type: 'pkcs8',
});
const other = (change: Partial<Load>) => signLoad({ ...ask, ...change }, (data) => sign(null, data, secret).toString('base64url'));

const NOTED = 'given to know, without Desk';
function rig() {
  const events: string[] = [], told: string[] = [];
  const state = { trusted: true, claim: false, nonce: ask.n, room: 1 };
  const deps: HandDeps = {
    timers: realTimers, me: () => ask.holder, nonce: () => state.nonce, trusts: () => state.trusted, claim: () => state.claim,
    fresh: async () => { events.push('fresh'); return { heard: [], silent: ['Desk'] }; },
    reserve: () => {
      if (!state.room) return undefined;
      state.room--;
      return () => { state.room++; };
    },
    give: async (_, current, full) => {
      events.push('start');
      if (!current()) return { reason: 'late' };
      if (full) return { reason: 'accept', code: 'test' };
      assert.equal(state.room, 0, 'the room is kept while the company writes');
      events.push('link');
      return { holder: { id: '', name: '', addresses: [], pub: '', kind: 'pc' }, grant: {}, label: 'Shop', undo: async () => { events.push('undo'); } };
    },
    remember: () => { events.push('tie'); return true; },
    send: (_, kind, body) => { events.push(kind === 'no' ? (body as { reason: string }).reason : kind); return true; },
    notice: (_, label, silent) => {
      assert.equal(label, 'Shop');
      events.push('given to know, without ' + silent.join());
      return true;
    },
    settle: ({ id }) => { told.push(id); events.push('settled'); return true; },
    hold: () => { events.push('hold'); return () => events.push('end'); },
  };
  const hand = new Hand(deps);
  const hear = (body = ask) => hand.hear({ ask: false, body, from: ask.person });
  return { deps, state, events, told, hear, hand };
}

test('one ask, one ticket, one notice with the silent devices; a second ask never takes its place', async () => {
  const { events, hear, hand } = rig();
  await Promise.all([hear(), hear(), hear(other({ id: ask.n })), hear(other({ kind: 'phone' }))]);
  assert.deepEqual(events, ['hold', 'wait', 'fresh', 'busy', 'start', 'link', 'tie', NOTED, 'loaded', 'end'], 'noted before it goes out');
  const receipt = { from: ask.person, ask: false, body: { id: ask.id } };
  hand.taken({ ...receipt, from: ask.holder });
  hand.taken({ ...receipt, body: { id: ask.n } });
  assert.equal(events.includes('settled'), false, 'a dropped grant is not a completed add');
  hand.taken(receipt);
  hand.taken(receipt);
  assert.deepEqual(events.slice(-2), ['end', 'settled']);
  await hear(other({ kind: 'phone' }));
  assert.equal(events.filter((e) => e === 'link').length, 1);
});

test('two adds one after the other: each receipt has its own notice, but none from a line before or a device that is out', async () => {
  const { events, told, hear, hand, state } = rig();
  const second = other({ id: ask.n });
  const third = other({ id: ask.ref.padEnd(22, 'x').slice(0, 22) });
  const taken = (id: string) => { hand.taken({ from: ask.person, ask: false, body: { id } }); return events.filter((e) => e === 'settled').length; };
  await hear();
  await hear(second);
  assert.equal(events.filter((e) => e === 'loaded').length, 2);
  assert.equal(taken(ask.id), 1, 'the first one, although the second went out before its receipt');
  assert.equal(taken(second.id), 2);
  assert.equal(taken(second.id), 2, 'once');
  await hear(third);
  state.trusted = false;
  assert.equal(taken(third.id), 2);
  state.trusted = true;
  await hear(third);
  state.nonce = ask.holder.slice(0, 22);
  assert.equal(taken(third.id), 2, 'the old line');
  await hear(other({ id: ask.id, n: state.nonce }));
  assert.equal(events.filter((e) => e === 'loaded').length, 5);
  assert.equal(taken(ask.id), 3);
  assert.deepEqual(told, [ask.id, second.id, ask.id], 'each names the add it confirms');
  assert.equal(events.filter((e) => e === NOTED).length, 5, 'every pass is known, also without its receipt');
});

for (const when of ['out', 'old', 'signature', 'claim', 'refresh', 'starting', 'linked', 'tie', 'new line', 'late claim', 'existing']) {
  test('nothing goes over: ' + when, async () => {
    const { state, deps, events, hear } = rig();
    if (when === 'out') state.trusted = false;
    if (when === 'old') state.nonce = ask.id;
    if (when === 'claim') state.claim = true;
    const { fresh, give, remember } = deps;
    deps.fresh = async (peer) => {
      const got = await fresh(peer);
      if (when === 'refresh') state.trusted = false;
      return got;
    };
    deps.give = async (load, current) => {
      if (when === 'starting') state.trusted = false;
      const got = await give(load, current, false);
      if (when === 'linked' || when === 'existing') state.trusted = false;
      if (when === 'existing' && 'undo' in got) delete got.undo;
      return got;
    };
    deps.remember = (load) => {
      if (when === 'tie') state.trusted = false;
      if (when === 'new line') state.nonce = ask.id;
      if (when === 'late claim') state.claim = true;
      return remember(load);
    };
    await hear(when === 'signature' ? { ...ask, sig: ask.tie.byPerson } : ask);
    assert.ok(!events.includes('loaded') && !events.includes(NOTED));
    assert.equal(events.includes('undo'), ['linked', 'tie', 'late claim'].includes(when));
    if (['out', 'old', 'signature'].includes(when)) assert.deepEqual(events, []);
    if (when === 'claim') assert.deepEqual(events, ['claim']);
    if (when === 'refresh') assert.ok(!events.includes('start'));
    if (when === 'starting') assert.ok(!events.includes('link'));
    if (when === 'linked') assert.ok(!events.includes('tie'));
  });
}

test('without room to remember a device no place is written, the asker hears the way in, and room comes back after every end', async () => {
  const { state, deps, events, hear } = rig();
  state.room = 0;
  await hear();
  assert.deepEqual(events, ['hold', 'wait', 'fresh', 'start', 'accept', 'end']);
  state.room = 1;
  await hear(other({ id: ask.n }));
  assert.equal(events.at(-2), 'loaded');
  assert.equal(state.room, 1);
  deps.give = async () => { throw new Error('test'); };
  await assert.rejects(hear(other({ id: ask.holder.slice(0, ask.id.length) })));
  assert.equal(state.room, 1);
});

test('a pass is noted once, however often its line refuses it; without the note nothing goes out, no refusal either', async () => {
  const { deps, events, hear } = rig();
  deps.timers = { ...realTimers, set: (fn, ms) => ms === 300 ? setTimeout(fn, 0) : realTimers.set(fn, ms) };
  const { send, notice } = deps;
  deps.send = (peer, kind, body) => send(peer, kind, body) && kind !== 'loaded';
  await hear();
  assert.deepEqual(events.slice(-7), ['tie', NOTED, 'loaded', 'loaded', 'loaded', 'loaded', 'end']);
  deps.send = send;
  deps.notice = () => { throw new Error('disk full'); };
  await assert.rejects(hear(), /disk full/);
  assert.deepEqual(events.slice(-2), ['tie', 'end']);
  let tries = 0;
  deps.notice = () => { tries++; return false; };
  await hear();
  assert.deepEqual([tries, events.slice(-2)], [4, ['tie', 'end']], 'the place stands: after a refusal the asker would go to another device');
  deps.notice = (...all) => ++tries > 5 && notice(...all);
  await hear();
  assert.deepEqual(events.slice(-4), ['tie', NOTED, 'loaded', 'end'], 'a file that is busy for a moment costs one more try');
});

test('a receipt that cannot be written right now is not used up: the next one settles the notice, once', async () => {
  const { deps, events, hear, hand } = rig();
  const { settle } = deps;
  const receipt = { from: ask.person, ask: false, body: { id: ask.id } };
  await hear();
  deps.settle = () => false;
  hand.taken(receipt);
  deps.settle = settle;
  hand.taken(receipt);
  hand.taken(receipt);
  assert.deepEqual(events.slice(-2), ['end', 'settled']);
});

for (const [when, busy, after] of [
  ['busy twice', 2, ['undo', 'undo', 'undo', 'end']],
  ['busy for good', 9, ['undo', 'undo', 'undo', 'undo', NOTED, 'end']],
  ['busy for good, and the pass was noted before', 9, [NOTED, 'loaded', 'undo', 'undo', 'undo', 'undo', 'end']],
  ['busy once, and the person says it is theirs', 1, ['undo', 'end']],
] as const) test('taking the place back from a device that is out, the company is ' + when, async () => {
  const { deps, state, events, hear } = rig();
  deps.timers = { ...realTimers, set: (fn, ms) => ms === 300 ? setTimeout(fn, 0) : realTimers.set(fn, ms) };
  const { give, send } = deps;
  const late = when.includes('noted before');
  let left: number = busy;
  deps.give = async (...all) => {
    const got = await give(...all);
    if (!late) state.claim = true;
    if ('undo' in got) got.undo = async () => {
      events.push('undo');
      if (when.includes('theirs')) state.claim = false;
      if (left-- > 0) throw new Error('busy');
    };
    return got;
  };
  deps.send = (peer, kind, body) => {
    const went = send(peer, kind, body);
    if (kind !== 'loaded') return went;
    state.claim = true;
    return false;
  };
  if (busy === 9) await assert.rejects(hear(), /busy/);
  else await hear();
  assert.deepEqual(events.slice(events.indexOf(late ? 'tie' : 'link') + 1), after, 'who still has a place is noted, and only once');
});

test('a refusal after wait retries on the same line, but an intervening warning withholds even the company code', async () => {
  const { state, deps, hear } = rig();
  deps.timers = { ...realTimers, set: (fn, ms) => ms === 300 ? setTimeout(fn, 0) : realTimers.set(fn, ms) };
  deps.give = async () => ({ reason: 'rights', code: 'test' });
  const reasons: string[] = [];
  deps.send = (_, kind, answer) => {
    if (kind !== 'no') return true;
    const { reason, code } = answer as { reason: string; code?: string };
    reasons.push(reason);
    if (!state.claim) { state.claim = true; return false; }
    assert.equal(code, undefined);
    return true;
  };
  await hear();
  assert.deepEqual(reasons, ['rights', 'claim']);
});
