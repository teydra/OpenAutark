// WhatsApp bridge, safe by default (task 24.4.56): who reaches the AI and where the answer goes. Before, an empty `allowed`
// meant everyone, the answer went to whoever wrote last, and the person could not write to the AI from their own chat.
// Owns: these assertions on the pure filter next to the bridge script (no socket). Never: starts Baileys or reaches the network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { RESOURCES } from '../store/helpers.ts';

type Key = { id?: string; remoteJid?: string; remoteJidAlt?: string; fromMe?: boolean; participant?: string };
type Filter = {
  bareJid(jid: string): string;
  jidOf(value: string): string;
  ownIdsOf(user: { id?: string; lid?: string } | undefined): Set<string>;
  allowedOf(list: unknown): Set<string>;
  shouldHandle(message: { key: Key }, ownIds: Iterable<string>, allowed: Set<string>, sentIds: Set<string>): boolean;
  replyTarget(message: { key: Key }, ownIds: Iterable<string>, replyTo?: string): string;
};

const folder = path.join(RESOURCES, 'skills', 'whatsapp-bridge');
// A variable address keeps the plain .mjs file out of the type check; the module itself is the shipped one.
const filter = (await import(pathToFileURL(path.join(folder, 'filter.mjs')).href)) as Filter;
const { shouldHandle, replyTarget, ownIdsOf, allowedOf, bareJid } = filter;

const ME = '4917611112222';
const user = { id: `${ME}:12@s.whatsapp.net`, lid: '98765432101:12@lid' }; // what Baileys' sock.user holds: with a device suffix
const own = ownIdsOf(user);
const msg = (key: Key) => ({ key: { id: 'm1', ...key } });
const stranger = '4915198765432@s.whatsapp.net';

test('device suffix and LID: the own ids are bare, number first', () => {
  assert.deepEqual([...own], [`${ME}@s.whatsapp.net`, '98765432101@lid']);
  assert.equal(bareJid(`${ME}:12@s.whatsapp.net`), `${ME}@s.whatsapp.net`);
  assert.equal(bareJid('123456789@g.us'), '123456789@g.us');
  assert.deepEqual([...ownIdsOf({ id: `${ME}:3@s.whatsapp.net` })], [`${ME}@s.whatsapp.net`], 'no LID is fine');
  assert.deepEqual([...ownIdsOf(undefined)], [], 'before the login nothing is own');
});

test('a stranger with an empty allowed list is ignored – also with no allowed list at all', () => {
  for (const list of [[], undefined, null, 'x']) {
    assert.equal(shouldHandle(msg({ remoteJid: stranger }), own, allowedOf(list), new Set()), false);
  }
});

test('the own chat: what the person writes there (fromMe) is handled, by number or by LID', () => {
  const none = allowedOf([]);
  assert.equal(shouldHandle(msg({ remoteJid: `${ME}@s.whatsapp.net`, fromMe: true }), own, none, new Set()), true);
  assert.equal(shouldHandle(msg({ remoteJid: '98765432101@lid', fromMe: true }), own, none, new Set()), true);
  assert.equal(shouldHandle(msg({ remoteJid: `${ME}:12@s.whatsapp.net`, fromMe: true }), own, none, new Set()), true, 'a device suffix on the chat is dropped');
  assert.equal(shouldHandle(msg({ remoteJid: '55555@lid', remoteJidAlt: `${ME}@s.whatsapp.net`, fromMe: true }), own, none, new Set()), true, 'the number beside a LID');
});

test('the own chat: a message the bridge sent itself is ignored – no loop', () => {
  const sentIds = new Set(['sent-by-bridge']);
  const mine = { remoteJid: `${ME}@s.whatsapp.net`, fromMe: true };
  assert.equal(shouldHandle(msg({ ...mine, id: 'sent-by-bridge' }), own, allowedOf([]), sentIds), false);
  assert.equal(shouldHandle(msg({ ...mine, id: 'typed-by-person' }), own, allowedOf([]), sentIds), true);
});

test('a fromMe message in another chat is never handled – also in a listed one', () => {
  const allowed = allowedOf(['4915198765432']);
  assert.equal(shouldHandle(msg({ remoteJid: stranger, fromMe: true }), own, allowed, new Set()), false);
});

test('a listed contact (number or JID) is handled, and the answer goes back to that contact', () => {
  for (const entry of ['4915198765432', '+49 151 98765432', stranger]) {
    const allowed = allowedOf([entry]);
    const m = msg({ remoteJid: stranger });
    assert.equal(shouldHandle(m, own, allowed, new Set()), true, entry);
    assert.equal(replyTarget(m, own, ''), stranger, entry);
  }
  // another contact is still not listed
  assert.equal(shouldHandle(msg({ remoteJid: '4915100000000@s.whatsapp.net' }), own, allowedOf(['4915198765432']), new Set()), false);
});

test('a listed contact that WhatsApp shows by LID: the number beside it counts', () => {
  const m = msg({ remoteJid: '777000@lid', remoteJidAlt: stranger });
  assert.equal(shouldHandle(m, own, allowedOf(['4915198765432']), new Set()), true);
  assert.equal(shouldHandle(msg({ remoteJid: '777000@lid' }), own, allowedOf(['4915198765432']), new Set()), false, 'a LID alone is not listed');
  assert.equal(shouldHandle(msg({ remoteJid: '777000@lid' }), own, allowedOf(['777000@lid']), new Set()), true, 'unless the LID is listed');
});

test('a group: ignored unless the group itself is listed; a listed number inside an unlisted group does not open it', () => {
  const group = '120363012345678901@g.us';
  const fromListed = msg({ remoteJid: group, participant: stranger });
  assert.equal(shouldHandle(fromListed, own, allowedOf([]), new Set()), false);
  assert.equal(shouldHandle(fromListed, own, allowedOf(['4915198765432']), new Set()), false);
  assert.equal(shouldHandle(fromListed, own, allowedOf([group]), new Set()), true);
  assert.equal(replyTarget(fromListed, own, ''), group, 'the answer goes into the group that is listed');
});

test('status, broadcast lists and empty keys are never handled', () => {
  const all = allowedOf(['status@broadcast', '4915198765432@newsletter']);
  assert.equal(shouldHandle(msg({ remoteJid: 'status@broadcast' }), own, all, new Set()), false);
  assert.equal(shouldHandle(msg({ remoteJid: '4915198765432@newsletter' }), own, all, new Set()), false);
  assert.equal(shouldHandle(msg({}), own, all, new Set()), false);
  assert.equal(shouldHandle({} as { key: Key }, own, all, new Set()), false);
});

test('before the login (no own ids) only listed chats get through; nothing is own', () => {
  assert.equal(shouldHandle(msg({ remoteJid: `${ME}@s.whatsapp.net`, fromMe: true }), new Set(), allowedOf([]), new Set()), false);
});

test('reply target: the own chat by default, never the last stranger; a fixed replyTo wins', () => {
  assert.equal(replyTarget(msg({ remoteJid: `${ME}@s.whatsapp.net`, fromMe: true }), own, ''), `${ME}@s.whatsapp.net`);
  assert.equal(replyTarget(msg({ remoteJid: '98765432101@lid', fromMe: true }), own, undefined), `${ME}@s.whatsapp.net`, 'the own LID chat is answered by number');
  assert.equal(replyTarget(msg({ remoteJid: `${ME}@s.whatsapp.net`, fromMe: true }), own, '4915198765432'), stranger, 'the person chose this chat');
  assert.equal(replyTarget(msg({ remoteJid: `${ME}@s.whatsapp.net`, fromMe: true }), own, '120363012345678901@g.us'), '120363012345678901@g.us');
});

test('config forms: numbers, +, spaces and JIDs with a device suffix', () => {
  assert.deepEqual([...allowedOf(['+49 176 1234', `4915198765432:7@s.whatsapp.net`, '', 5, null])].sort(), ['491761234@s.whatsapp.net', stranger, '5@s.whatsapp.net'].sort());
});

test('the shipped files: the script uses the filter and no longer lets everyone in; the skill shows the safe config', () => {
  const script = readFileSync(path.join(folder, 'whatsapp-bridge.mjs'), 'utf8');
  assert.match(script, /from '\.\/filter\.mjs'/);
  assert.match(script, /shouldHandle\(message,/);
  assert.doesNotMatch(script, /replyTo = jid;/,'no "answer to whoever wrote last"');
  assert.doesNotMatch(script, /message\.key\.fromMe \|\|/, 'the own chat must not be skipped on fromMe');
  const skill = readFileSync(path.join(folder, 'SKILL.md'), 'utf8');
  assert.match(skill, /"allowed": \[\], "replyTo": ""/);
  assert.match(skill, /only the person's own "Message yourself" chat/);
  assert.match(skill, /`whatsapp-bridge\.mjs` \*\*and `filter\.mjs`\*\*/);
  assert.doesNotMatch(skill, /empty = everyone|whoever wrote last – empty/);
});
