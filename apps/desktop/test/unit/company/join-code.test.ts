// 2.1.87 join codes (remote/invites.ts, shared/company/invite.ts) through the one pairing flow, with the real numbers
// island: a device that proves the code joins with nothing shown and nobody accepting, once, within 30 minutes, as the
// device the code was made for; a used, expired or revoked code, a wrong one, a seal from another pairing or changed on
// the way, and a code whose key bind names another company key are refused – and none of those uses the code up.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { World, settle, type Dev } from './rig.ts';
import { INVITE_TTL_MS, inviteText, readInvite } from '../../../src/shared/company/index.ts';
import { Invites, INVITES_OPEN_MAX } from '../../../src/runtime/remote/invites.ts';
import { NO_INVITE_DEVICE } from '../../../src/runtime/remote/find.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

async function companyOf() {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  return { world, a };
}

const inCompany = (a: Dev, b: Dev) => a.repo.list().some((row) => row.publicKey === b.company.selfKey && row.status !== 'revoked');
const failure = (code: string, message?: RegExp | string) => (error: unknown) => {
  assert.ok(error instanceof WorkforceError, String(error));
  assert.equal(error.code, code, error.message);
  if (message instanceof RegExp) assert.match(error.message, message);
  else if (message) assert.equal(error.message, message);
  return true;
};
/** The kinds of pairing POSTs a device sends (and the bodies), passing them on unchanged unless `change` returns another body. */
function watch(world: World, dev: Dev, change?: (body: Record<string, unknown>) => Record<string, unknown> | undefined) {
  const sent: Array<Record<string, unknown>> = [];
  dev.via = async (address, body) => { sent.push(body); return world.post(dev, address, change?.(body) ?? body); };
  return sent;
}

test('a join code: the new device joins with nothing shown, as the worker the code names, and the code is used', async () => {
  const { world, a } = await companyOf();
  const { code, invite } = await a.remote.invite({});
  assert.match(code, /^AJ1-\d{9}-[A-Za-z0-9_-]{43}$/);
  assert.ok(code.startsWith(`AJ1-${a.company.ids().companyId}-`), 'it finds the company by its Company ID');
  assert.deepEqual([invite.status, invite.role, invite.name, invite.expiresAt - invite.createdAt], ['open', 'worker', 'Cloud PC', INVITE_TTL_MS]);
  const secret = code.slice(-43);
  assert.ok(!JSON.stringify(a.remote.invites()).includes(secret) && !JSON.stringify(a.db.all('SELECT * FROM kv')).includes(secret), 'the code is kept as a hash only');

  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  const sent = watch(world, b);
  const out = await b.remote.connect({ code });
  assert.equal(out.invite, true);
  assert.equal(out.typed, a.company.ids().companyId, 'the request names the Company ID, never the code');
  assert.deepEqual([a.shown.length, a.remote.state().incoming.length], [0, 0], 'nothing shows on the device that made the code');
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted', b.remote.state().outgoing?.reason);
  assert.ok(!JSON.stringify(b.remote.state()).includes(secret), 'the joining side does not show the code either');
  assert.ok(!JSON.stringify(sent).includes(secret), 'the secret never goes in clear');
  assert.deepEqual(sent.map((body) => body.kind).filter((kind) => kind !== 'remote3'), ['remote1', 'remote2', 'remoteInvite']);

  const cloud = a.numbers.users().find((user) => user.name === 'Cloud PC')!;
  assert.ok(cloud, 'a member called like the code');
  assert.equal(cloud.role, 'member');
  assert.equal(b.numbers.self()?.user, cloud.n, "the cloud PC is that member's device");
  assert.equal(a.repo.get(b.identity.deviceId)?.personId, cloud.ref);
  assert.equal(b.repo.get(a.identity.deviceId)?.joinedAs, 'employee');
  assert.ok(inCompany(a, b) && a.mesh.online(b.identity.deviceId), 'linked');
  assert.deepEqual(a.remote.invites().map((row) => [row.id, row.status]), [[invite.id, 'used']]);
  assert.ok(a.remote.invites()[0].usedAt);
});

test('one use: a second device with the same code is refused and stays out', async () => {
  const { world, a } = await companyOf();
  const { code } = await a.remote.invite({});
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await b.remote.connect({ code });
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted');
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await assert.rejects(c.remote.connect({ code }), failure('conflict', /used already/));
  await settle(20);
  assert.ok(!inCompany(a, c));
  assert.deepEqual([a.shown.length, a.remote.state().incoming.length], [0, 0]);
});

test('code life: after 30 minutes the code is refused and listed expired; a revoked code too', async () => {
  const { world, a } = await companyOf();
  const late = await a.remote.invite({ name: 'Late' });
  a.clock.advance(INVITE_TTL_MS - 1);
  assert.equal(a.remote.invites()[0].status, 'open', 'still open a moment before');
  a.clock.advance(1);
  assert.equal(a.remote.invites()[0].status, 'expired');
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await assert.rejects(b.remote.connect({ code: late.code }), failure('conflict', /expired/));

  const gone = await a.remote.invite({ name: 'Gone' });
  assert.equal(a.remote.revokeInvite(gone.invite.id), 1);
  assert.equal(a.remote.revokeInvite(gone.invite.id), 0, 'revoked already');
  assert.throws(() => a.remote.revokeInvite('ai_AAAAAAAAAAAAAAAAAAAAAA'), failure('not_found'));
  const row = a.remote.invites().find((entry) => entry.id === gone.invite.id)!;
  assert.equal(row.status, 'revoked');
  assert.ok(row.revokedAt);
  await assert.rejects(b.remote.connect({ code: gone.code }), failure('conflict', /revoked/));
  await settle(20);
  assert.ok(!inCompany(a, b));
  a.clock.advance(25 * 60 * 60_000);
  assert.deepEqual(a.remote.invites(), [], 'a closed code is listed for a day');
});

test('a wrong code: its secret names no code here – refused, nothing shown, the real code stays open', async () => {
  const { world, a } = await companyOf();
  const { code } = await a.remote.invite({});
  const read = readInvite(code);
  const wrong = inviteText(read.companyId, read.bind, new Uint8Array(randomBytes(16)));
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await assert.rejects(b.remote.connect({ code: wrong }), failure('not_found', 'This join code is not known on this device.'));
  await assert.rejects(b.remote.connect({ code: code.slice(0, -2) }), failure('bad_request', /not complete/));
  assert.deepEqual([a.shown.length, a.remote.state().incoming.length, a.remote.invites()[0].status], [0, 0, 'open']);
  await b.remote.connect({ code });
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted');
});

test('a guess at the secret of a code whose id is known counts as a wrong try and never ends the code; the same device may redeem again', async () => {
  const { a } = await companyOf();
  const { code, invite } = await a.remote.invite({});
  const invites = new Invites({
    db: a.db, now: () => a.clock.now(), numbers: () => a.numbers, listedUser: () => undefined,
    companyPub: () => a.company.keys.pub(), companyId: () => a.company.ids().companyId, devicePub: () => a.mesh.selfInfo().pub,
  });
  const guess = await invites.redeem(invite.id, new Uint8Array(16), 'pub-x');
  assert.deepEqual(guess, { code: 'forbidden', message: 'This join code is not valid.' });
  assert.deepEqual([a.remote.invites()[0].status, a.remote.invites()[0].wrongTries], ['open', 1], 'devices.list shows the try');
  const { secret } = readInvite(code);
  assert.deepEqual(await invites.redeem(invite.id, secret, 'pub-x'), { newPerson: { name: 'Cloud PC' }, own: false });
  assert.deepEqual(await invites.redeem(invite.id, secret, 'pub-x'), { newPerson: { name: 'Cloud PC' }, own: false }, 'its answer got lost: the same key again');
  assert.equal((await invites.redeem(invite.id, secret, 'pub-y') as { code: string }).code, 'conflict', 'another key: used');
  assert.equal(invites.known(invite.id, 'pub-y')?.code, 'conflict');
  assert.equal(invites.known(invite.id, 'pub-x'), undefined);
  assert.equal(invites.known('ai_short', 'pub-x')?.code, 'not_found');
});

test('replay: a sealed secret changed on the way, or taken from another pairing, is refused and the code stays open', async () => {
  const { world, a } = await companyOf();
  const { code } = await a.remote.invite({});
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  let taken = '';
  watch(world, b, (body) => {
    if (body.kind !== 'remoteInvite') return undefined;
    taken = body.sealed as string;
    const flipped = taken.slice(0, 10) + (taken[10] === 'A' ? 'B' : 'A') + taken.slice(11);
    return { ...body, sealed: flipped };
  });
  await assert.rejects(b.remote.connect({ code }), failure('forbidden', 'This join code is not valid.'));
  assert.ok(taken);
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  watch(world, c, (body) => (body.kind === 'remoteInvite' ? { ...body, sealed: taken } : undefined));
  await assert.rejects(c.remote.connect({ code }), failure('forbidden', 'This join code is not valid.'), "Beta's sealed secret does not open in Charlie's pairing");
  await settle(20);
  assert.ok(!inCompany(a, b) && !inCompany(a, c));
  assert.deepEqual([a.remote.invites()[0].status, a.remote.invites()[0].wrongTries, a.shown.length], ['open', undefined, 0]);

  const sent = watch(world, b);
  await b.remote.connect({ code });
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted');
  const proof = sent.find((body) => body.kind === 'remoteInvite')!;
  const again = await world.post(b, a.address, proof) as { ok: boolean; error?: { code: string } };
  assert.deepEqual([again.ok, again.error?.code], [false, 'not_found'], 'the same proof again: that request is over');
  assert.equal(a.numbers.users().filter((user) => user.name === 'Cloud PC').length, 1);
});

test('key bind: a device whose company key is not the one the code binds is never asked', async () => {
  const { world, a } = await companyOf();
  const { code } = await a.remote.invite({});
  const read = readInvite(code);
  const other = inviteText(read.companyId, new Uint8Array(randomBytes(16)), read.secret);
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  const sent = watch(world, b);
  await assert.rejects(b.remote.connect({ code: other }), failure('not_found', NO_INVITE_DEVICE));
  assert.deepEqual(sent.map((body) => body.kind), [], 'not even remote1 went');
  assert.equal(a.remote.invites()[0].status, 'open');
});

test('device bind (review of PR 911): another device of the same company is never asked, even when it is found first', async () => {
  const { world, a } = await companyOf();
  const own = await a.remote.invite({ role: 'own', name: 'Build box' });
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await b.remote.connect({ code: own.code });
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted', b.remote.state().outgoing?.reason);
  b.remote.refresh();
  await settle(20);
  const { code } = await b.remote.invite({ role: 'own', name: 'Cloud' }); // made on the second device: the first one is found first
  const c = await world.add('Gamma', 'http://10.0.0.3:47812', { setUp: false });
  const to: string[] = [];
  c.via = async (address, body) => { to.push(`${String(body.kind)} ${address}`); return world.post(c, address, body); };
  await c.remote.connect({ code });
  await settle(20);
  assert.equal(c.remote.state().outgoing?.status, 'accepted', c.remote.state().outgoing?.reason);
  assert.ok(to.length > 0 && to.every((line) => line.endsWith(b.address)), `only the device that made the code is asked: ${to.join(', ')}`);
  assert.equal(b.numbers.deviceByKey(c.company.selfKey)?.user, b.numbers.self()?.user, "the new device is the maker's own");
});

test("role 'own': the new device is the maker's own; a member cannot make a worker code; at most five open", async () => {
  const { world, a } = await companyOf();
  const { code, invite } = await a.remote.invite({ role: 'own', name: 'Build box' });
  assert.deepEqual([invite.role, invite.name], ['own', 'Build box']);
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await b.remote.connect({ code });
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted', b.remote.state().outgoing?.reason);
  assert.deepEqual(b.numbers.self(), { user: 1, device: 2 }, "the CEO's second device");
  assert.equal(a.numbers.deviceByKey(b.company.selfKey)?.user, 1);

  await assert.rejects(a.remote.invite({ name: "Alpha's owner" }), failure('conflict', /is a CEO here/), "a worker named like a CEO");
  await assert.rejects(a.remote.invite({ role: 'admin' as never }), failure('bad_request'));
  for (let i = a.remote.invites().filter((row) => row.status === 'open').length; i < INVITES_OPEN_MAX; i += 1) await a.remote.invite({ name: `PC ${i}` });
  await assert.rejects(a.remote.invite({}), failure('rate_limited'));
  assert.equal(a.remote.revokeInvite('all'), INVITES_OPEN_MAX);
  await a.remote.invite({});
  a.findable = false;
  await assert.rejects(a.remote.invite({}), failure('unavailable'), 'a device that accepts no requests makes no code');
});

test('a worker code needs a CEO: a member\'s device is refused; a second worker code with the same name adds a device to that member', async () => {
  const { world, a } = await companyOf();
  const first = await a.remote.invite({});
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await b.remote.connect({ code: first.code });
  await settle(20);
  const cloud = a.numbers.users().find((user) => user.name === 'Cloud PC')!;
  await assert.rejects(b.remote.invite({}), failure('forbidden', /CEO/), "the cloud PC (a member's device) cannot make a worker code");

  const second = await a.remote.invite({});
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await c.remote.connect({ code: second.code });
  await settle(20);
  assert.equal(c.remote.state().outgoing?.status, 'accepted', c.remote.state().outgoing?.reason);
  assert.equal(c.numbers.self()?.user, cloud.n, "Cloud PC's second device, no second person");
  assert.equal(a.numbers.users().filter((user) => user.name === 'Cloud PC').length, 1);
});

test('while a code still looks for its company the state says so, to a window that did not begin it too, and no longer than that', async () => {
  const { world, a } = await companyOf();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  const heard: boolean[] = [];
  b.bus.on('remote.updated', (state) => heard.push(state.starting === true));
  let answer!: () => void;
  const waits = new Promise<void>((resolve) => { answer = resolve; });
  b.via = async (address, body) => { await waits; return world.post(b, address, body); };
  const code = a.company.ids().companyId!;
  const first = b.remote.connect({ code, name: 'Bea' });
  assert.deepEqual([b.remote.state().starting, b.remote.state().outgoing], [true, undefined]);
  assert.deepEqual(heard, [true]);
  await assert.rejects(b.remote.connect({ code, name: 'Bea' }), failure('conflict', /starting already/));
  assert.equal(b.remote.state().starting, true, 'a second press ends nothing');
  answer();
  await first;
  assert.deepEqual([b.remote.state().starting, b.remote.state().outgoing?.status], [undefined, 'waiting']);
  assert.equal(heard.at(-1), false);
  b.remote.cancel();
  await settle();
  heard.length = 0;
  a.off = true;
  await assert.rejects(b.remote.connect({ code, name: 'Bea' }));
  assert.equal(b.remote.state().starting, undefined);
  assert.deepEqual([heard[0], heard.at(-1)], [true, false], 'found nothing: that is told as well');
});