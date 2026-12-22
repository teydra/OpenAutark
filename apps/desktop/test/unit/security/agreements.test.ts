// Owns: the security mode's live line (runtime/security/agreements.ts): Trust AI names only what the app holds, with the
// limit of what it sees; Full Autark adds its own line; Secure says what is open, what asks first and what is closed, from
// the switches as stored; wherever the app can hold a step, that a held or declined one has not happened;
// deterministic. Never: the gate itself (policy and service tests).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { securityLine } from '../../../src/runtime/security/agreements.ts';
import { securityDefaults, type SecuritySettings } from '../../../src/shared/model/security-settings.ts';

const trust = (change: Partial<SecuritySettings> = {}): string => securityLine({ security: { ...securityDefaults('trust'), ...change } });
const CODE = "A code sent to the CEO's phone or mail for a login I read there myself.";
const secure = (change: Partial<SecuritySettings> = {}): string[] => securityLine({ security: { ...securityDefaults('secure'), ...change } }).split('\n');

test('Trust AI, everything open: what I decide, what stays the CEO\'s, and that only a browser\'s pay button or fee box still asks', () => {
  assert.equal(trust(), "Trust AI: I decide and act, also at the PC's own prompts (a Yes, a password, the lock screen). "
    + "The CEO's alone: the security mode, its switches and the answers to the app's requests. In a browser the app still holds a pay or order button or a box that agrees to a fee or an amount until the CEO answers. " + CODE);
  assert.equal(trust(), trust(), 'deterministic');
});

test('Trust AI with switches on ask: exactly those are named, with what the app cannot see', () => {
  const held = trust({ money: 'ask', publish: 'ask', message: 'ask' });
  assert.match(held, /The app holds what it sees of these until the CEO answers: a payment, a public post, a message to someone outside the company, a report to Autark's maker\. One it cannot see \(in another app, on a phone, behind a button it does not recognise\) I bring to the CEO myself\. What was held or declined has not happened, and I say so\. A code sent /);
  assert.ok(held.endsWith(CODE), held);
  assert.match(trust({ money: 'ask' }), /until the CEO answers: a payment\. One it cannot see/);
  assert.doesNotMatch(trust({ commands: 'ask', setup: 'ask' }), /of these until the CEO answers|has not happened/, 'the other switches hold nothing in this mode');
});

test('Trust AI: a report to the maker is held, open or switched off as its own switch says', () => {
  assert.match(trust({ feedback: 'ask' }), /until the CEO answers: a report to Autark's maker\. In a browser the app still holds a pay or order button or a box that agrees to a fee or an amount until the CEO answers\. What was held or declined has not happened, and I say so\. A code sent /, 'the app sees every one: no sentence about what it cannot see');
  assert.match(trust({ feedback: 'no' }), /Reports to Autark's maker are switched off, so nothing goes there from here, by no other way either\. A code sent /);
  assert.doesNotMatch(trust({ message: 'ask', feedback: 'yes' }), /maker/);
});

test('Full Autark adds its line and takes nothing away', () => {
  const security = { ...securityDefaults('trust'), money: 'ask' as const };
  const [first, second, ...more] = securityLine({ security, full: true }).split('\n');
  assert.equal(first, securityLine({ security }));
  assert.match(second!, /^Full Autark is on for me, signed by the CEO: when a turn of mine ends, the next one begins by itself\./);
  assert.match(second!, /my last line is then `<idle\/>`/);
  // Owner 22.12.2026 (1.1.2 #376): no less about care, and what is thought through first it may then take on its own.
  assert.match(second!, /I work more on my own than in Trust AI, and everything my texts say about care still holds\./);
  assert.match(second!, /I think it through myself, step by step: what it changes and for whom, how it will land, what could go wrong/);
  assert.match(second!, /A step I have thought through like that I may take, and I take it without asking first/);
  assert.match(second!, /What a switch set to Ask keeps for the CEO, seen by the app or not, a hold by the app, a person's no and how passwords travel stay as they are\./);
  assert.doesNotMatch(second!, /\b(you|your|must|NEVER)\b/, 'first person, no orders');
  assert.deepEqual(more, []);
  assert.deepEqual(securityLine({ security: securityDefaults('secure'), full: true }).split('\n'), secure(), 'never in Secure mode');
});

test('Secure mode as it starts: own folders, web search and the team are open, the rest asks, money is closed', () => {
  const [head, open, asks, closed, ...more] = secure();
  assert.deepEqual(more, []);
  assert.ok(!secure({ accounts: 'yes' }).join(' ').includes(CODE), 'a login code is read on one\'s own in Trust AI only');
  assert.match(head!, /^Secure mode: some things here are closed\. .* look for no way around\. What was held or declined has not happened, and I say so\. The CEO's alone: the security mode, its switches/);
  assert.equal(open, "Open without asking: reading in the team's own folders (the workspace, the company's data without its keys, secrets, sign-ins and database, the app's resources, the company's temp folder); "
    + "changing files in the workspace (not its shared skills), my own folder, the company's memory and its temp folder; searching the web; hiring, changing and archiving agents.");
  assert.equal(asks, "The app asks first: reading elsewhere; changing files elsewhere; the first visit to any other site; each app I operate; each command; each use of a person's phone; "
    + 'each message to someone outside the company; each public post; each sign-in, new account or use of a stored password; '
    + "each change to Autark's settings, other agents' instructions, shared skills, modes, prompts or the theme.");
  assert.match(closed!, /^Closed: spending money \(.*\), reports to Autark's maker, and operating Autark's own window\.$/);
});

test('Secure mode: the folders, sites and apps the CEO chose are named', () => {
  const [, open, asks] = secure({ readFolders: ['C:\\Books', 'D:\\Scans'], writeFolders: ['C:\\Out'], webDomains: ['example.com'], computer: 'chosen', computerApps: ['excel', 'chrome'] });
  assert.match(open!, /temp folder\) and in C:\\Books, D:\\Scans;/);
  assert.match(open!, /its temp folder and in C:\\Out;/);
  assert.match(open!, /searching the web and visiting example\.com with their subdomains; operating excel, chrome;/);
  assert.match(asks!, /the first visit to any other site; any other app I operate;/);
});

test('Secure mode: an opened switch moves from asking to open; money stays closed whatever its switch says', () => {
  const [, open, asks, closed] = secure({ read: 'all', write: 'all', web: 'yes', computer: 'yes', commands: 'yes', money: 'yes', team: 'ask' });
  assert.match(open!, /^Open without asking: reading anywhere on this PC; changing files anywhere on this PC; the web; operating apps on this PC; commands\.$/);
  assert.doesNotMatch(asks!, /elsewhere|any other|each command\b/);
  assert.match(asks!, /each hire, change or archive of an agent\.$/);
  assert.match(closed!, /spending money/);
  assert.match(secure({ web: 'ask' })[2]!, /; each search, page or download;/);
  const all = secure({ read: 'all', write: 'all', web: 'yes', computer: 'yes', commands: 'yes', phone: 'yes', message: 'yes', publish: 'yes', accounts: 'yes', setup: 'yes', team: 'yes' });
  assert.deepEqual(all.map((line) => line.split(':')[0]), ['Secure mode', 'Open without asking', 'Closed'], 'nothing left to ask for: no empty line');
});
