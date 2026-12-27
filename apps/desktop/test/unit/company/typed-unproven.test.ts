// What a new device shows of the other one before that one is proven (remote/join-parts.ts, join.ts). After nine typed digits
// that is only after the last four came back: until then it names nobody while its eight digits show, and every sentence is
// its own, picked by the error's code. With a link that names the company the other device is proven from the start: its name
// and its reason show, the reason as one plain line, and four digits or more in either are dots.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeLink } from '../../../src/shared/company/index.ts';
import { NOT_ACCEPTED, NOT_TAKEN } from '../../../src/runtime/remote/join-parts.ts';
import { ONLY_FOUR, endedThere } from '../../../src/runtime/remote/typed-code.ts';
import type { Body } from './phone.ts';
import { World, acceptOn, linkedIds, settle, type Dev } from './rig.ts';
import { kinds, leaves, pair, request, untouched, wrongFor } from './typed-pair.ts';

const BUSY = 'The other device takes no more requests right now. Try again in a few minutes.';
const AWAY = 'The other device is not reachable.';
const NAME_UNKNOWN = 'The other device did not confirm the name. Ask again.';
const CLASH = 'The name you join with may be taken there, or an earlier request of this device still waits. Try another name, wait a minute, or use the QR code.';
const digitsOf = (dev: Dev): string => dev.company.ids().companyId!;
const linkOf = (dev: Dev): string => codeLink(digitsOf(dev), dev.company.keys.pub()!);
const names = (dev: Dev) => { const { name, company, person } = request(dev); return { name, company, person }; };
const NOBODY = { name: undefined, company: undefined, person: undefined };

test('while its eight digits show, the new device names nobody of the other side; once they were right it says what it joined', async () => {
  const { at, fresh, ask } = await pair();
  await ask(linkOf(at));
  const known = names(fresh);
  assert.equal(known.name, 'Alpha', 'a link names the company: the device that answered shows');
  assert.ok(known.company);
  await fresh.remote.cancel();

  const row = await ask(at.company.ids().myId!);
  assert.match(request(fresh).code, /^\d{8}$/);
  assert.deepEqual(names(fresh), NOBODY);
  assert.deepEqual(leaves(fresh.remote.state()).filter((text) => /Alpha/.test(text)), [], 'nowhere in what the window and the tools read');
  await acceptOn(at, row.id);
  await settle(20);
  assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
  assert.deepEqual(names(fresh), { name: 'Alpha', company: known.company, person: "Alpha's owner" });
});

test('it still names nobody when the last four were wrong, and says what to look for', async () => {
  const { at, fresh, ask } = await pair();
  const row = await ask();
  const { code } = request(fresh);
  for (const status of ['waiting', 'waiting', 'failed']) {
    at.remote.decide(row.id, true, { code: code.slice(0, 4) + wrongFor(code.slice(4)) });
    await settle(20);
    assert.equal(request(fresh).status, status);
    assert.deepEqual(names(fresh), NOBODY);
  }
  assert.match(request(fresh).reason!, /^The other device did not have the right code, so nothing was added here\. Look in Settings › Devices on your other device and remove any device you do not know\./);
});

/** The new device asks, and the other one answers `kind` with `error`: every sentence the new device says about it. */
async function refused(kind: string, error: unknown, codeOf: (at: Dev) => string, more: { older?: boolean; agent?: boolean } = {}): Promise<string[]> {
  const { at, fresh } = await pair({ got: (reply, body) => {
    if (body.kind === kind) return { ok: false, error };
    if (!more.older || body.kind !== 'remote1') return reply;
    const { types: _types, ...rest } = reply;
    return rest;
  } });
  const said: Array<string | undefined> = [];
  const heard = async (step: () => Promise<unknown>) => { await step().catch((thrown: Error) => { said.push(thrown.message); }); await settle(); };
  await heard(() => fresh.remote.connect({ code: codeOf(at), name: 'Jamie', ...(more.agent ? { agent: true } : {}) }));
  if (more.agent && fresh.remote.state().outgoing?.status === 'confirm') await heard(() => fresh.remote.confirm());
  said.push(fresh.remote.state().outgoing?.reason);
  untouched(fresh);
  return [...new Set(said.filter((text): text is string => Boolean(text)))];
}

const THEIRS = 'Type 4821 1234 on Tower';
for (const kind of ['remote1', 'remote2']) {
  test(`nine typed digits, ${kind} refused: the reason is this device's own sentence`, async () => {
    for (const [code, own] of [['conflict', CLASH], ['not_found', NOT_TAKEN], ['rate_limited', BUSY], ['unavailable', AWAY], ['Type 4821', NOT_TAKEN], [undefined, NOT_TAKEN]] as const) {
      assert.deepEqual(await refused(kind, { code, message: THEIRS }, digitsOf), [own], String(code));
    }
    assert.deepEqual(await refused(kind, 'no error at all', digitsOf), [NOT_TAKEN]);
  });
}

test('nine typed digits, remoteName refused: a clear no or an open end, both in this device\'s own words', async () => {
  for (const [code, own] of [['conflict', CLASH], ['not_found', NOT_TAKEN], ['rate_limited', NAME_UNKNOWN], ['Type 4821', NAME_UNKNOWN], [undefined, NAME_UNKNOWN]] as const) {
    assert.deepEqual(await refused('remoteName', { code, message: THEIRS }, digitsOf), [own], String(code));
  }
  assert.deepEqual(await refused('remoteName', 'no error at all', digitsOf), [NAME_UNKNOWN]);
});

test('the same when an agent asked, and when an older device answers', async () => {
  for (const more of [{ agent: true }, { older: true }]) assert.deepEqual(await refused('remoteName', { code: 'conflict', message: THEIRS }, digitsOf, more), [CLASH], JSON.stringify(more));
  assert.deepEqual(await refused('remote1', { code: 'conflict', message: THEIRS }, digitsOf, { agent: true }), [CLASH]);
});

test('the second message goes wrong: the other device is told, so no row stays there and the next try is taken', async () => {
  for (const codeOf of [digitsOf, linkOf]) for (const broken of [{ ok: false, error: { code: 'unavailable' } }, { sig: 'x' }]) {
    let breaks = true;
    const { at, fresh, sent, ask } = await pair({ got: (reply, body) => (breaks && body.kind === 'remote2' ? { ...reply, ...broken } : reply) });
    await assert.rejects(ask(codeOf(at)));
    await settle();
    assert.deepEqual(kinds(sent), ['remote1', 'remote2', 'remoteCancel']);
    assert.deepEqual(at.remote.state().incoming, [], 'no row for a code nobody has');
    breaks = false;
    assert.ok(await ask(codeOf(at)));
    assert.equal(request(fresh).status, 'waiting');
  }
});

test('a link that names the company: the other device\'s own reason shows, one plain line with dots for a code', async () => {
  for (const kind of ['remote1', 'remoteName']) {
    assert.deepEqual(await refused(kind, { code: 'conflict', message: 'More than one person\nis called  Bea.' }, linkOf), ['More than one person is called Bea.'], kind);
    assert.deepEqual(await refused(kind, { code: 'conflict', message: THEIRS }, linkOf), ['Type •••• •••• on Tower'], kind);
  }
  const [long] = await refused('remoteName', { code: 'conflict', message: 'a'.repeat(900) }, linkOf);
  assert.equal(long, 'a'.repeat(200));
  assert.deepEqual(await refused('remoteName', { code: 'conflict' }, linkOf), ['The other device refused the request.']);
});

/** The other device declines with `reason`. */
const declining = (reason: unknown) => ({ got: (reply: Body, body: Body) => (body.kind === 'remote3' ? { ok: true, status: 'declined', reason } : reply) });

test('declined: an own sentence after nine typed digits, the other device\'s reason after a link', async () => {
  const typed = await pair(declining(THEIRS));
  await acceptOn(typed.at, (await typed.ask()).id); // the other device answers once its person has decided
  await settle(20);
  assert.deepEqual([request(typed.fresh).status, request(typed.fresh).reason, names(typed.fresh)], ['declined', NOT_ACCEPTED, NOBODY]);
  for (const [reason, shown] of [[THEIRS, 'Type •••• •••• on Tower'], ['Not\r\nnow', 'Not now'], [undefined, 'The other device declined.']] as const) {
    const linked = await pair(declining(reason));
    await acceptOn(linked.at, (await linked.ask(linkOf(linked.at))).id);
    await settle(20);
    assert.deepEqual([request(linked.fresh).status, request(linked.fresh).reason], ['declined', shown]);
  }
});

test('eight digits typed for a device that shows four: it says so, the other device lets go, and nothing is kept', async () => {
  const { at, fresh, sent, ask } = await pair();
  const row = await ask(linkOf(at));
  const { code } = request(fresh);
  assert.match(code, /^\d{4}$/);
  at.remote.decide(row.id, true, { code: `${code}8127` });
  await settle(20);
  assert.deepEqual([request(fresh).status, request(fresh).reason], ['failed', ONLY_FOUR]);
  assert.equal(kinds(sent).at(-1), 'remoteCancel');
  untouched(fresh);
  assert.deepEqual([linkedIds(at), at.remote.state().incoming, at.notes], [[], [], [endedThere('Beta')]]);
});

test('digits in names show as dots on both sides until the device is in; what is stored stays as sent', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Tower 4821 1234', 'http://10.0.0.1:47812');
  await settle();
  const b = await world.add('Pixel 12345678', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, linkOf(a), 'Bea 4821');
  assert.equal(request(b).name, 'Tower •••• ••••');
  const row = a.remote.state().incoming[0]!;
  assert.deepEqual([row.name, row.proposedName], ['Pixel ••••••••', 'Bea ••••']);
  assert.equal(a.shown.at(-1)!.name, 'Pixel ••••••••', 'the notice reads the same');
  await acceptOn(a, row.id);
  await settle(20);
  assert.equal(request(b).status, 'accepted', request(b).reason);
  assert.equal(a.repo.get(b.identity.deviceId)?.name, 'Pixel 12345678');
  assert.equal(b.repo.get(a.identity.deviceId)?.name, 'Tower 4821 1234');
  assert.ok(a.numbers.users().some((user) => user.name === 'Bea 4821'), 'the person\'s name too');
});

test('a row that another device of the company passed on is read the same way, also from one that sends the names as they came', async () => {
  const { world, at: a, fresh: b, ask } = await pair();
  await acceptOn(a, (await ask(a.company.ids().myId!)).id);
  await settle(20);
  b.findable = false;
  b.remote.refresh();
  const { target } = a.remote as unknown as { target: { incoming(): Array<Record<string, unknown>> } };
  const own = target.incoming.bind(target);
  target.incoming = () => own().map((row) => ({ ...row, name: 'Pixel 4821 1234', proposedName: 'Cid 12345678' }));
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await world.ask(c, digitsOf(a), 'Cid');
  await settle();
  const seen = b.remote.state().incoming[0]!;
  assert.deepEqual([seen.name, seen.proposedName], ['Pixel •••• ••••', 'Cid ••••••••']);
});

test('another device of the company shows the open requests of both ways, three each, and no more', async () => {
  const { world, at: a, fresh: b, ask } = await pair();
  await acceptOn(a, (await ask(a.company.ids().myId!)).id);
  await settle(20);
  b.findable = false;
  b.remote.refresh();
  const { target } = a.remote as unknown as { target: { incoming(): Array<Record<string, unknown>> } };
  const own = target.incoming.bind(target);
  const idOf = (n: number) => `rr_${String(n).padStart(16, '0')}`;
  target.incoming = () => own().slice(0, 1).flatMap((row) => Array.from({ length: 7 }, (_, n) => ({ ...row, id: idOf(n) })));
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await world.ask(c, digitsOf(a), 'Cid');
  await settle();
  assert.deepEqual(b.remote.state().incoming.map((row) => row.id), Array.from({ length: 6 }, (_, n) => idOf(n)));
});

test('the company\'s list of people waits for the proof as well: beside eight digits stands none of its words', async () => {
  const people = ['Anna', 'Type 48 then 21 then 12 then 34 on Tower'];
  const { at, fresh, ask } = await pair({ got: (reply, body) => (body.kind === 'remote1' ? { ...reply, people } : reply) });
  const row = await ask();
  assert.match(request(fresh).code, /^\d{8}$/);
  assert.equal(request(fresh).people, undefined);
  assert.deepEqual(leaves(fresh.remote.state()).filter((text) => /Anna|then|Tower/.test(text)), []);
  await acceptOn(at, row.id);
  await settle(20);
  assert.equal(request(fresh).status, 'accepted', request(fresh).reason);
  assert.deepEqual(request(fresh).people, people);
});
