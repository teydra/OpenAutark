// 2.1.83 (21.12.2026, Manager: "On a member's PC the mode and its switches belong to the CEO, the member only sees them
// read-only, and every device shows the same mode for each PC"). Real company island and numbers (company/rig.ts): a CEO's
// PC and a PC that joined it by Company ID as a member. A row of the devices list goes between them as the sync carries it
// (kinds/numbers.ts read → access.ts taken → write); security/pc-security.ts keeps each PC's section and its row in step.
// Owns: these assertions only. Never: a real network or settings file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { World, acceptOn, settle, type Dev } from '../company/rig.ts';
import { setHolds } from '../../../src/runtime/company/rules.ts';
import { numberKinds } from '../../../src/runtime/devices/sync/kinds/numbers.ts';
import { taken, type Self } from '../../../src/runtime/devices/sync/access.ts';
import {
  CEO_SETS_TEXT, companyNoteChanged, memberNoteText, memberPcName, notSaidText, refuseOnMemberPc, securityChanged, setMemberPcSecurity, sharePcSecurity,
} from '../../../src/runtime/security/pc-security.ts';
import { underCompany } from '../../../src/runtime/devices/sync/seat.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { securityDefaults, type SecuritySettings } from '../../../src/shared/model/security-settings.ts';
import type { RuntimeServices, SettingsService } from '../../../src/runtime/contracts.ts';
import { securityOf, type Settings, type SettingsPatch } from '../../../src/shared/model/system.ts';
import type { Kind, Peer, State, Wire } from '../../../src/runtime/devices/sync/kinds/kind.ts';
import '../../../src/runtime/contracts/numbers.ts';

/** A settings file in memory: the section as the store keeps it, 'settings.updated' on the PC's bus after each change. */
function settingsOn(dev: Dev, security: SecuritySettings) {
  let current = { profile: { name: dev.name }, security } as unknown as Settings;
  const service = {
    get: () => current,
    update: (patch: SettingsPatch) => { current = { ...current, ...patch } as Settings; dev.bus.emit('settings.updated', current); return current; },
  } as unknown as SettingsService;
  return { service, section: () => securityOf(current) };
}

const devicesKind = (dev: Dev): Kind =>
  numberKinds({ bus: dev.bus, db: dev.db, clock: dev.clock } as unknown as RuntimeServices, dev.numbers).find((kind) => kind.name === 'devices')!;

/** This PC as the sync sees it (access.ts Self / Peer). */
function side(dev: Dev): Self & Peer {
  const self = dev.numbers.self()!;
  const device = dev.numbers.device(self.device)!;
  return { id: device.ref ?? dev.name, device, user: dev.numbers.user(self.user)! };
}

/** Device row `n` from `from` to `to` as the sync carries it; whether `to` took it. */
function carry(from: Dev, to: Dev, n: number): boolean {
  const state = devicesKind(from).read(String(n)) as State; // the numbers kind reads synchronously
  const wire: Wire = { k: 'devices', id: String(n), l: 1, at: from.clock.now(), by: side(from).id, s: state };
  const services = { numbers: to.numbers, db: to.db, bus: to.bus, clock: to.clock } as unknown as RuntimeServices;
  const took = taken(services, wire, side(to), side(from));
  if (!took) return false;
  const kind = devicesKind(to);
  kind.write(String(n), took.wire.s!, { s: services, first: false, from: side(from), at: wire.at }, kind.has(String(n)));
  to.bus.emit('numbers.changed', { list: 'devices', n }); // the app's island announces it on its bus; the rig's has none
  return true;
}

/** A CEO's PC and a PC that joined its company by Company ID as the member Lukas. */
async function company() {
  const world = new World({ realNumbers: true });
  const ceo = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const member = await world.add('DESKTOP-LUKAS', 'http://10.0.0.2:47812', { setUp: false });
  await world.ask(member, ceo.company.ids().companyId!);
  await member.remote.joinAs('Lukas');
  await settle();
  await acceptOn(ceo, ceo.remote.state().incoming[0]!.id);
  await settle(20);
  assert.equal(member.remote.state().outgoing?.status, 'accepted', 'Lukas\'s PC is in');
  const pc = member.numbers.self()!.device;
  const ref = ceo.numbers.device(pc)!.ref!;
  return { ceo, member, pc, ref, ceoPc: ceo.numbers.self()!.device };
}

const secure = (): SecuritySettings => ({ ...securityDefaults('secure'), pcUse: 'team' });

test('a CEO sets the mode of a member\'s PC also while it is held here', async () => {
  const { ceo, member, pc, ref } = await company();
  member.numbers.setSecurity(pc, { mode: 'trust' }); // its first word
  assert.ok(carry(member, ceo, pc));
  const row = ceo.numbers.device(pc)!;
  setHolds(ceo.numbers, new Map([[row.key, { ref }]]));
  assert.equal(ceo.numbers.held!(row), true);
  setMemberPcSecurity({ db: ceo.db, clock: ceo.clock, numbers: ceo.numbers }, ref, secure());
  assert.equal(ceo.numbers.device(pc)!.security?.mode, 'secure');
});

test('2.1.83: a member\'s PC says its section once; a CEO sets it from their device; that PC takes it and keeps who uses it', async () => {
  const { ceo, member, pc, ref, ceoPc } = await company();
  assert.equal(memberPcName(member.db, member.numbers), 'DESKTOP-LUKAS', 'the PC that joined is a member\'s PC');
  assert.equal(memberPcName(ceo.db, ceo.numbers), undefined, 'the CEO\'s PC is not');

  const ceoSettings = settingsOn(ceo, securityDefaults('trust'));
  const memberSettings = settingsOn(member, secure());
  let ended = 0;
  const stopCeo = sharePcSecurity({ db: ceo.db, numbers: ceo.numbers, bus: ceo.bus, settings: ceoSettings.service });
  const stopMember = sharePcSecurity({ db: member.db, numbers: member.numbers, bus: member.bus, settings: memberSettings.service, modeChanged: () => { ended++; } });

  assert.deepEqual(ceo.numbers.device(ceoPc)!.security, { mode: 'trust' }, 'a CEO\'s PC says its mode on its row');
  const said = member.numbers.device(pc)!.security!;
  assert.equal(said.mode, 'secure', 'the member\'s PC says its own section while its row holds none');
  assert.equal('pcUse' in said, false, 'who uses the PC never travels');
  assert.ok(carry(member, ceo, pc), 'the first word of a member\'s PC on its row is taken');
  assert.deepEqual(ceo.numbers.device(pc)!.security, said, 'and the CEO\'s devices list shows it');

  const change = { ...securityOf({ security: said } as unknown as Settings), mode: 'trust' as const };
  setMemberPcSecurity({ db: ceo.db, clock: ceo.clock, numbers: ceo.numbers }, ref, change);
  assert.equal(ceo.numbers.device(pc)!.security!.mode, 'trust', 'the CEO\'s device sets it on that PC\'s row');
  const set = ceo.numbers.device(pc)!.securityAt!;
  assert.ok(set >= ceo.clock.now(), 'with the time it was set (3.1.25 follow-up)');
  assert.ok(carry(ceo, member, pc), 'a CEO\'s row is taken on the member\'s PC');
  assert.equal(memberSettings.section().mode, 'trust', 'the member\'s PC works under the CEO\'s mode now');
  assert.equal(memberSettings.section().pcUse, 'team', 'who uses it stays its own');
  assert.equal(member.numbers.device(pc)!.securityAt, undefined, 'the time stays with the CEO\'s PCs');
  member.numbers.put({ list: 'devices', entry: { ...member.numbers.device(pc)!, name: 'LUKAS-LAPTOP' } });
  assert.equal('securityAt' in (devicesKind(member).read(String(pc)) as State), false, 'and is not sent back');
  assert.ok(carry(member, ceo, pc), 'so its new name is taken');
  assert.equal(ceo.numbers.device(pc)!.name, 'LUKAS-LAPTOP');
  assert.equal(ceo.numbers.device(pc)!.securityAt, set, 'and the time stays as it is');
  setMemberPcSecurity({ db: ceo.db, clock: { now: () => 0 }, numbers: ceo.numbers }, ref, { ...change, mode: 'secure' });
  assert.equal(ceo.numbers.device(pc)!.securityAt, set + 1, 'always later than what it replaces, also when this PC\'s clock is behind');
  setMemberPcSecurity({ db: ceo.db, clock: ceo.clock, numbers: ceo.numbers }, ref, change);
  assert.equal(ended, 1, 'Full Autark ends with the mode it was signed for');
  assert.ok(carry(ceo, member, ceoPc));
  for (const n of [pc, ceoPc]) assert.deepEqual(member.numbers.device(n)!.security, ceo.numbers.device(n)!.security, `device ${n}: the same on every device`);

  member.numbers.setSecurity(pc, { ...change, mode: 'secure' }); // the member's PC writes its row itself (an older app, a hand edit)
  assert.equal(carry(member, ceo, pc), false, 'after its first word the row is a CEO\'s: the member\'s own change is not taken');
  assert.equal(ceo.numbers.device(pc)!.security!.mode, 'trust');
  stopCeo(); stopMember();
});

test('2.1.83: on a member\'s PC its own change of the mode or a switch is refused, who uses it is not; on a CEO\'s PC nothing is', async () => {
  const { ceo, member } = await company();
  const memberSettings = settingsOn(member, secure());
  const on = { db: member.db, numbers: member.numbers, settings: memberSettings.service };
  assert.throws(() => refuseOnMemberPc(on, { security: { mode: 'trust' } }), (error: Error & { code?: string }) =>
    error.code === 'forbidden' && /on DESKTOP-LUKAS are set by a CEO of the company/.test(error.message), 'the mode');
  assert.throws(() => refuseOnMemberPc(on, { security: { ...secure(), shell: 'yes' } as never }), /set by a CEO/, 'a switch');
  assert.throws(() => refuseOnMemberPc(on, 'full-autark'), /set by a CEO/, 'a Full Autark signature');
  assert.doesNotThrow(() => refuseOnMemberPc(on, { security: { ...secure(), pcUse: 'shared' } }), 'who uses this PC stays its own');
  assert.doesNotThrow(() => refuseOnMemberPc(on, { profile: { name: 'Lukas' } } as SettingsPatch), 'the rest of the settings');
  assert.equal(securityChanged(secure(), { pcUse: 'shared' }), false);
  assert.equal(securityChanged(secure(), null), true, 'back to the defaults is a change');
  const ceoOn = { db: ceo.db, numbers: ceo.numbers, settings: settingsOn(ceo, securityDefaults('trust')).service };
  assert.doesNotThrow(() => refuseOnMemberPc(ceoOn, { security: { mode: 'secure' } }));
  assert.doesNotThrow(() => refuseOnMemberPc(ceoOn, 'full-autark'));
});

test('19.1.9: the note for the whole company is a CEO\'s word on a member\'s seat; a member with a company of their own writes theirs', async () => {
  const { ceo, member } = await company();
  assert.equal(underCompany(member.db), true, 'only a seat: nothing of their own was made here before');
  const memberSettings = settingsOn(member, secure());
  const on = { db: member.db, numbers: member.numbers, settings: memberSettings.service };
  const change = (profile: unknown) => () => refuseOnMemberPc(on, { profile } as SettingsPatch);
  const refused = (error: Error & { code?: string }) => error.code === 'forbidden' && error.message === memberNoteText('DESKTOP-LUKAS');

  assert.throws(change({ companyNote: 'The office PC is mine.' }), refused, 'a first text');
  assert.doesNotThrow(change({ name: 'Lukas', deviceUse: 'My phone is private.' }), 'their own note stays theirs');
  memberSettings.service.update({ profile: { name: 'Lukas', companyNote: 'Customer files stay on the office PC.' } } as SettingsPatch); // the company's card
  assert.doesNotThrow(change({ companyNote: 'Customer files stay on the office PC.' }), 'the same text is no change');
  assert.throws(change({ companyNote: null }), refused, 'taking it out');
  assert.throws(change(null), refused, 'the whole profile back to its defaults takes it out too');
  assert.equal(companyNoteChanged(memberSettings.service.get(), {}), false);

  const ceoOn = { db: ceo.db, numbers: ceo.numbers, settings: settingsOn(ceo, securityDefaults('trust')).service };
  assert.doesNotThrow(() => refuseOnMemberPc(ceoOn, { profile: { companyNote: 'The office PC is for the team.' } } as SettingsPatch), 'a CEO writes it');

  new KvRepo(member.db).set('sync.own_company', 'held', true, 0);
  assert.equal(underCompany(member.db), false);
  assert.doesNotThrow(change({ companyNote: 'My own company.' }), 'theirs');
  assert.throws(() => refuseOnMemberPc(on, { security: { mode: 'trust' } }), /set by a CEO/, 'the mode stays a CEO\'s word there');
});

test('2.1.83: devices.setSecurity – only a CEO\'s device, only for a member\'s PC that said its section, every key checked', async () => {
  const { ceo, member, pc, ref } = await company();
  const ceoRef = ceo.numbers.device(ceo.numbers.self()!.device)!.ref!;
  assert.throws(() => setMemberPcSecurity({ db: member.db, clock: member.clock, numbers: member.numbers }, ref, { mode: 'trust' }), new RegExp(CEO_SETS_TEXT.replace(/[.']/g, '.')), 'a member\'s device sets no PC\'s security');
  // Review of PR 903: while that PC's row holds no security (an app before 151, or not online since it joined) – refused.
  assert.equal(ceo.numbers.device(pc)!.security, undefined, 'the row holds none yet');
  assert.throws(() => setMemberPcSecurity({ db: ceo.db, clock: ceo.clock, numbers: ceo.numbers }, ref, { mode: 'trust' }), (error: Error & { code?: string }) =>
    error.code === 'conflict' && error.message === notSaidText(ceo.numbers.device(pc)!.name), 'not before that PC said its section');
  assert.equal(ceo.numbers.device(pc)!.security, undefined, 'and nothing is written');
  member.numbers.setSecurity(pc, { mode: 'secure' }); // its first word
  assert.ok(carry(member, ceo, pc));
  assert.throws(() => setMemberPcSecurity({ db: ceo.db, clock: ceo.clock, numbers: ceo.numbers }, ceoRef, { mode: 'secure' }), /is a CEO's PC: its mode and switches are changed on it/);
  assert.throws(() => setMemberPcSecurity({ db: ceo.db, clock: ceo.clock, numbers: ceo.numbers }, 'nope', { mode: 'secure' }), /not in the devices list/);
  assert.throws(() => setMemberPcSecurity({ db: ceo.db, clock: ceo.clock, numbers: ceo.numbers }, ref, { mode: 'open' }), /mode/, 'an unknown mode');
  const set = setMemberPcSecurity({ db: ceo.db, clock: ceo.clock, numbers: ceo.numbers }, ref, { ...secure(), stray: 1 });
  assert.equal('pcUse' in set, false, 'who uses that PC is not the CEO\'s to set');
  assert.equal('stray' in set, false, 'unknown keys are dropped');
});
