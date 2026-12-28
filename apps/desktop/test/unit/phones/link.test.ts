// identity-sync P8 (30.11.2026): a phone's link is the same link as PC ↔ PC – the real handshake and channel over a
// simulated tunnel, then only the one frame set: a call answered with the scope the phone's row gives (no token), a live
// frame for a topic it holds, a file read in pieces of at most 1 MiB, phone use as the PC's call to the phone (the driver's
// bus request → call → bus reply, an 'off' refusal too), the beat, devices.call reaching the phone, and a reconnect: the old link's calls end, the new one
// serves again. Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PIECE } from '../../../src/runtime/devices/files/index.ts';
import { RECORD_WAIT_MS } from '../../../src/runtime/secrets/input-sequence.ts';
import { phoneUseWait } from '../../../src/runtime/devices/phones/link.ts';
import { PeopleRepo } from '../../../src/runtime/people/repo.ts';
import { DEFAULT_PERSON_SCOPES } from '../../../src/shared/model/people.ts';
import { connectSecure } from '../../../src/runtime/devices/channel.ts';
import { b64url } from '../../../src/runtime/devices/keys.ts';
import { FakeNumbers } from '../company/fake-numbers.ts';
import { socketPair } from '../devices/socket-pair.ts';
import { PHONE_ID, PhoneEnd, link, pairedPhone, pc, settle, until, type Pc } from './rig.ts';

test('a call runs with the scope the phone\'s row gives – no token in any frame – and a live frame follows a topic it holds', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const phone = await link(desk, await pairedPhone(desk));
  assert.deepEqual(await phone.call('test.who'), { scope: { kind: 'device', deviceId: PHONE_ID, secure: true } });
  assert.equal(desk.links.online(PHONE_ID), true);
  await phone.call('events.subscribe', { topics: ['system'] });
  desk.bus.emit('notify', { kind: 'info', title: 'Hi', body: 'there' } as never);
  await until(() => phone.lives.some((live) => live.event === 'notify'), 'the live frame');
  await assert.rejects(phone.call('no.such'), /Unknown method/);
});

// Review 09.12.2026 (Felix): a phone recording waits for two taps of the person (RECORD_WAIT_MS, over 120 s); the link's own 120 s
// cap is for an ordinary step and must not cut it – the request names its wait, the link waits at least that long.
test('phone use: a request that names a longer wait than the link\'s 120 s gets it; an ordinary one keeps 120 s', async (t) => {
  const waits: number[] = [];
  const timers = { set: (_fn: () => void, ms: number) => { waits.push(ms); return waits.length; }, clear: () => {} } as never;
  const desk = await pc({ timers });
  t.after(() => desk.stop());
  await link(desk, await pairedPhone(desk), { 'phoneUse.request': () => new Promise(() => {}) });
  waits.length = 0;
  desk.bus.emit('phoneUse.request', { deviceId: PHONE_ID, id: 'pu_1', op: 'tap', args: {}, deadlineMs: 20_000 });
  desk.bus.emit('phoneUse.request', { deviceId: PHONE_ID, id: 'pu_2', op: 'record', args: {}, deadlineMs: RECORD_WAIT_MS });
  await until(() => waits.filter((ms) => ms >= 120_000).length >= 2, 'both calls armed');
  assert.deepEqual(waits.filter((ms) => ms >= 120_000).sort((a, b) => a - b), [120_000, RECORD_WAIT_MS]);
});

test('a stored file comes in pieces of at most 1 MiB and hashes to its id', async (t) => {
  const desk = await pc({ fileSize: 2 * PIECE + 4321 });
  t.after(() => desk.stop());
  const phone = await link(desk, await pairedPhone(desk));
  const parts: Buffer[] = [];
  for (let offset = 0; ;) {
    const piece = await phone.call('files.piece', { id: desk.stored.ref.id, offset }) as { data: string; size: number; mime: string };
    const bytes = Buffer.from(piece.data, 'base64');
    assert.ok(bytes.length <= PIECE, 'one piece is at most 1 MiB');
    assert.equal(piece.mime, 'video/mp4');
    parts.push(bytes);
    offset += bytes.length;
    if (offset >= piece.size) break;
  }
  assert.equal(parts.length, 3);
  assert.equal(createHash('sha256').update(Buffer.concat(parts)).digest('hex'), desk.stored.ref.id);
});

test('phone use: the driver\'s request is a call to the phone, its answer the bus reply – an \'off\' refusal too', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  let on = true;
  let ended = false;
  const phone = await link(desk, await pairedPhone(desk), {
    'phoneUse.request': (params) => {
      const step = params as { id: string; op: string; args: { x?: number } };
      if (ended) throw Object.assign(new Error('The person ended this with a tap.'), { code: 'ended' });
      if (!on) throw Object.assign(new Error('Phone use is off on this phone.'), { code: 'off' });
      return { tapped: step.args.x, op: step.op };
    },
  });
  void phone;
  desk.bus.emit('phoneUse.request', { deviceId: PHONE_ID, id: 'pu_1', op: 'tap', args: { x: 5 }, by: 'Lukas' });
  await until(() => desk.events.some((event) => event.event === 'phoneUse.reply'), 'the reply');
  assert.deepEqual(desk.events.find((event) => event.event === 'phoneUse.reply')?.data, { deviceId: PHONE_ID, id: 'pu_1', result: { tapped: 5, op: 'tap' } });
  on = false;
  desk.bus.emit('phoneUse.request', { deviceId: PHONE_ID, id: 'pu_2', op: 'tap', args: {} });
  await until(() => desk.events.filter((event) => event.event === 'phoneUse.reply').length === 2, 'the refusal');
  assert.deepEqual(desk.events.filter((event) => event.event === 'phoneUse.reply')[1].data, { deviceId: PHONE_ID, id: 'pu_2', error: { code: 'off', message: 'Phone use is off on this phone.' } });
  desk.bus.emit('phoneUse.request', { deviceId: 'dev_other', id: 'pu_3', op: 'tap', args: {} });
  await settle();
  assert.equal(desk.events.filter((event) => event.event === 'phoneUse.reply').length, 2, 'a request for a phone not linked here is not answered here');
  ended = true; // the phone's own word for the person's ✕ reaches the driver as it is: a whole job ends by it
  desk.bus.emit('phoneUse.request', { deviceId: PHONE_ID, id: 'pu_4', op: 'moon', args: {} });
  await until(() => desk.events.filter((event) => event.event === 'phoneUse.reply').length === 3, 'the end');
  assert.deepEqual(desk.events.filter((event) => event.event === 'phoneUse.reply')[2].data, { deviceId: PHONE_ID, id: 'pu_4', error: { code: 'ended', message: 'The person ended this with a tap.' } });
});

test('devices.call reaches the linked phone; the beat comes while nothing else goes; a reconnect ends the old link\'s calls and serves again', async (t) => {
  const desk = await pc({ beatMs: 60 });
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  let release: (() => void) | undefined;
  const first = await link(desk, handset, { slow: () => new Promise<string>((resolve) => { release = () => resolve('late'); }) });
  await until(() => first.beats >= 1, 'a beat');
  const pending = desk.links.call(PHONE_ID, 'slow', {});
  await until(() => release !== undefined, 'the call reached the phone');
  const changes: Array<[string, boolean]> = [];
  desk.links.onChange((id, online) => changes.push([id, online]));
  first.channel.close();
  await assert.rejects(pending, /link dropped/, 'a call whose link ended ends with LINK_DROPPED');
  await until(() => !desk.links.online(PHONE_ID), 'offline');
  await assert.rejects(desk.links.call(PHONE_ID, 'slow', {}), (error: { details?: { reachable?: boolean } }) => error.details?.reachable === false, 'not linked: refused before anything went');
  const second = await link(desk, handset, { ping: () => 'pong' });
  assert.equal(await desk.links.call(PHONE_ID, 'ping', {}), 'pong');
  assert.deepEqual(changes, [[PHONE_ID, false], [PHONE_ID, true]]);
  assert.deepEqual(await second.call('test.who'), { scope: { kind: 'device', deviceId: PHONE_ID, secure: true } });
});

/** The phone dials directly; the PC gets its last handshake frame, the proof, only with `prove`. */
async function halfDirect(desk: Pc, handset: Awaited<ReturnType<typeof pairedPhone>>) {
  const [mine, theirs] = socketPair();
  let frames = 0, proof: (() => void) | undefined;
  const wire: typeof theirs = { ...theirs, onMessage: (listener) => theirs.onMessage((data, isText) => { if (++frames === 2) proof = () => listener(data, isText); else listener(data, isText); }) };
  const accepted = desk.bridge.acceptDirect(wire);
  accepted.catch(() => undefined);
  const channel = await connectSecure(mine, handset, desk.identity.fingerprint);
  return { channel, accepted, drop: () => mine.close(1000), prove: () => proof!() };
}

// 2.1.121, seen on Android 14 and 16: the app closes the tunnel once it has sent its proof on the direct way. The PC had not read
// that yet, took the phone for gone and ended its connection, so its phone use, its topics and its synced folders were off
// until the app linked anew – the app itself knew only of a better way to the same PC.
test('a phone changes to a direct way and closes the tunnel before the PC has its proof: its connection stays, and what the PC says meanwhile arrives', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  const tunnel = await link(desk, handset);
  await tunnel.call('events.subscribe', { topics: ['system'] });
  const changes: boolean[] = [];
  desk.links.onChange((_id, online) => changes.push(online));
  const next = await halfDirect(desk, handset);
  tunnel.channel.close();
  await settle();
  desk.bus.emit('notify', { kind: 'info', title: 'Hi', body: 'meanwhile' } as never);
  next.prove();
  await next.accepted;
  const direct = new PhoneEnd(next.channel, { ping: () => 'pong' });
  await until(() => direct.lives.some((live) => live.event === 'notify'), 'the frame of a topic it held before');
  assert.equal(await desk.links.call(PHONE_ID, 'ping', {}), 'pong');
  assert.deepEqual(changes, [], 'it was never gone');
});

// 25.12.2026: what went into a way that was dead already is lost, and the app does not tell its page of the change (relay/PageLink.java linked).
test('a phone hears of each new way, and its events.subscribe says which of its calls are in work and how many events it was sent', async (t) => {
  interface Held { open: number[]; sent: number }
  const desk = await pc();
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  const ways = (phone: PhoneEnd) => phone.lives.filter((live) => live.event === 'link.way').length;
  const tunnel = await link(desk, handset);
  const before = await tunnel.call('events.subscribe', { topics: ['system'] }) as Held;
  assert.deepEqual([before.open, ways(tunnel)], [[], 1], 'the asking call is answered, so it is none in work');
  let late: unknown;
  void tunnel.call('test.slow').then((answer) => { late = answer; }, () => undefined); // its second call
  await until(() => desk.slow.length === 1, 'the slow call');
  desk.bus.emit('notify', { kind: 'info', title: 'Hi', body: 'over the tunnel' } as never);

  const direct = await link(desk, handset, {}, { direct: true });
  await until(() => ways(direct) === 1, 'the word of the new way');
  desk.bus.emit('notify', { kind: 'info', title: 'Hi', body: 'over the direct way' } as never);
  const now = await direct.call('events.subscribe', { topics: [] }) as Held;
  assert.deepEqual(now.open, [2]);
  const events = [...tunnel.lives, ...direct.lives].filter((live) => live.event !== 'link.way');
  assert.ok(events.length >= 2);
  assert.equal(now.sent - before.sent, events.length, 'the word of the way is not counted');
  const answers: unknown[] = []; // both ends count their calls from 1, so the next question waits until this answer is here
  direct.channel.onMessage((message) => { if ((message as { id?: unknown }).id === 2) answers.push((message as { result?: unknown }).result); });
  desk.slow[0]('done');
  await until(() => answers.length === 1, 'the slow answer on the newest way');
  assert.deepEqual([answers, late], [['done'], undefined], 'answered on the newest way');
  assert.deepEqual((await direct.call('events.subscribe', { topics: [] }) as Held).open, []);

  tunnel.channel.close();
  direct.channel.close();
  await until(() => !desk.links.online(PHONE_ID), 'offline');
  const again = await (await link(desk, handset)).call('events.subscribe', { topics: [] }) as Held;
  assert.deepEqual(again.open, []);
  assert.notEqual(again.sent, now.sent, 'a phone that was gone has another count: it holds no topic here any more');
});

test('a proof that never comes keeps nobody linked: the connection ends with that handshake', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  const tunnel = await link(desk, handset);
  const next = await halfDirect(desk, handset);
  const changes: boolean[] = [];
  desk.links.onChange((_id, online) => changes.push(online));
  tunnel.channel.close();
  await settle();
  assert.equal(desk.links.online(PHONE_ID), false, 'no way to it now');
  next.drop();
  await assert.rejects(next.accepted);
  await until(() => changes.length > 0, 'its end');
  assert.deepEqual(changes, [false]);
  const again = await link(desk, handset);
  assert.deepEqual(await again.call('test.who'), { scope: { kind: 'device', deviceId: PHONE_ID, secure: true } });
});

test('a removed phone\'s link ends and a new channel is refused; a person\'s phone gets that person\'s scope', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  const phone = await link(desk, handset);
  new PeopleRepo(desk.db).save({ id: 'per_anaaaaaaaa', name: 'Ana', title: '', avatar: { kind: 'initials', value: 'A' }, status: 'active', owner: false, scopes: DEFAULT_PERSON_SCOPES, createdAt: 0, updatedAt: 0 });
  desk.db.run(`UPDATE devices SET allow = json_set(allow, '$.personId', 'per_anaaaaaaaa') WHERE id = ?`, [PHONE_ID]); // the row names its person (migration 127 for one paired before P8)
  phone.channel.close();
  await until(() => !desk.links.online(PHONE_ID), 'offline');
  const again = await link(desk, handset);
  const who = await again.call('test.who') as { scope: { kind: string; personId?: string; tokenId?: string } };
  assert.equal(who.scope.kind, 'person');
  assert.equal(who.scope.personId, 'per_anaaaaaaaa');
  assert.equal(who.scope.tokenId, undefined, 'no token: the row names the person');
  desk.repo.patch(PHONE_ID, { status: 'revoked', revokedAt: Date.now() });
  desk.bus.emit('device.upserted', { id: PHONE_ID, status: 'revoked', revokedAt: Date.now() } as never);
  await until(() => again.channel.closed, 'the removed phone\'s channel ends');
  await assert.rejects(link(desk, handset), 'a removed phone gets no channel');
});

/** What a phone's channel says besides calls, answers, live frames and beats, and its end, in the order they came. */
function lastWords(phone: PhoneEnd): unknown[] {
  const heard: unknown[] = [];
  phone.channel.onMessage((message) => { if ((message as { t?: unknown }).t === 'removed') heard.push(message); });
  phone.channel.onClose(() => heard.push('closed'));
  return heard;
}

const ANA = { id: 'per_anaaaaaaaa', name: 'Ana', title: '', avatar: { kind: 'initials' as const, value: 'A' }, status: 'active' as const, owner: false, scopes: DEFAULT_PERSON_SCOPES, createdAt: 0, updatedAt: 0 };
const giveToAna = (desk: Pc) => desk.db.run(`UPDATE devices SET allow = json_set(allow, '$.personId', 'per_anaaaaaaaa') WHERE id = ?`, [PHONE_ID]);

// 8.1.8: a removed phone kept the company's plan login, because all it saw was a closed connection – as when the PC quits.
test('a removed phone hears {t:\'removed\'} on every channel before it closes', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  const tunnel = lastWords(await link(desk, handset, {}, { inOrder: true })), direct = lastWords(await link(desk, handset, {}, { inOrder: true, direct: true }));
  desk.repo.patch(PHONE_ID, { status: 'revoked', revokedAt: Date.now() });
  desk.bus.emit('device.upserted', { id: PHONE_ID, status: 'revoked', revokedAt: Date.now() } as never);
  await until(() => tunnel.includes('closed') && direct.includes('closed'), 'both channels end');
  assert.deepEqual([tunnel, direct], [[{ t: 'removed', gone: true }, 'closed'], [{ t: 'removed', gone: true }, 'closed']]);
});

// 5.1.20: the phone connected to a PC that is removed is still the company's; told that it was removed, its app would drop the company.
test('a PC that is out of the company itself closes its phones\' links without a word and serves none', async (t) => {
  let out = false;
  const desk = await pc({ out: () => out });
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  const heard = lastWords(await link(desk, handset, {}, { inOrder: true }));
  assert.ok(desk.links.may(PHONE_ID));
  out = true;
  desk.links.rescope();
  await until(() => heard.includes('closed'), 'its channel ends');
  assert.deepEqual(heard, ['closed']);
  assert.equal(desk.links.may(PHONE_ID), false);
  await assert.rejects(link(desk, handset), 'and no new one');
});

test('a phone that is held here loses its link without a word and gets one again once it is let go', async (t) => {
  let numbers: FakeNumbers | undefined;
  let held = false;
  const desk = await pc({ numbers: () => numbers });
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  numbers = Object.assign(new FakeNumbers(desk.db), { held: (device: { key?: string }) => held && device.key === b64url(handset.publicKey) });
  const heard = lastWords(await link(desk, handset, {}, { inOrder: true }));
  assert.ok(desk.links.may(PHONE_ID));
  held = true;
  desk.links.rescope();
  await until(() => heard.includes('closed'), 'its channel ends');
  assert.deepEqual(heard, ['closed'], 'no word that it was removed: its app would drop the company');
  assert.equal(desk.links.may(PHONE_ID), false);
  await assert.rejects(link(desk, handset), 'and no new one while it is held');
  held = false;
  assert.ok(desk.links.may(PHONE_ID));
  await link(desk, handset);
});

test('a phone whose person has no access any more hears {t:\'removed\'} too', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  new PeopleRepo(desk.db).save(ANA);
  giveToAna(desk);
  const heard = lastWords(await link(desk, handset, {}, { inOrder: true }));
  new PeopleRepo(desk.db).save({ ...ANA, status: 'revoked' });
  desk.links.rescope();
  await until(() => heard.includes('closed'), 'its channel ends');
  assert.deepEqual(heard, [{ t: 'removed', gone: true }, 'closed']);
});

// 2.1.199: the phone's screen says it was removed only when the company did it, so a PC that merely stops serving it must not say gone.
test('a phone this PC only does not serve any more hears {t:\'removed\'} without gone: it is still in the company', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const heard = lastWords(await link(desk, await pairedPhone(desk), {}, { inOrder: true }));
  giveToAna(desk); // its row names a person this PC has no record of
  desk.links.rescope();
  await until(() => heard.includes('closed'), 'its channel ends');
  assert.deepEqual(heard, [{ t: 'removed' }, 'closed']);
});

test('a phone that keeps its access hears only the close: new rights, a PC that quits, rows that cannot be read', async (t) => {
  const ends: Record<string, (desk: Pc) => void> = {
    'given to another person': (desk) => { new PeopleRepo(desk.db).save(ANA); giveToAna(desk); desk.links.rescope(); },
    'the server closes': (desk) => desk.rpc.close(),
    'the links close': (desk) => desk.links.closeAll(),
    'no rows': (desk) => { desk.db.close(); desk.rpc.close(); },
  };
  for (const [why, end] of Object.entries(ends)) {
    const desk = await pc();
    t.after(() => desk.stop());
    const heard = lastWords(await link(desk, await pairedPhone(desk), {}, { inOrder: true }));
    end(desk);
    await until(() => heard.includes('closed'), `${why}: its channel ends`);
    assert.deepEqual(heard, ['closed'], why);
  }
});

test('a phone given to another person while it changes its way comes back with that person\'s scope, not in the connection that waited for it', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  const tunnel = await link(desk, handset);
  const next = await halfDirect(desk, handset);
  tunnel.channel.close();
  await settle();
  new PeopleRepo(desk.db).save({ id: 'per_anaaaaaaaa', name: 'Ana', title: '', avatar: { kind: 'initials', value: 'A' }, status: 'active', owner: false, scopes: DEFAULT_PERSON_SCOPES, createdAt: 0, updatedAt: 0 });
  desk.db.run(`UPDATE devices SET allow = json_set(allow, '$.personId', 'per_anaaaaaaaa') WHERE id = ?`, [PHONE_ID]);
  desk.links.rescope();
  next.prove();
  await next.accepted;
  const who = await new PhoneEnd(next.channel).call('test.who') as { scope: { kind: string; personId?: string } };
  assert.deepEqual([who.scope.kind, who.scope.personId], ['person', 'per_anaaaaaaaa']);
});

test('rescope: a phone given to another person loses the link with the scope it had and links again as theirs; an unchanged one stays', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  const phone = await link(desk, handset);
  desk.links.rescope();
  await settle();
  assert.equal(phone.channel.closed, false, 'the same scope: the link stays');
  new PeopleRepo(desk.db).save({ id: 'per_anaaaaaaaa', name: 'Ana', title: '', avatar: { kind: 'initials', value: 'A' }, status: 'active', owner: false, scopes: DEFAULT_PERSON_SCOPES, createdAt: 0, updatedAt: 0 });
  desk.db.run(`UPDATE devices SET allow = json_set(allow, '$.personId', 'per_anaaaaaaaa') WHERE id = ?`, [PHONE_ID]);
  desk.links.rescope();
  await until(() => phone.channel.closed && !desk.links.online(PHONE_ID), 'the link with the old scope ends');
  const again = await link(desk, handset);
  const who = await again.call('test.who') as { scope: { kind: string; personId?: string } };
  assert.deepEqual([who.scope.kind, who.scope.personId], ['person', 'per_anaaaaaaaa']);
  desk.links.rescope();
  await settle();
  assert.equal(again.channel.closed, false);
});

test('rescope: a phone whose person becomes CEO links again as theirs, with the new role', async (t) => {
  let numbers: FakeNumbers | undefined;
  const desk = await pc({ numbers: () => numbers });
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  const user = (role: 'ceo' | 'member') => {
    numbers!.join({ users: [{ n: 1, kind: 'human', name: 'Lena', role: 'ceo', ref: 'human', status: 'active', addedAt: 0 }, { n: 2, kind: 'human', name: 'Ana', role, ref: 'per_anaaaaaaaa', status: 'active', addedAt: 0 }], devices: [] }, { user: 1, device: 1 });
    numbers!.give(b64url(handset.publicKey), 2);
    new PeopleRepo(desk.db).save({ id: 'per_anaaaaaaaa', name: 'Ana', title: '', avatar: { kind: 'initials', value: 'A' }, status: 'active', owner: false, role, scopes: DEFAULT_PERSON_SCOPES, createdAt: 0, updatedAt: 0 });
  };
  numbers = new FakeNumbers(desk.db, 'Lena');
  user('member');
  const scopeOf = async (phone: PhoneEnd) => (await phone.call('test.who') as { scope: unknown }).scope;
  const phone = await link(desk, handset);
  assert.deepEqual(await scopeOf(phone), { kind: 'person', personId: 'per_anaaaaaaaa', deviceId: PHONE_ID, secure: true, role: 'member' });
  user('ceo');
  desk.links.rescope();
  await until(() => phone.channel.closed && !desk.links.online(PHONE_ID), 'the link with the old scope ends');
  assert.deepEqual(await scopeOf(await link(desk, handset)), { kind: 'person', personId: 'per_anaaaaaaaa', deviceId: PHONE_ID, secure: true, role: 'ceo' });
});

test('a phone of a revoked person is refused in its handshake – its link never comes up, nothing is closed after it', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  new PeopleRepo(desk.db).save({ id: 'per_anaaaaaaaa', name: 'Ana', title: '', avatar: { kind: 'initials', value: 'A' }, status: 'revoked', owner: false, scopes: DEFAULT_PERSON_SCOPES, createdAt: 0, updatedAt: 0 });
  desk.db.run(`UPDATE devices SET allow = json_set(allow, '$.personId', 'per_anaaaaaaaa') WHERE id = ?`, [PHONE_ID]);
  const changes: Array<[string, boolean]> = [];
  desk.links.onChange((id, online) => changes.push([id, online]));
  assert.equal(desk.links.may(PHONE_ID), false, 'its row gives it no scope');
  const [mine, theirs] = socketPair();
  const accepted = desk.bridge.accept(theirs, desk.repo.get(PHONE_ID)!);
  const dialed = connectSecure(mine, handset, desk.identity.fingerprint);
  await assert.rejects(accepted, /Unknown device/, 'the PC refuses it in the handshake');
  await assert.rejects(dialed, 'the phone hears the refusal: no channel');
  await settle();
  assert.deepEqual(changes, [], 'its link never came up – no channel served and closed after the handshake');
  assert.equal(desk.links.online(PHONE_ID), false);
});

for (const [op, args] of [['files', { action: 'list', path: '.' }], ['shell', { do: 'state' }]] as const) test(`op '${op}' prefers the direct link and names the quota when the fallback closes`, async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  const direct = await link(desk, handset, { 'phoneUse.request': () => 'direct' }, { direct: true });
  let started = false;
  const relay = await link(desk, handset, {
    'phoneUse.request': () => { started = true; return new Promise(() => {}); },
  }, { quotaOnClose: true });
  const params = { op, args };
  assert.equal(desk.links.direct(PHONE_ID), true);
  assert.equal(await desk.links.call(PHONE_ID, 'phoneUse.request', params), 'direct');
  direct.channel.close();
  await settle();
  assert.equal(desk.links.direct(PHONE_ID), false);
  const waiting = desk.links.call(PHONE_ID, 'phoneUse.request', params);
  const checked = assert.rejects(waiting, /daily transfer limit/);
  await until(() => started, 'the relayed file request');
  relay.channel.close();
  await checked;
});

test('Felix 09.12.2026: a bad deadline neither waits forever nor ends the call at once – it stays between 120 s and RECORD_WAIT_MS', () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 1e12, -5, 0, undefined]) {
    const ms = phoneUseWait(bad);
    assert.ok(ms >= 120_000 && ms <= RECORD_WAIT_MS, `${bad} → ${ms}`);
  }
  assert.equal(phoneUseWait(1e12), RECORD_WAIT_MS);
  assert.equal(phoneUseWait(20_000), 120_000);
});
