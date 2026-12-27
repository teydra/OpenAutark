// The texts of Settings › Devices (ui/settings/connect-text.ts), identity-sync P5 (one pairing flow, two codes): codes in
// groups of three; what "Enter a code" holds – typed groups or the QR's link, the ninth digit checked before anything is
// sent; the ID rows' hint with the meeting server's state; what this device's own request shows in each state (the
// 4-digit code only while it waits and once there is one; no name field anywhere); the words of a device
// asking here ("as Anna's device" / "as a device of the company", "waits on Tower"); and a device row's two lines (connected now
// or when it was last seen, a PC that said goodbye says what it does; what the device is). A synced folder's words: each copy, the whole, a conflict's choices.
// No text names one device "the PC".
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  acceptDeviceLine, awayText, codeDigits, deviceFacts, deviceState, folderHint, groupDigits, heldHint, hereMark, idHint, incomingWords, inviteHint, joinCodeHint, joinLine, keepBody, keepWords, memberNote, memberState, moreConflicts, readCode, typedCode, versionsHint,
  COMPANY_ID_HINT, ENTER_CODE_HINT, INSIDE_THIS, JOIN_MADE_HINT, MY_ID_HINT, PHONE_IN_USE_MS, UPDATE_BACK_MS,
} from '../../../src/ui/settings/connect-text.ts';
import { dayMonth, listTime, seenTime } from '../../../src/ui/lib/format.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { FolderMember, FolderVersion } from '../../../src/shared/model/folders.ts';
import { luhnDigit, type InviteView, type RemoteIncoming, type RemoteOutgoing } from '../../../src/shared/model/remote.ts';

const CODE = `48291307${luhnDigit('48291307')}`; // a valid code: eight digits and their check digit
const typo = CODE.slice(0, 8) + String((Number(CODE[8]) + 1) % 10);

const out = (status: RemoteOutgoing['status'], extra: Partial<RemoteOutgoing> = {}): RemoteOutgoing => ({
  id: 'ro_1', typed: CODE, deviceId: 'dev_x', name: 'Tower', fingerprint: 'f'.repeat(64), code: '4821', status, expiresAt: 1, ...extra,
});

test('codes in groups of three; the field groups typed digits (at most nine) and keeps a pasted link', () => {
  assert.equal(groupDigits('482913076'), '482 913 076');
  assert.equal(typedCode('4829130'), '482 913 0');
  assert.equal(typedCode('482-913-0761234'), '482 913 076', 'dashes and extra digits');
  assert.equal(typedCode('https://openautark.com/pair/#482913076'), 'https://openautark.com/pair/#482913076');
  assert.equal(codeDigits(' 482 913 076 '), '482913076');
  assert.equal(codeDigits(`https://openautark.com/pair/#${CODE}`), CODE, 'the QR\'s link');
});

test('"Enter a code": a whole code only with its check digit – a typo is said before anything is sent', () => {
  assert.deepEqual(readCode(''), {}, 'empty: nothing to say');
  assert.deepEqual(readCode('482 913'), {}, 'incomplete: nothing to say yet');
  assert.deepEqual(readCode(groupDigits(CODE)), { digits: CODE });
  assert.deepEqual(readCode(`https://openautark.com/pair/#${CODE}`), { digits: CODE });
  assert.equal(readCode(typo).problem, 'A digit is off – check the code');
  assert.match(readCode('Tower').problem ?? '', /9 digits/, 'no address any more');
  assert.match(ENTER_CODE_HINT, /Company ID.*My ID/);
});

test('the ID rows: what the code is for, and how other devices find this one', () => {
  const relay = (status: 'off' | 'connecting' | 'connected' | 'error') => ({ status, peersOnline: 0, relayed: [] });
  assert.equal(idHint(undefined, true, COMPANY_ID_HINT), COMPANY_ID_HINT, 'not read yet: nothing claimed');
  assert.equal(idHint(relay('connected'), true, COMPANY_ID_HINT), `${COMPANY_ID_HINT} · meeting server connected`);
  assert.equal(idHint(relay('off'), true, MY_ID_HINT), `${MY_ID_HINT} · only this network (meeting server off)`);
  assert.match(idHint(relay('connecting'), true, 'x'), /only this network for now \(meeting server connecting…\)$/);
  assert.match(idHint({ ...relay('error'), error: 'The meeting server refused this PC' }, true, 'x'), /only this network for now \(the meeting server refused this PC\)$/, 'its own reason');
  assert.match(idHint(relay('error'), true, 'x'), /\(meeting server not reachable\)$/);
  assert.match(idHint(undefined, false, 'x'), /^This device takes no join requests \(settings\.json devices\.findable\)$/);
});

test('my own request: what it joins and the 4-digit code while it waits – no name field here (CEO 16.12.2026)', () => {
  assert.deepEqual(joinLine(out('waiting', { kind: 'company', company: 'Dojo' })), {
    title: 'Joining Dojo', hint: 'Accept on a device of the company when it shows the same code', code: '4821', act: 'cancel',
  });
  assert.deepEqual(joinLine(out('waiting', { kind: 'personal', company: 'Dojo', person: 'Anna' })), {
    title: 'Joining Dojo as a device of Anna', hint: 'Accept on a device of the company when it shows the same code', code: '4821', act: 'cancel',
  });
  assert.equal(joinLine(out('waiting', { kind: 'company' })).title, 'Joining the company', 'no company name given');
  const early = joinLine(out('waiting', { code: '' }));
  assert.equal(early.title, `Looking for ${groupDigits(CODE)}…`, 'before a device of the company answered');
  assert.equal(early.code, undefined, 'no code before the exchange made one');
  assert.deepEqual(joinLine(out('accepted', { kind: 'personal', company: 'Dojo', person: 'Anna' })), {
    title: 'Joined Dojo as a device of Anna', hint: 'This device is part of the company now', tone: 'ok', act: 'close',
  });
  assert.equal(joinLine(out('declined', { reason: 'Not now' })).title, 'Not accepted: Not now');
  assert.equal(joinLine(out('expired')).title, 'Nobody accepted in time');
  assert.equal(joinLine(out('expired', { reason: 'Nobody said yes in time.' })).title, 'Nobody said yes in time.');
  assert.equal(joinLine(out('failed', { reason: 'No device of the company answered.' })).title, 'Could not join: No device of the company answered.');
  for (const status of ['accepted', 'declined', 'expired', 'cancelled', 'failed'] as const) {
    const line = joinLine(out(status));
    assert.equal(line.act, 'close', status);
    assert.equal(line.code, undefined, `${status}: no code once it ended`);
  }
});

test('an agent\'s request waits for a person\'s yes – Yes / Cancel, no code before it', () => {
  const line = joinLine(out('confirm', { kind: 'company', company: 'Dojo', code: '' }));
  assert.equal(line.act, 'confirm');
  assert.equal(line.title, 'An agent asks to join Dojo with this device');
  assert.equal(line.code, undefined);
});

test('a device asking here: its kind, whose device it becomes, the device it waits on', () => {
  const request = (extra: Partial<RemoteIncoming>): RemoteIncoming => ({
    id: 'ri_1', kind: 'company', deviceKind: 'phone', deviceId: 'dev_p', name: 'Pixel 8', fingerprint: 'f', code: '5359', expiresAt: 1, ...extra,
  });
  assert.deepEqual(incomingWords(request({})), { label: 'Pixel 8 asks to join', hint: 'Phone · as a device of the company · accept only if it shows this code' });
  assert.equal(incomingWords(request({ kind: 'personal', deviceKind: 'pc', user: { n: 2, name: 'Anna' } })).hint, 'PC · as Anna’s device · accept only if it shows this code');
  assert.equal(incomingWords(request({ deviceKind: 'web', via: { deviceId: 'dev_t', name: 'Tower' } })).hint, 'Browser · as a device of the company · waits on Tower · accept only if it shows this code');
});

test('a My ID Accept says what it does, so its box is never empty (2.1.28)', () => {
  assert.equal(acceptDeviceLine({ name: 'Pixel 8', user: { name: 'Anna' } }), 'Adds Pixel 8 as Anna’s device');
  assert.equal(acceptDeviceLine({ name: ' ' }), 'Adds this device as this person’s device');
  assert.equal(acceptDeviceLine({ name: 'Tower' }, 'Lena'), 'Adds Tower for a new person, Lena', 'a Company ID join naming a new person');
});

test('a join code row: open until, used, expired, revoked, wrong tries – never the code (2.1.87)', () => {
  const time = (at: number) => `t${at}`;
  const invite = (extra: Partial<InviteView>): InviteView => ({ id: 'ai_x', name: 'Cloud PC', role: 'worker', status: 'open', createdAt: 0, expiresAt: 100, ...extra });
  assert.equal(inviteHint(invite({}), time, 50), 'Open until t100 · member');
  assert.equal(inviteHint(invite({ wrongTries: 1 }), time, 50), 'Open until t100 · member · 1 wrong try');
  assert.equal(inviteHint(invite({ wrongTries: 3, role: 'own' }), time, 50), 'Open until t100 · own device · 3 wrong tries');
  assert.equal(inviteHint(invite({}), time, 100), 'Expired t100 · member', 'its time ran out since the list was read');
  assert.equal(inviteHint(invite({ status: 'used', usedAt: 70 }), time, 200), 'Used t70 · member');
  assert.equal(inviteHint(invite({ status: 'revoked', revokedAt: 60 }), time, 200), 'Revoked t60 · member');
  assert.match(joinCodeHint(true), /once, for 30 minutes.*member “Cloud PC”.*no secrets/);
  assert.match(joinCodeHint(false), /one more device of yours/);
  assert.match(JOIN_MADE_HINT, /^Shown only now\..*Node\.js 22\.16/);
});

test('no join text names one device "the PC" or "your PC"', () => {
  const texts = [
    ENTER_CODE_HINT, COMPANY_ID_HINT, MY_ID_HINT, joinCodeHint(true), joinCodeHint(false), JOIN_MADE_HINT,
    ...(['confirm', 'waiting', 'accepted', 'declined', 'expired', 'cancelled', 'failed'] as const).flatMap((status) => {
      const line = joinLine(out(status, { kind: 'company' }));
      return [line.title, line.hint];
    }),
  ];
  for (const text of texts) assert.doesNotMatch(text, /\b(the|your|this) PC\b/i, text);
});

const row = (extra: Partial<Device> = {}): Device => ({ id: 'dev_a', name: 'Tower', kind: 'pc', role: 'home', fingerprint: 'f', addresses: [], caps: {}, status: 'online', self: false, ...extra });
const clock = () => '14:02';
const NOW = 10_000_000;
const state = (extra: Partial<Device>, page: { here?: boolean; open?: boolean; waiting?: boolean } = {}) => { const { dot, text } = deviceState(row(extra), clock, { now: NOW, ...page }); return [dot, text]; };

test('a device row says connected now, else when it was last seen', () => {
  assert.deepEqual(state({ self: true }), ['online', 'Connected now']);
  assert.deepEqual(state({}), ['online', 'Connected now']);
  assert.deepEqual(state({ status: 'connecting' }), ['connecting', 'Connecting…']);
  assert.deepEqual(state({ status: 'offline', lastSeenAt: 1 }), ['offline', 'Last seen 14:02']);
  assert.deepEqual(state({ status: 'offline' }), ['offline', 'Not reachable']);
});

test('a device on hold: after whose removal it came, who can still settle it or keep it, and what Keep does', () => {
  const held = (waits: string[] = [], keep = true, of: string | undefined = 'Notebook') => ({ held: { ...(of ? { of } : {}), waits, keep } });
  assert.deepEqual(state(held()), ['offline', 'On hold since Notebook was removed'], 'whatever its link says');
  assert.deepEqual(state({ ...held(), kind: 'phone', lastSeenAt: NOW }), ['offline', 'On hold since Notebook was removed']);
  assert.deepEqual(state({ held: { waits: [], keep: true } }), ['offline', 'On hold since another device was removed']);
  assert.equal(heldHint(row()), '');
  assert.equal(heldHint(row(held())), '', 'Keep stands in the row: nothing more to say');
  assert.equal(heldHint(row(held(['Tower']))), 'Waiting for Tower to confirm it');
  assert.equal(heldHint(row(held(['Tower', 'Desk', 'Attic'], false))), 'Waiting for Tower, Desk or Attic to confirm it');
  assert.equal(heldHint(row({ ...held([], false), userName: 'Jon' })), 'Jon can keep it on one of their own devices');
  assert.equal(heldHint(row(held([], false))), 'Its person can keep it on one of their own devices');
  assert.equal(keepBody(row(held())), 'It came into the company after Notebook was removed, maybe through it. Keep it only if you know it: it then works like every other device of the company.');
});

test('a phone is connected while it signs in or answers over its connection; one never in contact says so', () => {
  const phone = { kind: 'phone' as const, status: 'offline' as const };
  assert.deepEqual(state({ ...phone, lastSeenAt: NOW - 1000 }), ['online', 'Connected now']);
  assert.deepEqual(state({ ...phone, lastSeenAt: NOW - PHONE_IN_USE_MS }), ['offline', 'Last seen 14:02']);
  assert.deepEqual(state({ ...phone, lastSeenAt: 1, link: { rttMs: 20, at: NOW - 15_000 } }), ['online', 'Connected now'], 'connected for hours: its last answer counts, not its sign-in');
  assert.deepEqual(state(phone), ['offline', 'Not seen yet']);
  assert.deepEqual(state({ ...phone, lastSeenAt: 1, via: 'direct' }, { open: true }), ['online', 'Connected now'], 'linked, however long');
  assert.deepEqual(state({ ...phone, lastSeenAt: 1, via: 'direct' }, { open: false }), ['offline', 'Last seen 14:02'], 'the kept list knows no link of now');
  assert.deepEqual(state({ ...phone, lastSeenAt: NOW - 1000 }, { open: false }), ['offline', 'Last seen 14:02'], 'nor who was in contact a moment ago');
  assert.deepEqual(state({ ...phone, status: 'online', lastSeenAt: 1 }), ['offline', 'Last seen 14:02'], 'paired but never linked: the stored status is not believed');
});

test('when a device was last seen reads inside its sentence', () => {
  const noon = new Date(2026, 11, 23, 12).getTime();
  const DAY = 86_400_000;
  assert.equal(seenTime(noon - DAY, noon), 'yesterday');
  assert.equal(seenTime(noon - 3 * DAY, noon), listTime(noon - 3 * DAY, noon), 'this week: the day');
  assert.equal(seenTime(noon - 20 * DAY, noon), dayMonth(noon - 20 * DAY), 'older: the month as a word');
});

test('the PC inside a phone says what it is', () => {
  assert.match(INSIDE_THIS, /^Linux inside this phone.s Autark app, no screen or browser$/);
});

test('the device in the hand is connected exactly while its page is', () => {
  assert.deepEqual(state({ kind: 'phone', lastSeenAt: 1 }, { here: true, open: true }), ['online', 'Connected now'], 'whatever the list last heard');
  assert.deepEqual(state({ kind: 'phone', lastSeenAt: NOW }, { here: true, open: false }), ['offline', 'Not connected']);
  assert.deepEqual([hereMark('phone'), hereMark('browser'), hereMark('pc')], ['This phone', 'This browser', 'This PC']);
});

// 7-2.4: the row says how the live link runs – straight (direct, WebRTC) or through the meeting server.
test('the quiet line: what it is, the day it was added beside a twin, and how a live link runs', () => {
  assert.deepEqual(deviceFacts(row({ self: true })), ['Your PC'], 'these tests run as the phone (settings/place.ts)');
  assert.deepEqual(deviceFacts(row({ self: true }), { here: true }), ['PC'], 'the mark says "This PC" already');
  assert.deepEqual(deviceFacts(row({ kind: 'phone' }), { added: '3 Dec' }), ['Phone', 'Added 3 Dec']);
  assert.deepEqual(deviceFacts(row({ kind: 'browser' })), ['Browser']);
  assert.deepEqual(deviceFacts(row({ via: 'direct' })), ['PC', 'Direct link']);
  assert.deepEqual(deviceFacts(row({ via: 'rtc' })), ['PC', 'Direct link']);
  assert.deepEqual(deviceFacts(row({ via: 'tunnel' })), ['PC', 'Through the meeting server']);
  assert.deepEqual(deviceFacts(row({ via: 'tunnel', status: 'offline' })), ['PC'], 'no route without a live link');
  assert.deepEqual(deviceFacts(row({ via: 'tunnel', waiting: { files: 3, bytes: 13_002_342 } })), ['PC', 'Through the meeting server', '3 files still to come (12.4 MB), bit by bit or at once over a direct link']);
  assert.deepEqual(deviceFacts(row({ via: 'tunnel', waiting: { files: 1, bytes: 800 * 1024 } })).at(-1), '1 file still to come (800 KB), bit by bit or at once over a direct link');
});

// Sicher-Runde 19.11.2026: a PC that said goodbye (device.bye) reads what it is doing, not "Not reachable".
test('after a goodbye: app closed, updating (and not back), signed out; online again: the plain line', () => {
  const away = (reason: 'quit' | 'update' | 'session-end', ago: number) => state({ status: 'offline', lastSeenAt: 1, away: { reason, at: NOW - ago } });
  assert.deepEqual(away('quit', 60_000), ['offline', 'App closed · 14:02']);
  assert.deepEqual(away('update', 60_000), ['offline', 'Updating… · since 14:02']);
  assert.deepEqual(away('update', UPDATE_BACK_MS), ['offline', 'Not back after its update · 14:02']);
  assert.deepEqual(away('session-end', 0), ['offline', 'Signed out or shut down · 14:02']);
  assert.deepEqual(state({ away: { reason: 'quit', at: NOW } }), ['online', 'Connected now']);
  assert.equal(awayText({ status: 'offline' }, clock), '');
});

// 23.12.2026: its wake helper answers – the PC is on and only Autark is closed there (settings/device-start.ts).
test('a PC whose Autark waits to be started reads "On, Autark closed", with when it closed where that is known', () => {
  const waits = (extra: Partial<Device>) => state({ status: 'offline', lastSeenAt: 1, ...extra }, { waiting: true });
  assert.deepEqual(waits({ away: { reason: 'quit', at: NOW } }), ['offline', 'On, Autark closed · 14:02']);
  assert.deepEqual(waits({}), ['offline', 'On, Autark closed'], 'it said no goodbye: no time');
  assert.deepEqual(waits({ away: { reason: 'session-end', at: NOW } }), ['offline', 'On, Autark closed'], 'that was when the PC went off, not when Autark closed');
  assert.deepEqual(waits({ away: { reason: 'update', at: NOW } }), ['offline', 'Updating… · since 14:02'], 'it comes back by itself');
  assert.deepEqual(waits({ status: 'online' }), ['online', 'Connected now']);
});

test('a PC whose company stood still and ended itself reads "Resting", whether its helper was asked yet or not', () => {
  const away = { reason: 'quit', at: NOW, rests: true } as const;
  assert.deepEqual(state({ status: 'offline', lastSeenAt: 1, away }), ['offline', 'Resting · 14:02']);
  assert.deepEqual(state({ status: 'offline', lastSeenAt: 1, away }, { waiting: true }), ['offline', 'Resting · 14:02']);
});
const copy = (name: string, extra: Partial<FolderMember> = {}): FolderMember => ({ id: `m_${name}`, device: `dev_${name}`, name, path: `/${name}`, online: true, files: 3, waiting: 0, problems: 0, ...extra });

test("a device's copy of a synced folder in a word or two: up to date only when it is there, works, has read its files and misses none", () => {
  const says = (extra: Partial<FolderMember>) => { const { dot, text } = memberState(copy('Tower', extra)); return [dot, text]; };
  assert.deepEqual(says({}), ['online', 'Up to date']);
  assert.deepEqual(says({ waiting: 1 }), ['connecting', '1 file to come']);
  assert.deepEqual(says({ waiting: 3, stuck: { files: 1, why: 'The disk is full.' } }), ['connecting', '3 files to come']);
  assert.deepEqual(says({ waiting: 1, stuck: { files: 1, why: 'The disk is full.' } }), ['pairing', '1 file waits'], 'nothing is on its way');
  assert.deepEqual(says({ reading: 1200, waiting: 4 }), ['connecting', 'Reading 1200 files']);
  assert.deepEqual(says({ reading: 0 }), ['connecting', 'Getting ready']);
  assert.deepEqual(says({ hold: 'It is gone.', waiting: 4 }), ['pairing', 'Paused']);
  assert.deepEqual(says({ online: false, hold: 'It is gone.', reading: 9, waiting: 4 }), ['offline', 'Offline']);
});

test('what stands under a copy\'s path: why it rests, what waits for it, what cannot travel; nothing when all is well', () => {
  assert.deepEqual([memberNote(copy('Tower')), memberNote(copy('Tower', { waiting: 4 }))], ['', '']);
  assert.equal(memberNote(copy('Tower', { online: false, waiting: 2 })), '2 files still to come.');
  assert.equal(memberNote(copy('Tower', { online: false, hold: 'It is not connected.', waiting: 2 })), '2 files still to come.', '"Offline" says the reason already');
  assert.equal(memberNote(copy('Tower', { waiting: 1, stuck: { files: 1, why: 'The disk is full.' } })), 'The disk is full.');
  assert.equal(memberNote(copy('Tower', { waiting: 1, stuck: { files: 1, why: 'The disk is full.' } }), [{ path: 'film.mp4', why: 'The disk is full.' }]), '', 'the file is named below with it');
  assert.equal(memberNote(copy('Tower', { hold: 'It is gone.', waiting: 1, stuck: { files: 1, why: 'The disk is full.' } })), 'It is gone. 1 file still to come.');
  assert.equal(memberNote(copy('Tower', { hold: 'It is gone.', waiting: 1, problems: 1 })), 'It is gone. 1 file still to come. 1 file cannot be synced from here.');
});

test('a synced folder in one line: what needs the person first, and up to date only when every device is', () => {
  const says = (members: FolderMember[], conflictCount = 0) => folderHint({ id: 'f', name: 'Notes', members, conflicts: [], conflictCount, problems: [] });
  const off = copy('Pixel', { online: false, files: 1 });
  assert.equal(says([copy('Tower'), copy('Pixel')]), 'Up to date on both devices · 3 files');
  assert.equal(says([copy('Tower'), copy('Pixel'), copy('Mac', { files: 1 })]), 'Up to date on all 3 devices · 3 files');
  assert.equal(says([copy('Tower'), off]), 'Pixel offline, catches up later · 3 files');
  assert.equal(says([copy('Tower', { waiting: 1 }), off]), 'Syncing · 3 files');
  assert.equal(says([copy('Tower', { hold: 'It is gone.' }), copy('Mac', { waiting: 1 }), off]), 'Paused on Tower · 3 files');
  const full = copy('Mac', { waiting: 2, stuck: { files: 2, why: 'The disk is full.' } });
  assert.equal(says([copy('Tower'), full, off]), '2 files wait · 3 files', 'not "Syncing" while nothing moves');
  assert.equal(says([copy('Tower', { waiting: 1 }), full]), 'Syncing · 3 files');
  assert.equal(says([copy('Tower', { hold: 'It is gone.' }), off], 2), '2 files to decide · 3 files');
});

test("a conflict's versions and choices: keep one, delete it, both or all; nothing to keep twice when only one still has the file", () => {
  const one = (name: string, extra: Partial<FolderVersion> = {}): FolderVersion => ({ keep: `m_${name}`, devices: [name], size: 5, at: 1, ...extra });
  const gone = one('Pixel', { deleted: true, size: 0 });
  assert.equal(versionsHint([one('Tower'), gone], (ms) => `t${ms}`, (bytes) => `${bytes} B`), 'Two versions, which one stays? · Tower: 5 B, t1 · Pixel: deleted, t1');
  assert.deepEqual(keepWords([one('Tower'), one('Pixel')]).map(({ keep, label }) => [keep, label]), [['m_Tower', 'Keep Tower'], ['m_Pixel', 'Keep Pixel'], ['both', 'Keep both']]);
  assert.deepEqual(keepWords([one('Tower'), one('Pixel'), one('Mac')]).at(-1), { keep: 'both', label: 'Keep all' });
  assert.deepEqual(keepWords([one('Tower'), gone]).map(({ label }) => label), ['Keep Tower', 'Delete it']);
  assert.equal(moreConflicts(3), '3 more to decide after these');
});
