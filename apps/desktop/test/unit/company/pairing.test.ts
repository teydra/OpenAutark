// identity-sync P5: the one pairing flow between simulated devices – a Company ID join and a My ID join, a third device
// accepted by the second and taken by the first through its signed row, the request shown on every device that may
// accept (first answer wins), and a grant that only the session key opens.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { codeLink } from '../../../src/shared/company/index.ts';
import { acceptOn, World, linkedIds, settle } from './rig.ts';

async function companyOf() {
  const world = new World();
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  return { world, a };
}

test('a Company ID join: its code is typed on the accepting device; Accept names the person; the new device holds the key, its certificate and links', async () => {
  const { world, a } = await companyOf();
  const companyId = a.company.ids().companyId!;
  assert.match(companyId, /^\d{9}$/);
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  assert.equal(b.company.keys.has(), false, 'a device whose first run is not done makes no key');
  const out = await world.ask(b, companyId, 'Bea');
  const mine = b.remote.state().outgoing!;
  assert.equal(mine.kind, 'company');
  assert.equal(mine.company, undefined, 'beside its eight digits the new device names nobody of the other side');
  const row = a.remote.state().incoming[0];
  assert.ok(row, 'the request shows on the accepting device');
  assert.equal(row.kind, 'company');
  assert.equal(row.deviceKind, 'pc');
  assert.match(mine.code, /^\d{8}$/);
  assert.equal(row.digits, 8, 'the accepting device asks for all of them');
  assert.equal(row.proposedName, 'Bea', 'the name the new device proposed');
  assert.equal(out.typed, companyId);
  acceptOn(a, row.id);
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted');
  assert.equal(b.remote.state().outgoing?.company, 'Alpha Co', 'now it says what it joined');
  assert.equal(b.company.ids().companyId, companyId, 'the new device holds the company key');
  const cert = b.company.cert()!;
  assert.equal(cert.company, a.company.keys.pub());
  const user = a.numbers.userOf(a.numbers.users().find((entry) => entry.name === 'Bea')!.ref)!;
  assert.equal(cert.user, user.n, 'its certificate names the new person\'s user number');
  assert.equal(b.numbers.self()!.user, user.n);
  assert.equal(a.repo.get(b.identity.deviceId)?.name, row.name, 'the device keeps the name it gave');
  assert.equal(a.repo.get(b.identity.deviceId)?.personId, user.ref, 'a member\'s device on a CEO\'s device: that person\'s');
  assert.equal(b.repo.get(a.identity.deviceId)?.joinedAs, 'employee', 'the CEO\'s device on a member\'s device: the company\'s');
  assert.ok(a.mesh.online(b.identity.deviceId) && b.mesh.online(a.identity.deviceId), 'the two are linked');
});

test('two companies, one code: the open one only looks and stays as it is; the new one beside it asks with the code it was handed, and is connected', async () => {
  const { world, a } = await companyOf();
  const code = a.company.ids().companyId!;
  const open = await world.add('Open', 'http://10.0.0.2:47812');
  await settle(); // its own numbers are there
  const before = open.company.ids();
  await open.remote.find(code);
  await settle();
  assert.equal(a.remote.state().incoming.length, 0, 'looking asks nobody to let anyone in');
  assert.equal(open.remote.state().outgoing, undefined);
  a.off = true;
  await assert.rejects(open.remote.find(code), /no device with this code/i);

  let handed: string | undefined = code;
  const fresh = await world.add('Fresh', 'http://10.0.0.2:47813', { setUp: false, handed: { code: () => handed, drop: () => { handed = undefined; } } });
  assert.equal(fresh.remote.state().enter, code);
  await assert.rejects(world.ask(fresh, code), /no device with this code/i);
  assert.equal(fresh.remote.state().enter, code, 'nobody answered: the code stays for another try');
  a.off = false;
  await world.ask(fresh, fresh.remote.state().enter!, 'Bea');
  assert.equal(fresh.remote.state().enter, undefined, 'asked: handed over once');
  const row = a.remote.state().incoming[0]!;
  acceptOn(a, row.id);
  await settle(20);
  assert.equal(fresh.remote.state().outgoing?.status, 'accepted');
  assert.equal(fresh.company.ids().companyId, code, 'the new company here is that company');
  assert.ok(a.mesh.online(fresh.identity.deviceId) && fresh.mesh.online(a.identity.deviceId), 'the two ends are linked');
  assert.deepEqual(open.company.ids(), before, 'the open company kept its own codes');
  assert.deepEqual(linkedIds(open), [], 'and is linked to nobody');
});

test('a My ID join: one of that person\'s devices – no person to name, the device is the same user\'s', async () => {
  const { world, a } = await companyOf();
  await settle();
  const myId = a.company.ids().myId!;
  assert.match(myId, /^\d{9}$/);
  assert.notEqual(myId, a.company.ids().companyId);
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, myId);
  const mine = b.remote.state().outgoing!;
  assert.equal(mine.kind, 'personal');
  assert.equal(mine.person, undefined, 'nobody is named before the code was right');
  const row = a.remote.state().incoming[0];
  assert.equal(row.kind, 'personal');
  assert.deepEqual(row.user, { n: 1, name: "Alpha's owner" });
  assert.throws(() => acceptOn(a, row.id, { accountLink: async () => [] }), /My ID/, 'a PC request cannot collect phone grants (it takes the companies itself, profile-pc.ts)');
  acceptOn(a, row.id);
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted');
  assert.equal(b.remote.state().outgoing?.person, "Alpha's owner");
  assert.equal(b.numbers.self()!.user, 1, 'the owner\'s device');
  assert.equal(b.company.ids().myId, myId, 'it answers for the same My ID');
  assert.equal(a.repo.get(b.identity.deviceId)?.personId, undefined, 'my own device: no person, no employer');
  assert.equal(b.repo.get(a.identity.deviceId)?.joinedAs, undefined);
});

test('2.1.83: a Company ID join that names nobody cannot be accepted until it does – no nameless person called like the PC, and the same PC joining again takes its person', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const companyId = a.company.ids().companyId!;
  const humans = () => a.numbers.users().filter((user) => user.kind === 'human' && user.status !== 'removed');
  const before = humans().length;
  const users: number[] = [];
  // In the field: DESKTOP-7QX2MLN joined four times, each a new key, and each Accept made one more person called "DESKTOP-7QX2MLN"
  for (const [at, device] of ['DESKTOP-7QX2MLN', 'DESKTOP-7QX2MLN', "Alpha's owner"].entries()) {
    const dev = await world.add(device, `http://10.0.0.${at + 2}:47812`, { setUp: false });
    await world.ask(dev, companyId);
    const row = a.remote.state().incoming[0]!;
    assert.equal(row.proposedName, undefined);
    assert.throws(() => acceptOn(a, row.id), /has not said who joins yet/, `${device}: Accept waits for a name`);
    assert.equal(a.remote.state().incoming[0]?.id, row.id, 'the request stays open for the name');
    assert.equal(humans().length, before + (at ? 1 : 0), 'nobody was made');
    await dev.remote.joinAs(at === 2 ? 'Cid' : 'Lukas'); // the device's own name never picks a person – also one that is a person's name
    await settle();
    acceptOn(a, row.id);
    await settle(20);
    assert.equal(dev.remote.state().outgoing?.status, 'accepted');
    users.push(dev.numbers.self()!.user);
    dev.findable = false;
  }
  assert.equal(users[1], users[0], 'the PC joining again is Lukas\'s device again, not one more person');
  assert.notEqual(users[2], a.numbers.self()!.user, 'a device called like the owner is not the owner\'s');
  assert.deepEqual(humans().map((user) => user.name).filter((name) => /DESKTOP/.test(name)), [], 'no person called like the PC');
  assert.equal(humans().length, before + 2, 'Lukas and Cid');
});

test('a third device accepted by the second is taken by the first through the row the second signed', async () => {
  // the real numbers: on a member's device the new member's PC is numbered as the user Accept named (remote/accept.ts) –
  // the fake numbers a row by its person only, and a colleague's row names none
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const companyId = a.company.ids().companyId!;
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, companyId, 'Bea');
  acceptOn(a, a.remote.state().incoming[0].id);
  await settle(20);
  // Alpha leaves the network; Charlie finds only Beta, which accepts
  a.off = true;
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await world.ask(c, companyId, 'Cid');
  const onB = b.remote.state().incoming[0];
  assert.ok(onB, 'the member\'s device shows the request (a Company ID: every device of the company)');
  acceptOn(b, onB.id);
  await settle(20);
  assert.equal(c.remote.state().outgoing?.status, 'accepted');
  assert.equal(c.company.ids().companyId, companyId);
  assert.equal(a.repo.list().some((record) => record.publicKey === c.company.selfKey), false, 'Alpha has not heard of Charlie yet');
  assert.equal(c.company.state.rows()[0]?.by, b.company.selfKey, 'Charlie keeps the row Beta signed');
  // Alpha is back: Charlie dials it and shows its row – Alpha takes it, because Beta is in Alpha's list
  a.off = false;
  c.mesh.reconnect();
  await settle(20);
  assert.ok(a.mesh.online(c.identity.deviceId), 'Alpha took Charlie by its signed row');
  assert.ok(linkedIds(a).includes(c.identity.deviceId));
  assert.equal(a.numbers.deviceByKey(c.company.selfKey)?.n, c.numbers.self()!.device, 'with the number Beta gave it');
});

test('a request shows on every device that may accept; the first answer wins and the other device hears it is gone', async () => {
  const { world, a } = await companyOf();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, a.company.ids().myId ?? (await settle(), a.company.ids().myId!));
  acceptOn(a, a.remote.state().incoming[0].id);
  await settle(20);
  assert.ok(a.mesh.online(b.identity.deviceId));
  b.findable = false; // only Alpha holds requests; Beta sees them through the link
  b.remote.refresh();
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await world.ask(c, a.company.ids().companyId!, 'Cid');
  await settle();
  const onA = a.remote.state().incoming[0];
  const onB = b.remote.state().incoming.find((row) => row.id === onA.id);
  assert.ok(onB?.via, 'Beta shows Alpha\'s request');
  assert.deepEqual([onB!.types, onB!.digits], [true, 8], 'and takes the code for it');
  await c.remote.joinAs('Cid C.'); // the joining side names its person, a later name replaces the first
  await settle();
  await acceptOn(b, onB!.id);
  await settle(20);
  assert.equal(c.remote.state().outgoing?.status, 'accepted');
  assert.equal(a.numbers.users().some((user) => user.name === 'Cid C.'), true, 'the holder made the person Charlie named');
  assert.throws(() => a.remote.decide(onA.id, false), /no longer open/);
});

test('a Company ID join: the new device sees the company\'s people and joins as one of them – the accepting side picks no one', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const companyId = a.company.ids().companyId!;
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, companyId, 'Bea');
  acceptOn(a, a.remote.state().incoming[0].id);
  await settle(20);
  const bea = b.numbers.self()!.user;
  b.findable = false;
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await world.ask(c, codeLink(companyId, a.company.keys.pub()!), 'Charlie'); // a link shows the list at once (typed digits: typed-unproven.test.ts)
  assert.deepEqual([...(c.remote.state().outgoing?.people ?? [])].sort(), ["Alpha's owner", 'Bea'], 'the company\'s people to join as');
  await c.remote.joinAs(' bea ');
  await settle();
  acceptOn(a, a.remote.state().incoming[0].id);
  await settle(20);
  assert.equal(c.remote.state().outgoing?.status, 'accepted');
  assert.equal(c.numbers.self()!.user, bea, 'Bea\'s second device');
  assert.equal(a.numbers.users().filter((user) => user.kind === 'human').length, 2, 'no new person');
});

test('a Company ID join under a name two people share: given with the code it ends the request with the reason, typed later it leaves the name the company has', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const companyId = a.company.ids().companyId!;
  for (const [n, name] of [[2, 'Bea'], [3, 'Bee']] as const) {
    const one = await world.add('Bea', `http://10.0.0.${n}:47812`, { setUp: false });
    await world.ask(one, companyId, name);
    acceptOn(a, a.remote.state().incoming[0].id);
    await settle(20);
    one.findable = false;
  }
  a.db.run(`UPDATE people SET name = 'Bea' WHERE name = 'Bee'`); // renamed later: two people share the name
  assert.equal(a.numbers.users().filter((user) => user.name === 'Bea').length, 2, 'two people called Bea');
  const c = await world.add('Charlie-PC', 'http://10.0.0.4:47812', { setUp: false });
  const link = codeLink(companyId, a.company.keys.pub()!); // the company's own reason shows there (typed digits: typed-unproven.test.ts)
  await world.ask(c, link, 'Bea').catch(() => undefined);
  await settle();
  assert.equal(c.remote.state().outgoing?.status, 'failed');
  assert.match(c.remote.state().outgoing?.reason ?? '', /More than one person/);
  assert.equal(a.remote.state().incoming.length, 0, 'nobody can accept it');
  await world.ask(c, link, 'Charlie');
  await assert.rejects(c.remote.joinAs('Bea'), /More than one person/);
  assert.equal(c.remote.state().outgoing?.myName, 'Charlie');
  assert.equal(a.remote.state().incoming[0].proposedName, 'Charlie');
  acceptOn(a, a.remote.state().incoming[0].id);
  await settle(20);
  assert.equal(c.remote.state().outgoing?.status, 'accepted');
  assert.equal(a.numbers.users().filter((user) => user.name === 'Charlie').length, 1);
});

test('a name whose answer is lost ends the request on both sides: nobody can accept it under a name this device does not show', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const companyId = a.company.ids().companyId!;
  const c = await world.add('Charlie-PC', 'http://10.0.0.2:47812', { setUp: false });
  let lose = true;
  c.via = async (target, body) => {
    const reply = await world.post(c, target, body); // the company has the name
    if (lose && body.kind === 'remoteName') throw new Error('timeout');
    return reply;
  };
  await world.ask(c, companyId, "Alpha's owner"); // an existing person, given with the code
  await settle();
  assert.equal(c.remote.state().outgoing?.status, 'failed');
  assert.match(c.remote.state().outgoing?.reason ?? '', /did not confirm the name/);
  assert.equal(a.remote.state().incoming.length, 0, 'the company closed it');
  lose = false;
  await world.ask(c, companyId, 'Charlie');
  lose = true;
  await assert.rejects(c.remote.joinAs("Alpha's owner"), /did not confirm the name/); // and typed later
  await settle();
  assert.equal(c.remote.state().outgoing?.status, 'failed');
  assert.equal(a.remote.state().incoming.length, 0);
  assert.equal(a.numbers.users().filter((user) => user.kind === 'human').length, 1, 'nobody joined');
});

test('an acceptance that arrives while a new name is unanswered is not applied: lost, the request ends; refused, the name before holds', async () => {
  for (const lost of [true, false]) {
    const world = new World({ realNumbers: true });
    const a = await world.add('Alpha', 'http://10.0.0.1:47812');
    await settle();
    const c = await world.add('Charlie-PC', 'http://10.0.0.2:47812', { setUp: false });
    let answer: (() => void) | undefined;
    let hold = false;
    c.via = async (target, body) => {
      if (!hold || body.kind !== 'remoteName') return world.post(c, target, body);
      const before = new Promise<void>((resolve) => { answer = resolve; });
      if (!lost) { await before; return world.post(c, target, body); } // reaches the company after its Accept
      await world.post(c, target, body); // the company has the name, the reply is late and then lost
      await before;
      throw new Error('timeout');
    };
    await world.ask(c, a.company.ids().companyId!, 'Charlie');
    hold = true;
    const renamed = c.remote.joinAs("Alpha's owner").then(() => 'ok', (error: Error) => error.message);
    await settle();
    acceptOn(a, a.remote.state().incoming[0].id);
    await settle(20);
    assert.equal(c.remote.state().outgoing?.status, 'waiting', 'the acceptance waits for the name');
    answer!();
    assert.match(await renamed, lost ? /did not confirm the name/ : /no longer open/);
    await settle(20);
    assert.equal(c.remote.state().outgoing?.status, lost ? 'failed' : 'accepted');
    assert.equal(c.remote.state().outgoing?.myName, 'Charlie');
    if (lost) assert.notEqual(c.company.ids().companyId, a.company.ids().companyId, 'not in the company');
    else assert.equal(a.numbers.users().find((user) => user.n === c.numbers.self()!.user)?.name, 'Charlie');
  }
});

test('two names typed at once go out one after the other: both sides hold the last one', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const c = await world.add('Charlie-PC', 'http://10.0.0.2:47812', { setUp: false });
  let slow = true;
  c.via = async (target, body) => {
    if (body.kind === 'remoteName' && body.name === 'First' && slow) { slow = false; await settle(); }
    return world.post(c, target, body);
  };
  await world.ask(c, a.company.ids().companyId!, 'Charlie');
  await Promise.all([c.remote.joinAs('First'), c.remote.joinAs('Second')]);
  assert.equal(c.remote.state().outgoing?.myName, 'Second');
  assert.equal(a.remote.state().incoming[0].proposedName, 'Second');
});

test('the row names the person here whom Accept links, on every device that shows it, and an Accept of an older row is refused', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const companyId = a.company.ids().companyId!;
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, companyId, 'Ana');
  assert.equal(a.remote.state().incoming[0].user, undefined, 'a new person');
  acceptOn(a, a.remote.state().incoming[0].id);
  await settle(20);
  const ana = b.numbers.self()!.user;
  b.findable = false;
  b.remote.refresh();
  const c = await world.add('Charlie-PC', 'http://10.0.0.3:47812', { setUp: false });
  await world.ask(c, companyId, 'Charlie');
  await settle();
  const before = a.remote.state().incoming[0];
  const onB = b.remote.state().incoming.find((row) => row.id === before.id)!;
  assert.equal(onB.as, before.as);
  await c.remote.joinAs('Ana!');
  await settle();
  const now = a.remote.state().incoming[0];
  assert.deepEqual(now.user, { n: ana, name: 'Ana' });
  assert.deepEqual(b.remote.state().incoming.find((row) => row.id === now.id)?.user, { n: ana, name: 'Ana' }, 'Beta shows the same');
  assert.throws(() => acceptOn(a, before.id, { as: before.as! }), /Who joins has changed/);
  await assert.rejects(async () => acceptOn(b, before.id, { as: onB.as! }), /Who joins has changed/);
  assert.equal(a.remote.state().incoming.length, 1, 'still open');
  await acceptOn(b, now.id, { as: b.remote.state().incoming.find((row) => row.id === now.id)!.as! });
  await settle(20);
  assert.equal(c.numbers.self()!.user, ana);
});

test('a name that only differs in hidden or dropped characters is the person the company has, never a second one', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const companyId = a.company.ids().companyId!;
  const users: number[] = [];
  for (const [at, name] of ['Ren\u00e9', 'Rene!\u0301'].entries()) {
    const dev = await world.add(`PC ${at}`, `http://10.0.0.${at + 2}:47812`, { setUp: false });
    await world.ask(dev, companyId, name);
    acceptOn(a, a.remote.state().incoming[0].id);
    await settle(20);
    users.push(dev.numbers.self()!.user);
    dev.findable = false;
  }
  assert.equal(users[0], users[1], 'one person');
});

test('a My ID join is confirmed only by that person\'s devices – not by a CEO of another person', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, a.company.ids().companyId!, 'Bea');
  acceptOn(a, a.remote.state().incoming[0].id);
  await settle(20);
  const beaId = b.company.ids().myId!;
  b.findable = false; // Alpha holds the request
  const c = await world.add('Charlie', 'http://10.0.0.3:47812', { setUp: false });
  await world.ask(c, beaId);
  assert.equal(c.remote.state().outgoing?.kind, 'personal');
  const onA = a.remote.state().incoming[0]!;
  assert.throws(() => acceptOn(a, onA.id), /person whose My ID/, 'the CEO Alpha may not add a device to Bea');
  const onB = b.remote.state().incoming.find((row) => row.id === onA.id);
  assert.ok(onB, 'Bea\'s own device shows it');
  await acceptOn(b, onB.id);
  await settle(20);
  assert.equal(c.remote.state().outgoing?.status, 'accepted');
  assert.equal(c.numbers.self()!.user, b.numbers.self()!.user, 'Bea\'s device');
});

test('a join that failed on the new device after Accept: asking again takes the old place, and never under another person\'s name', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const companyId = a.company.ids().companyId!;
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  const join = b.numbers.join.bind(b.numbers);
  b.numbers.join = () => { b.numbers.join = join; throw new Error('disk full'); };
  await world.ask(b, companyId, 'Bea');
  acceptOn(a, a.remote.state().incoming[0].id);
  await settle(20);
  const first = b.remote.state().outgoing!;
  assert.equal(first.status, 'failed');
  assert.match(first.reason ?? '', /disk full/, 'the joining device shows why');
  const listed = a.numbers.deviceByKey(b.company.selfKey)!;
  assert.ok(listed, 'the company side had listed it');
  await b.remote.cancel();
  const link = codeLink(companyId, a.company.keys.pub()!);
  for (const other of ['Bea again', "Alpha's owner"]) {
    await world.ask(b, link, other);
    assert.equal(b.remote.state().outgoing?.status, 'failed', other);
    assert.match(b.remote.state().outgoing?.reason ?? '', /already belongs to Bea here/);
    assert.equal(a.remote.state().incoming.length, 0, 'nothing to accept');
    await b.remote.cancel();
  }
  await world.ask(b, link); // names nobody: the row shows whose device it is
  assert.deepEqual(a.remote.state().incoming[0].user, { n: listed.user, name: 'Bea' });
  await assert.rejects(async () => b.remote.joinAs("Alpha's owner"), /already belongs to Bea here/);
  await b.remote.joinAs('Bea');
  assert.deepEqual(a.remote.state().incoming[0].user, { n: listed.user, name: 'Bea' });
  acceptOn(a, a.remote.state().incoming[0].id);
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted', b.remote.state().outgoing?.reason);
  assert.deepEqual(b.numbers.self(), { user: listed.user, device: listed.n }, 'the old place');
  assert.equal(a.numbers.users().filter((user) => user.kind === 'human').length, 2, 'no second person for the same device');
});

test('a device that brings an id the company already gave – removed, or in use by another key – is refused before anything is written', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const companyId = a.company.ids().companyId!;
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, companyId, 'Bea');
  acceptOn(a, a.remote.state().incoming[0].id);
  await settle(20);
  assert.equal(b.remote.state().outgoing?.status, 'accepted', b.remote.state().outgoing?.reason);
  const bea = a.numbers.deviceByKey(b.company.selfKey)!;
  b.off = true;
  const people = () => a.numbers.users().map((user) => user.name);
  const before = people();
  let next = 3;
  /** A device with a key of its own that calls itself Bea's. */
  const pretend = async (name: string, reason: RegExp) => {
    const c = await world.add(`Gamma ${next}`, `http://10.0.0.${next++}:47812`, { setUp: false });
    const info = c.mesh.selfInfo.bind(c.mesh);
    c.mesh.selfInfo = () => ({ ...info(), id: b.identity.deviceId });
    await world.ask(c, codeLink(companyId, a.company.keys.pub()!), name);
    const row = a.remote.state().incoming[0];
    assert.ok(row, 'the request shows');
    const stored = a.repo.get(b.identity.deviceId);
    acceptOn(a, row.id, { code: c.remote.state().outgoing!.code }); // by its id the rig would read Bea's own device
    await settle(20);
    assert.equal(c.remote.state().outgoing?.status, 'declined', name);
    assert.match(c.remote.state().outgoing?.reason ?? '', reason);
    assert.equal(c.company.cert(), undefined, 'no certificate');
    assert.deepEqual(people(), before, 'no new person');
    assert.deepEqual(a.repo.get(b.identity.deviceId), stored, 'the stored row is untouched');
    assert.equal(a.numbers.deviceByKey(c.company.selfKey), undefined, 'the new key is not listed');
  };
  await pretend('Cleo', /already belongs to someone else/);
  await pretend('Bea', /already uses this id or key/);
  a.mesh.revoke(b.identity.deviceId);
  assert.ok(a.numbers.deviceByRef(b.identity.deviceId)?.removedAt, 'removed, its number kept');
  await pretend('Cleo', /was removed from the company/);
  await pretend('Bea', /was removed from the company/);
  assert.equal(a.numbers.deviceByRef(b.identity.deviceId)?.user, bea.user);
});

test('a grant opens only with the request\'s session key, and a device in a company refuses to join another', async () => {
  const { world, a } = await companyOf();
  const other = await world.add('Omega', 'http://10.0.0.9:47812');
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(b, a.company.ids().companyId!, 'Bea');
  acceptOn(a, a.remote.state().incoming[0].id);
  await settle(20);
  await assert.rejects(b.remote.connect({ code: other.company.ids().companyId! }), /in a company already/);
  assert.throws(() => acceptOn(b, 'rr_0000000000000000'), /no longer open/);
  await assert.rejects(b.remote.connect({ code: '123456789' }), /typo/);
});
