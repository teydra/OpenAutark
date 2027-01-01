// 24.12.2026: a member's own PC shows the company's logo, not only the name it joined with – after joining and after every
// change –, while a company of their own keeps its own, and no other file of the company goes out that way.
// Two PCs over the mesh rig (Laptop: the company's, Tower: the member's), each with real settings and a real file store.
// Owns: these assertions only. Never: network or real timers.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import * as cardSource from '../../../src/runtime/devices/company-card.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { blobPiece } from '../../../src/runtime/devices/sync/blobs.ts';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import { companyPeople, keptCeo, keptPeople } from '../../../src/runtime/people/company-people.ts';
import { PeopleRepo } from '../../../src/runtime/people/repo.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { roomDefaults } from '../../../src/shared/model/room-defaults.ts';
import type { Person } from '../../../src/shared/model/people.ts';
import { COMPANY_NOTE_MAX } from '../../../src/shared/model/settings-scope.ts';
import { tempDir } from '../store/helpers.ts';
import { silentLog } from './fakes.ts';
import { idOf, linkedPair, makeNode, settle, until, type Node } from './mesh-nodes.ts';

/** The cards' own calls that have no answer yet: `quiet` waits for them, however slow the machine is. */
const calls = new Set<Promise<unknown>>();
const counted = ({ mesh }: Node): cardSource.CardDeps['mesh'] => ({
  register: (...args) => mesh.register(...args),
  online: (id) => mesh.online(id),
  call: (...args) => {
    const call = mesh.call(...args);
    calls.add(call);
    void call.catch(() => undefined).finally(() => calls.delete(call));
    return call;
  },
});

/** A picture of `size` bytes that begins like a PNG. */
const png = (mark: number, size = 64) => { const bytes = new Uint8Array(size).fill(mark); bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); return bytes; };

function withCard(node: Node, dir: string, company: string) {
  const { db, bus, clock } = node;
  const settings = new SettingsStore({ db, bus, clock, env: { locale: 'en-US', timezone: 'UTC' } });
  const files = new Blobs({ db, blobs: path.join(dir, node.name), clock, log: silentLog });
  settings.update({ profile: { company, name: `${node.name}'s person` } });
  const waits: Array<{ fn: () => void; ms: number }> = [];
  const timers = { set: (fn: () => void, ms: number) => { const wait = { fn, ms }; waits.push(wait); return wait; }, clear: (handle: unknown) => { const at = waits.indexOf(handle as never); if (at >= 0) waits.splice(at, 1); } };
  const card = new cardSource.CompanyCard({ s: { db, bus, log: silentLog, settings, files } as unknown as Pick<RuntimeServices, 'db' | 'bus' | 'log' | 'settings' | 'files'>, mesh: counted(node), timers });
  return { node, settings, files, card, waits, profile: () => settings.get().profile };
}

/** The company's PC and a member's, linked; `seat: false`: the member's PC does not know yet that it joined a company. */
async function pair(t: TestContext, { seat = true, own = false } = {}) {
  const temp = tempDir();
  const { a, b } = await linkedPair({ personOfTower: 'per_ben' });
  const company = withCard(a, temp.dir, 'Northlight Studio');
  const member = withCard(b, temp.dir, own ? "Ben's Bikes" : 'Old name');
  if (own) b.db.run("INSERT INTO agents (id, name, avatar, created_by, created_at, updated_at) VALUES ('ag_mine', 'Mine', '{}', 'human', 1, 1)");
  if (seat) join(b, a);
  t.after(async () => { company.card.stop(); member.card.stop(); a.mesh.close(); b.mesh.close(); await settle(); temp.cleanup(); });
  /** Until what the last step started has run out on both sides. */
  const quiet = async () => {
    await settle();
    do { await Promise.allSettled(calls); await member.card.settled(); await settle(); } while (calls.size > 0);
  };
  const relink = async () => {
    b.cut?.(); a.cut?.();
    b.mesh.unlink(); a.mesh.unlink();
    await settle();
    await b.mesh.connect(idOf(a));
    await until(() => a.mesh.online(idOf(b)) && b.mesh.online(idOf(a)), 'the link again');
    await quiet();
  };
  return { a, b, company, member, quiet, relink };
}

/** The member's PC joined the company: its link says so, and the company's lists date its own row and name who accepted it (numbers/lists.ts join). */
function join(member: Node, company: Node): void {
  new DevicesRepo(member.db).patch(idOf(company), { joinedAs: 'employee' });
  const now = member.clock.now();
  member.db.run('UPDATE devices SET added_by = (SELECT n FROM devices WHERE id = ?), added_at = ?, paired_at = ? WHERE self = 1', [idOf(company), now, now]);
}
/** What the member's PC hears when the company's lists arrived. */
const lists = (member: Node) => member.bus.emit('numbers.changed', {} as never);

test("a member's PC takes the company's name and logo as it links, keeps its own person's name, and follows each change", async (t) => {
  const { company, member, quiet } = await pair(t);
  const logo = await company.files.put(png(1, 700_000), 'logo.png', 'image/png'); // several pieces
  company.settings.update({ profile: { logoFileId: logo.id } });
  company.card.start();
  member.card.start();
  lists(member.node);
  await quiet();
  assert.deepEqual([member.profile().company, member.profile().logoFileId, member.profile().name], ['Northlight Studio', logo.id, "Tower's person"]);
  assert.equal(Buffer.compare(await member.files.read(logo.id), Buffer.from(png(1, 700_000))), 0, 'the picture itself is there');
  assert.equal(member.files.get(logo.id)?.mime, 'image/png');

  const next = await company.files.put(png(2), 'new.png', 'image/png');
  company.settings.update({ profile: { company: 'Northlight & Co', logoFileId: next.id } });
  await quiet();
  assert.deepEqual([member.profile().company, member.profile().logoFileId], ['Northlight & Co', next.id], 'at once, without a restart');

  company.settings.update({ profile: { logoFileId: null as unknown as undefined } }); // as the settings page clears it
  await quiet();
  assert.deepEqual([member.profile().company, member.profile().logoFileId ?? null], ['Northlight & Co', null], 'a logo taken away is gone there too');
});

test("the note for the whole company comes with it, also without a name or a logo, follows each change and goes when it is emptied; the person's own note stays", async (t) => {
  const { b, company, member, quiet } = await pair(t);
  company.settings.update({ profile: { company: '', companyNote: 'The office PC is for the team.', deviceUse: "Olga's laptop is private." } });
  member.settings.update({ profile: { deviceUse: "Ben's tablet is private." } });
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.deepEqual([member.profile().company, member.profile().companyNote, member.profile().deviceUse], ['Old name', 'The office PC is for the team.', "Ben's tablet is private."]);
  company.settings.update({ profile: { companyNote: 'Nobody works after eight.\nCustomer files stay here.' } });
  await quiet();
  assert.equal(member.profile().companyNote, 'Nobody works after eight.\nCustomer files stay here.', 'at once');
  company.settings.update({ profile: { companyNote: null as unknown as undefined } });
  await quiet();
  assert.equal(member.profile().companyNote || null, null);
  assert.equal(member.profile().deviceUse, "Ben's tablet is private.");
});

test("a PC of the company from before the note leaves the one that is there; what the settings would refuse is taken as they take it", async (t) => {
  const { a, b, member, quiet } = await pair(t);
  let answer: Record<string, unknown> = { company: 'Northlight Studio', logo: null, note: `\u0007One\r\ntwo ${'x'.repeat(5000)}` };
  a.mesh.register('company.card', async () => answer, ['employee']);
  member.card.start();
  lists(b);
  await quiet();
  const taken = member.profile().companyNote!;
  assert.ok(taken.startsWith('One\ntwo xxx'), 'without the control characters');
  assert.equal(taken.length, COMPANY_NOTE_MAX);
  assert.equal(member.waits.length, 0, 'and is not asked for again');
  answer = { company: 'Northlight & Co', logo: null };
  await a.mesh.call(idOf(b), 'company.card.changed', {});
  await quiet();
  assert.deepEqual([member.profile().company, member.profile().companyNote], ['Northlight & Co', taken]);
});

/** The note's line in a company PC's change list: no sync runs in this rig, which would keep it. */
const noted = (node: Node, l: number, at: number) => new Feed(node.db, () => 0).put('settings', 'profile.companyNote', { l, at, by: idOf(node) });

/** Another PC of the company starts and links to the member's; nothing syncs it with the first one. */
async function otherPc(t: TestContext, b: Node) {
  const temp = tempDir();
  const c = await makeNode('Studio', 'http://10.0.0.3:47811');
  const studio = withCard(c, temp.dir, 'Northlight Studio');
  t.after(async () => { studio.card.stop(); c.mesh.close(); await settle(); temp.cleanup(); });
  studio.card.start();
  b.mesh.add(c.mesh.selfInfo(), { side: 'joiner' });
  c.mesh.add(b.mesh.selfInfo(), { side: 'inviter', personId: 'per_ben' });
  new DevicesRepo(b.db).patch(idOf(c), { joinedAs: 'employee' });
  await until(() => b.mesh.online(idOf(c)) && c.mesh.online(idOf(b)), 'the link to the other PC');
  return { c, studio };
}

test('a PC of the company that was off does not bring its older note back; every newer one counts, also an emptied one', async (t) => {
  const { a, b, company, member, quiet } = await pair(t);
  const note = () => member.profile().companyNote || null;
  noted(a, 50, 5_000);
  company.settings.update({ profile: { companyNote: 'The office PC is for the team.' } });
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.equal(note(), 'The office PC is for the team.');

  // The other PC starts: it never had a note, then holds the older one, each with a new name of the company.
  const { c, studio } = await otherPc(t, b);
  studio.settings.update({ profile: { company: 'Northlight One' } });
  await quiet();
  assert.deepEqual([member.profile().company, note()], ['Northlight One', 'The office PC is for the team.'], 'never had one');
  noted(c, 40, 4_000);
  studio.settings.update({ profile: { company: 'Northlight Two', companyNote: 'The office PC is for everyone.' } });
  await quiet();
  assert.deepEqual([member.profile().company, note()], ['Northlight Two', 'The office PC is for the team.'], 'an older one');

  // A change on a PC that had not synced: later by one of the two times is enough, its clock may be behind.
  noted(c, 41, 6_000);
  studio.settings.update({ profile: { companyNote: 'Nobody works after eight.' } });
  await quiet();
  assert.equal(note(), 'Nobody works after eight.');
  noted(a, 51, 5_500);
  company.settings.update({ profile: { companyNote: 'Nobody works after seven.' } });
  await quiet();
  assert.equal(note(), 'Nobody works after seven.');

  // Synced, then emptied there: it goes here too, and the first PC does not bring it back.
  noted(c, 52, 7_000);
  studio.settings.update({ profile: { companyNote: null as unknown as undefined } });
  await quiet();
  assert.equal(note(), null);
  company.settings.update({ profile: { company: 'Northlight Three' } });
  await quiet();
  assert.deepEqual([member.profile().company, note()], ['Northlight Three', null]);

  // The PC that gave the last one went back to a backup: what it says counts.
  noted(c, 30, 3_000);
  studio.settings.update({ profile: { companyNote: 'From the backup.' } });
  await quiet();
  assert.equal(note(), 'From the backup.');

  // This PC joined another company since: what it took before says nothing about the notes there.
  noted(c, 60, 8_000);
  studio.settings.update({ profile: { companyNote: 'Of the first company.' } });
  await quiet();
  b.db.run('UPDATE devices SET added_at = added_at + 1000, paired_at = paired_at + 1000 WHERE self = 1');
  noted(a, 2, 20);
  company.settings.update({ profile: { companyNote: 'Of the next company.' } });
  await quiet();
  assert.equal(note(), 'Of the next company.');
});

for (const [way, remove] of [
  ['as the list says so', (b: Node, c: Node) => { b.db.run('UPDATE devices SET revoked_at = ? WHERE id = ?', [b.clock.now(), idOf(c)]); lists(b); }], // numbers/lists.ts put
  ['as a signed removal ends it here', (b: Node, c: Node) => b.mesh.revoke(idOf(c), b.clock.now())], // company/compose.ts removeHere; the list row after it says nothing new
] as const) test(`the note of a PC that was removed before it synced goes ${way}; one that is only off keeps it`, async (t) => {
  const { a, b, company, member, quiet } = await pair(t);
  noted(a, 50, 5_000);
  company.settings.update({ profile: { companyNote: 'The office PC is for the team.' } });
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  const { c, studio } = await otherPc(t, b);
  noted(c, 60, 8_000);
  studio.settings.update({ profile: { companyNote: 'Nobody works after eight.' } });
  await quiet();
  assert.equal(member.profile().companyNote, 'Nobody works after eight.');

  c.mesh.unlink();
  await settle();
  company.settings.update({ profile: { company: 'Northlight One' } });
  lists(b);
  await quiet();
  assert.deepEqual([member.profile().company, member.profile().companyNote], ['Northlight One', 'Nobody works after eight.'], 'only off');

  remove(b, c);
  await quiet();
  assert.equal(member.profile().companyNote, 'The office PC is for the team.', "the company's own again, on the same link");
});

test('a change while the PC was away is there with the next link', async (t) => {
  const { a, b, company, member, quiet, relink } = await pair(t);
  const logo = await company.files.put(png(1), 'logo.png', 'image/png');
  company.settings.update({ profile: { logoFileId: logo.id } });
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.equal(member.profile().company, 'Northlight Studio');
  a.mesh.unlink(); b.mesh.unlink();
  await settle();
  company.settings.update({ profile: { company: 'Northlight & Co' } });
  await quiet();
  assert.equal(member.profile().company, 'Northlight Studio', 'not linked: as it was');
  assert.equal(cardSource.takesCompanyCard(b.db), true, 'waiting for the next link does not give the member a pencil');
  await rm(member.files.path(logo.id)); // and the picture was lost here meanwhile
  await relink();
  assert.equal(member.profile().company, 'Northlight & Co');
  assert.equal(Buffer.compare(await member.files.read(logo.id), Buffer.from(png(1))), 0, 'the picture is here again');
});

test('linked before the PC knows it joined: taken when the lists arrive', async (t) => {
  const { a, b, company, member, quiet } = await pair(t, { seat: false });
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.equal(member.profile().company, 'Old name');
  assert.equal(cardSource.takesCompanyCard(b.db), false, 'a second CEO PC until the join arrives');
  join(b, a);
  assert.equal(cardSource.takesCompanyCard(b.db), true);
  assert.equal(cardSource.takesCompanyCard(a.db), false, 'the company edits its own name');
  lists(b);
  await quiet();
  assert.equal(member.profile().company, 'Northlight Studio');
});

test('new meeting defaults travel to a seat independently of the note, not backwards from an offline PC', async (t) => {
  const { a, b, company, member, quiet } = await pair(t);
  const mark = (node: Node, l: number) => new Feed(node.db, () => 0).put('settings', 'calls.roomDefaults', { l, at: 100 * l, by: idOf(node) });
  const entry = () => roomDefaults(member.settings.get().calls?.roomDefaults);
  mark(a, 50);
  company.settings.update({ calls: { roomDefaults: { restricted: 'open', company: 'ask' } } });
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.deepEqual(entry(), { restricted: 'open', company: 'ask' });

  const { c, studio } = await otherPc(t, b);
  noted(c, 90, 9_000);
  mark(c, 40);
  studio.settings.update({ profile: { companyNote: 'New note' }, calls: { roomDefaults: { restricted: 'ask' } } });
  await quiet();
  assert.equal(member.profile().companyNote, 'New note');
  assert.deepEqual(entry(), { restricted: 'open', company: 'ask' }, 'the newer note does not carry older defaults with it');

  mark(a, 60);
  company.settings.update({ calls: { roomDefaults: { restricted: 'ask' } } });
  await quiet();
  assert.deepEqual(entry(), { restricted: 'ask', company: 'ask' }, 'only the entry choice changed on the first PC');
  assert.equal(member.profile().companyNote, 'New note');
});

test('1.1.113: "no portraits" reaches a seat, both ways, and a newer note from another PC does not turn it', async (t) => {
  const { a, b, company, member, quiet } = await pair(t);
  const mark = (node: Node, l: number) => new Feed(node.db, () => 0).put('settings', 'profile.agentPortraits', { l, at: 100 * l, by: idOf(node) });
  mark(a, 50);
  company.settings.update({ profile: { agentPortraits: false } });
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.equal(member.profile().agentPortraits, false);

  const { c, studio } = await otherPc(t, b);
  noted(c, 90, 9_000);
  studio.settings.update({ profile: { companyNote: 'New note' } });
  await quiet();
  assert.equal(member.profile().companyNote, 'New note');
  assert.equal(member.profile().agentPortraits, false, 'the other PC never set it');

  mark(a, 60);
  company.settings.update({ profile: { agentPortraits: true } });
  await quiet();
  assert.equal(member.profile().agentPortraits, true);
});

test('a company of their own keeps its own name, logo, note and entry defaults', async (t) => {
  const { b, company, member, quiet, relink } = await pair(t, { own: true });
  const logo = await company.files.put(png(1), 'logo.png', 'image/png');
  const mine = await member.files.put(png(9), 'mine.png', 'image/png');
  member.settings.update({ profile: { logoFileId: mine.id, companyNote: 'The workshop PC is mine.' } });
  company.card.start();
  member.card.start();
  lists(b);
  company.settings.update({ profile: { logoFileId: logo.id, companyNote: 'The office PC is for the team.' } });
  await quiet();
  await relink();
  assert.deepEqual([member.profile().company, member.profile().logoFileId, member.profile().companyNote], ["Ben's Bikes", mine.id, 'The workshop PC is mine.']);
  company.settings.update({ calls: { roomDefaults: { restricted: 'open' } } });
  await quiet();
  assert.equal(member.settings.get().calls?.roomDefaults, undefined);
  assert.equal(cardSource.takesCompanyCard(b.db), false, 'their own company keeps the pencil');
  assert.equal(member.files.get(logo.id), undefined);
});

test('a PC that was removed from the company takes nothing any more', async (t) => {
  const { b, company, member, quiet } = await pair(t);
  company.card.start();
  member.card.start();
  setRemovedHere(b.db, { key: new DevicesRepo(b.db).self()!.publicKey!, at: 1, by: 'x' }, 1);
  assert.equal(cardSource.takesCompanyCard(b.db), false);
  lists(b);
  company.settings.update({ profile: { company: 'Northlight & Co' } });
  await quiet();
  assert.equal(member.profile().company, 'Old name');
});

test('a company without a name and a logo of its own leaves what is there', async (t) => {
  const { b, company, member, quiet } = await pair(t);
  company.settings.update({ profile: { company: '' } });
  const mine = await member.files.put(png(9), 'mine.png', 'image/png');
  member.settings.update({ profile: { logoFileId: mine.id } });
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.deepEqual([member.profile().company, member.profile().logoFileId], ['Old name', mine.id]);
  assert.equal(member.waits.length, 0, 'nothing to ask for again');
});

test('a PC that leaves the company while the answer is on its way takes nothing of it', async (t) => {
  for (const when of ['card', 'logo']) {
    const { a, b, company, member, quiet } = await pair(t);
    const logo = await company.files.put(png(1), 'logo.png', 'image/png');
    const leave = () => setRemovedHere(b.db, { key: new DevicesRepo(b.db).self()!.publicKey!, at: 1, by: 'x' }, 1);
    let asked = 0;
    a.mesh.register('company.card', async (params) => {
      asked += 1;
      if ((params as { logo?: string }).logo) { leave(); return blobPiece({ files: company.files }, logo.id, 0); }
      if (when === 'card') leave();
      return { company: 'Northlight & Co', logo: logo.id };
    }, ['employee']);
    member.card.start();
    lists(b);
    await quiet();
    assert.equal(asked, when === 'card' ? 1 : 2);
    assert.equal(member.profile().company, when === 'card' ? 'Old name' : 'Northlight & Co', when);
    assert.equal(member.profile().logoFileId ?? null, null, when);
    assert.equal(member.waits.length, 0, 'and asks for nothing again');
  }
});

test("the company's PC says once more that something changed when that did not arrive, and never for the owner's other settings", async (t) => {
  const { b, company, quiet } = await pair(t);
  let heard = 0;
  b.mesh.register('company.card.changed', async () => { heard += 1; throw new Error('the link was just replaced'); }, ['employer']);
  company.card.start();
  company.settings.update({ profile: { company: 'Northlight & Co' } });
  await quiet();
  assert.equal(heard, 2);
  company.settings.update({ profile: { notes: 'short lines', deviceUse: "Olga's laptop is private." } });
  await quiet();
  assert.equal(heard, 2);
  company.settings.update({ profile: { name: 'Olga Owner' } }); // the CEO's name is on the card
  await quiet();
  assert.equal(heard, 4);
});

test("the company's PC gives a member's PC its logo and no other file, and a member's PC gives nothing", async (t) => {
  const { a, b, company, member } = await pair(t);
  const logo = await company.files.put(png(1), 'logo.png', 'image/png');
  const secret = await company.files.put(png(3), 'contract.png', 'image/png');
  company.settings.update({ profile: { logoFileId: logo.id, deviceUse: "Olga's laptop is private." } });
  company.card.start();
  member.card.start();
  const ask = (params: unknown) => b.mesh.call(idOf(a), 'company.card', params).then((answer) => answer ?? null);
  assert.deepEqual(await ask({}), { company: 'Northlight Studio', logo: logo.id, note: '', noteAt: { l: 0, at: 0 },
    roomDefaults: { restricted: 'ask', company: 'open' }, entryAt: { l: 0, at: 0 }, portraits: true, portraitsAt: { l: 0, at: 0 }, ceo: { name: "Laptop's person", avatar: null }, ceoAt: { l: 0, at: 0 }, people: [] }, "and not the owner's own note");
  assert.ok(await ask({ logo: logo.id, offset: 0 }));
  for (const params of [{ logo: secret.id, offset: 0 }, { logo: null, offset: 0 }, { logo: logo.id, offset: -1 }, { logo: logo.id }, { logo: `${logo.id}/../x`, offset: 0 }]) {
    assert.equal(await ask(params), null, JSON.stringify(params));
  }
  await assert.rejects(a.mesh.call(idOf(b), 'company.card', {}), /does not run/, "a member's PC does not serve one");
  await assert.rejects(b.mesh.call(idOf(a), 'company.card.changed', {}), /does not run/, "a member's PC does not send the company's one asking");
});

test('a logo that did not come is asked for again after a while; the name does not wait for it', async (t) => {
  const { b, company, member, quiet } = await pair(t);
  const logo = await company.files.put(png(1), 'logo.png', 'image/png');
  await rm(company.files.path(logo.id)); // its name is here, its bytes are still on another PC of the CEO
  company.settings.update({ profile: { logoFileId: logo.id } });
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.deepEqual([member.profile().company, member.profile().logoFileId ?? null], ['Northlight Studio', null]);
  assert.deepEqual(member.waits.map((wait) => wait.ms), [60_000]);
  lists(b);
  await quiet();
  assert.equal(member.waits.length, 1, 'news of the lists does not hurry it');
  member.waits.splice(0)[0]!.fn();
  await quiet();
  assert.deepEqual(member.waits.map((wait) => wait.ms), [120_000], 'longer each time');
  await company.files.put(png(1), 'logo.png', 'image/png');
  member.waits.splice(0)[0]!.fn();
  await quiet();
  assert.equal(member.profile().logoFileId, logo.id);
  assert.equal(member.waits.length, 0);
});

test('every kind of picture the settings page takes arrives as that kind: a GIF, an SVG drawing', async (t) => {
  const { b, company, member, quiet } = await pair(t);
  company.card.start();
  member.card.start();
  lists(b);
  for (const [name, content, mime] of [['logo.gif', 'GIF89a..........', 'image/gif'], ['logo.svg', '<!-- drawn by hand --><svg xmlns="http://www.w3.org/2000/svg"/>', 'image/svg+xml']] as const) {
    const logo = await company.files.put(new TextEncoder().encode(content), name);
    assert.equal(logo.mime, mime);
    company.settings.update({ profile: { logoFileId: logo.id } });
    await quiet();
    assert.equal(member.profile().logoFileId, logo.id, name);
    assert.equal(member.files.get(logo.id)?.mime, mime, name);
  }
});

test('what is no picture is not taken, and one that never comes is asked for six more times, not for ever', async (t) => {
  const { b, company, member, quiet } = await pair(t);
  const text = await company.files.put(new TextEncoder().encode('%PDF-1.7 a contract'), 'logo.png', 'image/png');
  company.settings.update({ profile: { logoFileId: text.id } });
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.equal(member.files.get(text.id), undefined);
  assert.equal(member.profile().logoFileId ?? null, null);
  const waited: number[] = [];
  for (let i = 0; i < 10 && member.waits.length; i++) { const wait = member.waits.splice(0)[0]!; waited.push(wait.ms / 60_000); wait.fn(); await quiet(); }
  assert.deepEqual(waited, [1, 2, 4, 8, 16, 30]);
});

test('stopped, it asks for nothing more', async (t) => {
  const { b, company, member, quiet } = await pair(t);
  member.card.start(); // the company's PC does not serve a card
  lists(b);
  await quiet();
  assert.equal(member.waits.length, 1);
  member.card.stop();
  assert.equal(member.waits.length, 0);
  company.card.start();
  lists(b);
  company.settings.update({ profile: { company: 'Northlight & Co' } });
  await quiet();
  assert.equal(member.profile().company, 'Old name');
});

// 5.1.58: the CEO's name and picture reach a member's PC the same way; its own person list holds nobody else.

const person = (id: string, name: string, role?: 'ceo'): Person => ({
  id, name, title: id === 'human' || role ? 'CEO' : '', avatar: { kind: 'initials', value: '' }, status: 'active', owner: id === 'human',
  ...(role ? { role } : {}), scopes: { spaces: 'all', startChats: true, assignAgents: true }, createdAt: 1, updatedAt: 1,
});
/** Both PCs hold the company's numbered lists, and the member's PC joined it as Ben. */
function listed(a: Node, b: Node, others: Person[] = [], self = 'per_ben'): void {
  for (const one of [person('human', 'Olga'), person(self, 'Ben'), ...others]) new PeopleRepo(a.db).save(one);
  const company = createNumbers({ db: a.db, clock: a.clock, stampIds: true });
  new PeopleRepo(b.db).save(person('human', 'Ben'));
  const member = createNumbers({ db: b.db, clock: b.clock, stampIds: true });
  const devices = company.devices();
  member.join({ users: company.users(), devices }, { user: company.userOf(self)!.n, device: devices.find((device) => device.ref === idOf(b))!.n });
  join(b, a);
}
/** The CEO as the member's PC lists them: the name, and the picture's file or what is drawn instead. */
const ceoOn = (member: Node) => {
  const ceo = companyPeople(member.db).find((one) => one.id === 'owner');
  return ceo ? [ceo.name, ceo.avatar.kind === 'image' ? ceo.avatar.value : ceo.avatar.kind] : undefined;
};

test("a member's PC names and draws the CEO as the company's PC does, follows each change, and never as its own person's", async (t) => {
  const { a, b, company, member, quiet } = await pair(t, { seat: false });
  listed(a, b);
  const face = await company.files.put(png(4, 300_000), 'me.png', 'image/png'); // two pieces
  company.settings.update({ profile: { name: 'Olga Owner', avatarFileId: face.id } });
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.deepEqual(ceoOn(b), ['Olga Owner', face.id]);
  assert.equal(Buffer.compare(await member.files.read(face.id), Buffer.from(png(4, 300_000))), 0, 'the picture itself is there');
  assert.deepEqual([member.profile().name, member.profile().avatarFileId ?? null], ["Tower's person", null]);
  const told = b.events.filter((heard) => heard.event === 'person.upserted').map((heard) => heard.data as Person).at(-1);
  assert.deepEqual([told?.id, told?.name, told?.avatar], ['owner', 'Olga Owner', { kind: 'image', value: face.id }], 'the open app hears it');

  const next = await company.files.put(png(5), 'new.png', 'image/png');
  company.settings.update({ profile: { name: 'Olga Berg', avatarFileId: next.id } });
  await quiet();
  assert.deepEqual(ceoOn(b), ['Olga Berg', next.id], 'at once');
  company.settings.update({ profile: { name: 'Olga Haas' } });
  await quiet();
  assert.deepEqual(ceoOn(b), ['Olga Haas', next.id], 'the name alone');
  company.settings.update({ profile: { avatarFileId: null as unknown as undefined } });
  await quiet();
  assert.deepEqual(ceoOn(b), ['Olga Haas', 'initials'], 'a picture taken away is gone there too');
  company.settings.update({ profile: { name: '', avatarFileId: face.id } });
  await quiet();
  assert.deepEqual(ceoOn(b), ['Olga Haas', face.id], 'a profile name taken away leaves the kept one');
});

test('a CEO without a profile name takes their picture away: the linked PC drops it', async (t) => {
  const { a, b, company, member, quiet } = await pair(t, { seat: false });
  listed(a, b);
  const face = await company.files.put(png(4), 'me.png', 'image/png');
  company.settings.update({ profile: { name: '', avatarFileId: face.id } });
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.deepEqual(ceoOn(b), ['Olga', face.id], "a photo without a profile name is shown, under the users list's name");
  company.settings.update({ profile: { avatarFileId: null as unknown as undefined } });
  await quiet();
  assert.deepEqual(ceoOn(b), ['Olga', 'initials']);
});

test("a logo that never comes does not hold the CEO's picture back", async (t) => {
  const { a, b, company, member, quiet } = await pair(t, { seat: false });
  listed(a, b);
  const logo = await company.files.put(png(1), 'logo.png', 'image/png');
  const face = await company.files.put(png(4), 'me.png', 'image/png');
  await rm(company.files.path(logo.id));
  company.settings.update({ profile: { name: 'Olga Owner', avatarFileId: face.id, logoFileId: logo.id } });
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.deepEqual(ceoOn(b), ['Olga Owner', face.id]);
  assert.equal(member.profile().logoFileId ?? null, null);
  assert.equal(member.waits.length, 1, 'the logo is asked for again');
});

test("besides the card and the logo, the company's PC hands out the CEO's picture and no other file", async (t) => {
  const { a, b, company, member } = await pair(t, { seat: false });
  listed(a, b);
  const face = await company.files.put(png(4), 'me.png', 'image/png');
  const logo = await company.files.put(png(1), 'logo.png', 'image/png');
  const secret = await company.files.put(png(3), 'contract.png', 'image/png');
  company.settings.update({ profile: { name: 'Olga Owner', avatarFileId: face.id, logoFileId: logo.id } });
  company.card.start();
  member.card.start();
  const ask = (params: unknown) => b.mesh.call(idOf(a), 'company.card', params).then((answer) => answer ?? null);
  assert.ok(await ask({ picture: face.id, offset: 0 }));
  for (const params of [{ picture: secret.id, offset: 0 }, { picture: logo.id, offset: 0 }, { logo: face.id, offset: 0 }, { picture: null, offset: 0 }, { picture: face.id, offset: -1 }, { picture: face.id }]) {
    assert.equal(await ask(params), null, JSON.stringify(params));
  }
});

test("another CEO's PC names only the company: it would say its own person", async (t) => {
  const { a, b, company, member, quiet } = await pair(t, { seat: false });
  listed(a, b, [person('per_max', 'Max', 'ceo')]);
  a.db.run("UPDATE devices SET user_n = (SELECT n FROM users WHERE ref = 'per_max') WHERE self = 1");
  company.settings.update({ profile: { name: 'Max Second' } });
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.equal(member.profile().company, 'Northlight Studio');
  assert.ok(!('ceo' in ((await b.mesh.call(idOf(a), 'company.card', {})) as object)));
  assert.equal(keptCeo(b.db), undefined);
  assert.equal(ceoOn(b)?.[0], 'Olga', "the users list's name stays");
});

/** The CEO's lines in a company PC's change list. */
const saidAt = (node: Node, l: number, at: number): void => {
  const feed = new Feed(node.db, () => 0);
  for (const [kind, id] of [['settings', 'profile'], ['people', 'human']] as const) feed.put(kind, id, { l, at, by: idOf(node) });
};

test("a PC of the company that was off does not bring the CEO's older name back", async (t) => {
  const { a, b, company, member, quiet } = await pair(t, { seat: false });
  listed(a, b);
  saidAt(a, 50, 5_000);
  company.settings.update({ profile: { name: 'Olga Owner' } });
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.equal(keptCeo(b.db)?.name, 'Olga Owner');

  const { c, studio } = await otherPc(t, b); // the CEO's own PC too: its person is the first CEO
  saidAt(c, 40, 4_000);
  studio.settings.update({ profile: { name: 'Olga Before' } });
  await quiet();
  assert.equal(keptCeo(b.db)?.name, 'Olga Owner');
  saidAt(c, 60, 8_000);
  studio.settings.update({ profile: { name: 'Olga Later' } });
  await quiet();
  assert.equal(keptCeo(b.db)?.name, 'Olga Later');
});

// 5.1.59: everyone else's picture goes the same way, from every PC of the company. Ids as the app makes them.
const URSULA = 'per_ursula00';
const VIKTOR = 'per_viktor00';
const image = (value: string): Person['avatar'] => ({ kind: 'image', value });
const colleague = (id: string, name: string, avatar: Person['avatar'] = { kind: 'initials', value: '' }): Person => ({ ...person(id, name), avatar });
/** A colleague as the member's PC lists them: the picture's file, or what is drawn instead. */
const faceOn = (member: Node, id: string) => {
  const one = companyPeople(member.db).find((other) => other.id === id);
  return one ? (one.avatar.kind === 'image' ? one.avatar.value : one.avatar.kind) : undefined;
};
/** A PC of the company draws a colleague anew. */
function redraw(company: Node, id: string, avatar: Person['avatar']): void {
  const repo = new PeopleRepo(company.db);
  repo.save({ ...repo.get(id)!, avatar });
  company.bus.emit('person.upserted', repo.get(id)!);
}

test("a member's PC draws each colleague as the company's PC does, follows each change, and keeps them while that PC is off", async (t) => {
  const { a, b, company, member, quiet } = await pair(t, { seat: false });
  const face = await company.files.put(png(6, 700_000), 'ursula.png', 'image/png'); // several pieces
  listed(a, b, [colleague(URSULA, 'Ursula', image(face.id)), colleague(VIKTOR, 'Viktor', { kind: 'emoji', value: '🦊' })]);
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.deepEqual([faceOn(b, URSULA), faceOn(b, VIKTOR)], [face.id, 'emoji']);
  assert.equal(Buffer.compare(await member.files.read(face.id), Buffer.from(png(6, 700_000))), 0, 'the picture itself is there');
  const told = b.events.filter((heard) => heard.event === 'person.upserted').map((heard) => heard.data as Person).filter((one) => one.id === URSULA).at(-1);
  assert.deepEqual(told?.avatar, image(face.id), 'the open app hears it');

  const next = await company.files.put(png(7), 'viktor.png', 'image/png');
  redraw(a, VIKTOR, image(next.id));
  await quiet();
  assert.equal(faceOn(b, VIKTOR), next.id, 'at once');
  redraw(a, URSULA, { kind: 'initials', value: 'U' });
  await quiet();
  assert.equal(faceOn(b, URSULA), 'initials', 'a picture taken away is gone there too');

  const repo = new PeopleRepo(a.db);
  redraw(a, URSULA, image(face.id));
  await quiet();
  assert.equal(faceOn(b, URSULA), face.id);
  repo.save({ ...repo.get(URSULA)!, status: 'revoked' });
  a.bus.emit('person.upserted', repo.get(URSULA)!);
  await quiet();
  assert.equal(keptPeople(b.db).get(URSULA)?.avatar, null, 'access withdrawn, row still present');

  repo.remove(URSULA); // not in the company's table any more
  a.bus.emit('person.removed', { id: URSULA });
  await quiet();
  assert.deepEqual([keptPeople(b.db).has(URSULA), keptPeople(b.db).has(VIKTOR)], [false, true]);

  a.mesh.unlink(); b.mesh.unlink();
  await settle();
  lists(b);
  await quiet();
  assert.equal(faceOn(b, VIKTOR), next.id, "also while the company's PC is off");
});

test('a picture already there is not sent again, one that two colleagues share comes once, and the member’s own is not taken', async (t) => {
  const { a, b, company, member, quiet, relink } = await pair(t, { seat: false });
  const shared = await company.files.put(png(6), 'team.png', 'image/png');
  const own = await company.files.put(png(7), 'ben.png', 'image/png');
  const ben = 'per_benjamin0';
  listed(a, b, [colleague(URSULA, 'Ursula', image(shared.id)), colleague(VIKTOR, 'Viktor', image(shared.id))], ben);
  new PeopleRepo(a.db).save(colleague(ben, 'Ben', image(own.id)));
  const sent: string[] = [];
  const local = company.files.local.bind(company.files);
  company.files.local = (id) => { sent.push(id); return local(id); };
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.deepEqual([faceOn(b, URSULA), faceOn(b, VIKTOR)], [shared.id, shared.id]);
  assert.deepEqual(sent, [shared.id]);
  assert.deepEqual([member.files.get(own.id), keptPeople(b.db).has(ben)], [undefined, false], 'their own profile draws them');
  company.settings.update({ profile: { company: 'Northlight & Co' } }); // the card changes, the pictures do not
  await quiet();
  await relink();
  assert.equal(member.profile().company, 'Northlight & Co');
  assert.deepEqual(sent, [shared.id]);
});

test('a picture that does not come leaves the one before, keeps none of the others back and is asked for again', async (t) => {
  const { a, b, company, member, quiet } = await pair(t, { seat: false });
  const first = await company.files.put(png(6), 'first.png', 'image/png');
  listed(a, b, [colleague(URSULA, 'Ursula', image(first.id)), colleague(VIKTOR, 'Viktor')]);
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.equal(faceOn(b, URSULA), first.id);

  const late = await company.files.put(png(7), 'second.png', 'image/png');
  const other = await company.files.put(png(8), 'viktor.png', 'image/png');
  await rm(company.files.path(late.id)); // its bytes are still on another PC of the CEO
  const repo = new PeopleRepo(a.db);
  repo.save({ ...repo.get(URSULA)!, avatar: image(late.id) });
  redraw(a, VIKTOR, image(other.id)); // one card names both
  await quiet();
  assert.deepEqual([faceOn(b, URSULA), faceOn(b, VIKTOR)], [first.id, other.id]);
  assert.equal(member.waits.length, 1, 'asked for again');
  await company.files.put(png(7), 'second.png', 'image/png');
  member.waits.splice(0)[0]!.fn();
  await quiet();
  assert.equal(faceOn(b, URSULA), late.id);
  assert.equal(member.waits.length, 0);
});

test('a company PC from before the colleagues’ pictures leaves the kept ones; what names no person or no picture file is not taken', async (t) => {
  const { a, b, member, quiet } = await pair(t, { seat: false });
  listed(a, b, [colleague(URSULA, 'Ursula')]);
  let answer: Record<string, unknown> = { company: 'Northlight Studio', logo: null, people: [{ id: URSULA, avatar: { kind: 'emoji', value: '🦊' }, l: 1, at: 1 }] };
  a.mesh.register('company.card', async () => answer, ['employee']);
  member.card.start();
  lists(b);
  await quiet();
  assert.equal(faceOn(b, URSULA), 'emoji');
  answer = { company: 'Northlight & Co', logo: null };
  await a.mesh.call(idOf(b), 'company.card.changed', {});
  await quiet();
  assert.deepEqual([member.profile().company, faceOn(b, URSULA)], ['Northlight & Co', 'emoji']);
  answer = { company: 'Northlight & Co', logo: null, people: [null, 5, 'x', { id: '../ceo', avatar: { kind: 'emoji', value: '🐙' } }, { id: URSULA, avatar: image('../../secret') }] };
  await a.mesh.call(idOf(b), 'company.card.changed', {});
  await quiet();
  assert.deepEqual([...keptPeople(b.db).keys()], [URSULA]);
  assert.equal(faceOn(b, URSULA), 'initials');
  assert.equal(member.waits.length, 0, 'nothing to ask for again');
});

test("an older picture from a PC of the company that was off does not come back; once the PC that gave one is out, it does not hold", async (t) => {
  const { a, b, company, member, quiet } = await pair(t, { seat: false });
  const current = await company.files.put(png(6), 'ursula.png', 'image/png');
  const only = await company.files.put(png(7), 'viktor.png', 'image/png');
  listed(a, b, [colleague(URSULA, 'Ursula', image(current.id)), colleague(VIKTOR, 'Viktor', image(only.id))]);
  const said = (node: Node, l: number, at: number): void => new Feed(node.db, () => 0).put('people', URSULA, { l, at, by: idOf(node) });
  said(a, 50, 5_000);
  company.card.start();
  member.card.start();
  lists(b);
  await quiet();
  assert.deepEqual([faceOn(b, URSULA), faceOn(b, VIKTOR)], [current.id, only.id]);

  const { c, studio } = await otherPc(t, b);
  const old = await studio.files.put(png(8), 'old.png', 'image/png');
  new PeopleRepo(c.db).save(colleague(URSULA, 'Ursula', image(old.id)));
  said(c, 40, 4_000);
  c.bus.emit('person.upserted', new PeopleRepo(c.db).get(URSULA)!);
  await quiet();
  assert.deepEqual([faceOn(b, URSULA), faceOn(b, VIKTOR)], [current.id, only.id], 'an older one, and one it never had stays');
  said(c, 60, 8_000);
  const next = await studio.files.put(png(9), 'next.png', 'image/png');
  redraw(c, URSULA, image(next.id));
  await quiet();
  assert.deepEqual([faceOn(b, URSULA), faceOn(b, VIKTOR)], [next.id, only.id]);

  b.db.run('UPDATE devices SET revoked_at = ? WHERE id = ?', [b.clock.now(), idOf(a)]); // the PC that gave Viktor's
  lists(b);
  await quiet();
  assert.deepEqual([faceOn(b, URSULA), faceOn(b, VIKTOR)], [next.id, 'initials']);
});

test("the company's PC hands out the pictures of the people it lists and nothing else: no other file, no path, nothing that is no picture or too large", async (t) => {
  const { a, b, company, member } = await pair(t, { seat: false });
  const face = await company.files.put(png(6), 'ursula.png', 'image/png');
  const secret = await company.files.put(png(3), 'contract.png', 'image/png');
  const paper = await company.files.put(new TextEncoder().encode('%PDF-1.7 a contract'), 'contract.pdf');
  const huge = await company.files.put(png(2, 25 * 1024 * 1024 + 1), 'huge.png', 'image/png');
  listed(a, b, [colleague(URSULA, 'Ursula', image(face.id)), colleague(VIKTOR, 'Viktor', image(paper.id)), colleague('per_walter00', 'Walter', image(huge.id)), colleague('per_xaver000', 'Xaver', image('../contract.png'))]);
  company.card.start();
  member.card.start();
  const ask = (params: unknown) => b.mesh.call(idOf(a), 'company.card', params).then((answer) => answer ?? null);
  const card = (await ask({})) as { people: Array<{ id: string; avatar: unknown }> };
  assert.deepEqual(card.people.find((one) => one.id === URSULA), { id: URSULA, avatar: image(face.id), l: 0, at: 0 }, 'an id and a picture, nothing else of the person');
  assert.equal(card.people.find((one) => one.id === 'per_xaver000')?.avatar, null, 'a picture that names no stored file is not passed on');
  assert.ok(await ask({ picture: face.id, offset: 0 }));
  for (const params of [{ picture: secret.id, offset: 0 }, { picture: paper.id, offset: 0 }, { picture: huge.id, offset: 0 }, { picture: `${face.id}/../x`, offset: 0 }, { picture: URSULA, offset: 0 }, { logo: face.id, offset: 0 }]) {
    assert.equal(await ask(params), null, JSON.stringify(params));
  }
});

test('a company with very many people names at most 2000 of them, far below what one message may weigh', async (t) => {
  const { a, b, company } = await pair(t);
  const repo = new PeopleRepo(a.db);
  a.db.tx(() => { for (let n = 0; n < 2100; n++) repo.save(colleague(`per_${String(n).padStart(8, '0')}`, `Colleague ${n}`, image('a'.repeat(64)))); });
  company.card.start();
  const card = (await b.mesh.call(idOf(a), 'company.card', {})) as { people: unknown[] };
  assert.equal(card.people.length, 2000);
  assert.ok(JSON.stringify(card).length < 1_000_000);
});

test('the devices module starts it on every PC and stops it with the rest', () => {
  const source = readFileSync(new URL('../../../src/runtime/devices/connect.ts', import.meta.url), 'utf8');
  assert.match(source, /const card = new CompanyCard\(\{ s, mesh \}\);.*\n {2}card\.start\(\);/);
  assert.match(readFileSync(new URL('../../../src/runtime/compose/network.ts', import.meta.url), 'utf8'), /takesCompanyCard\(s\.db\) \? \{ seat: true/);
  assert.match(source, /stop: \(\) => \{.*\bcard\.stop\(\);/);
});
