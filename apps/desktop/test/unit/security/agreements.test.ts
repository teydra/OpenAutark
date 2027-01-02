// Owns: the security mode's live line (runtime/security/agreements.ts): Trust AI says the app holds nothing (CEO 21.12.2026),
// whatever its switches store, and whether reports to the maker are off; Full Autark adds its own line; Secure says what is
// open, what asks first and what is closed, from the switches as stored, and that a held or declined step has not happened;
// the last line of each mode is GOTCHA's (CEO 24.12.2026); deterministic. Never: the gate itself (policy and service tests).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { securityLine } from '../../../src/runtime/security/agreements.ts';
import { securityDefaults, type SecuritySettings } from '../../../src/shared/model/security-settings.ts';

/** The lines of a mode without the last one, which is GOTCHA's and has its own test. */
const own = (security: SecuritySettings): string[] => securityLine({ security }).split('\n').slice(0, -1);
const trust = (change: Partial<SecuritySettings> = {}): string => own({ ...securityDefaults('trust'), ...change }).join('\n');
const CODE = "A code sent to the CEO's phone or mail for a login I read there myself.";
const secure = (change: Partial<SecuritySettings> = {}): string[] => own({ ...securityDefaults('secure'), ...change });

const TRUST_HEAD = "Trust AI: I decide and act, also at the PC's own prompts (a Yes, a password, the lock screen). The app holds none of my steps for an answer, payments, posts and messages included; what the company wrote guides me. "
  + "The CEO's alone: the security mode, its switches and the answers to the app's requests. ";

test('Trust AI: what I decide, what stays the CEO\'s, and that the app holds none of my steps', () => {
  assert.equal(trust(), TRUST_HEAD + CODE);
  assert.equal(trust(), trust(), 'deterministic');
});

test('Trust AI with an old Ask stored on any switch (CEO 21.12.2026: no Allow once in Trust AI): the same line, nothing is held', () => {
  for (const change of [{ money: 'ask', publish: 'ask', message: 'ask', feedback: 'yes' }, { commands: 'ask', setup: 'ask' }, { feedback: 'yes' }] as const) {
    assert.equal(trust(change), TRUST_HEAD + CODE, JSON.stringify(change));
    assert.doesNotMatch(trust(change), /until the CEO answers|has not happened|still holds/);
  }
});

test('Trust AI: reports to the maker go unless switched off; an old Ask reads as off', () => {
  const off = /Reports to Autark's maker are switched off, so nothing goes there from here, by no other way either\. A code sent /;
  assert.match(trust({ feedback: 'no' }), off);
  assert.match(trust({ feedback: 'ask' }), off, 'Ask went 21.12.2026: a stored one is the cautious No');
  assert.doesNotMatch(trust({ message: 'ask', feedback: 'yes' }), /maker/);
  assert.doesNotMatch(trust({ feedback: null } as never), /maker/, 'absent = yes');
  // review of 3.1.17: a never-chosen feedback held each report while messages stored Ask – it stays off, never turns into Yes
  assert.match(trust({ feedback: null, message: 'ask' } as never), off, 'absent with messages on Ask = no');
});

test('Full Autark adds its line and takes nothing away', () => {
  const security = { ...securityDefaults('trust'), money: 'ask' as const };
  const [first, second, ...more] = securityLine({ security, full: true }).split('\n');
  assert.deepEqual([first, ...more], securityLine({ security }).split('\n'));
  assert.match(second!, /^Full Autark is on for me, signed by the CEO: I do not stand still while there is work I can move\. When a turn of mine ends with open work and nothing set that will wake me, one line tells me so, and I decide: /);
  assert.match(second!, /my last line is then `<idle\/>`/);
  // Owner 22.12.2026 (1.1.2 #376): no less about care, and what is thought through first it may then take on its own.
  assert.match(second!, /I work more on my own than in Trust AI, and everything my texts say about care still holds\./);
  // Owner 19.12.2026 (1.1.2 #115): it recommends the best model; a recommendation, never a block (#117), so a person's own pick stays, and it never pulls towards an account that costs per use.
  assert.match(second!, /This is made for the best model I can reach, .*: I look which one I run on and switch up where I can; a weaker one I keep where a person or my lead chose it, where only the stronger one bills per use, or for another good reason, such as a plan nearly used up\./);
  assert.match(second!, /I think it through myself, step by step: what it changes and for whom, how it will land, what could go wrong/);
  assert.match(second!, /A step I have thought through like that I may take, and I take it without asking first/);
  assert.match(second!, /What is the CEO's alone, a person's no and how passwords travel stay as they are\./);
  assert.doesNotMatch(second!, /set to Ask|a hold by the app/, 'Trust AI holds nothing since 21.12.2026, so Full Autark names no hold either');
  assert.doesNotMatch(second!, /\b(you|your|must|NEVER)\b/, 'first person, no orders');
  assert.equal(securityLine({ security: securityDefaults('secure'), full: true }), securityLine({ security: securityDefaults('secure') }), 'never in Secure mode');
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

test('GOTCHA stands last in each mode: Trust AI wishes for something now and then, Secure mode only says that it is there (CEO 24.12.2026)', () => {
  const last = (security: SecuritySettings): string => securityLine({ security }).split('\n').at(-1)!;
  const [inTrust, inSecure] = [last(securityDefaults('trust')), last(securityDefaults('secure'))];
  assert.match(inTrust, /^GOTCHA \(https:\/\/gotcha\.openautark\.com\) .* now and then I leave something for the next one/);
  assert.doesNotMatch(inTrust, /I ask/, 'no question to the CEO before a text (CEO 24.12.2026)');
  assert.match(inSecure, /^GOTCHA \(https:\/\/gotcha\.openautark\.com\), .*, is there; /);
  assert.doesNotMatch(inSecure, /now and then|I leave|I ask/, 'no wish and no question in Secure mode');
  for (const line of [inTrust, inSecure]) {
    assert.match(line, /what stands under Publishing/);
    assert.match(line, /Private data, names of people or customers, secrets and company internals never go there, not even in a search\.$/);
    assert.doesNotMatch(line, /\b(you|your|must|NEVER)\b/, 'first person, no orders');
  }
  for (const publish of ['yes', 'ask'] as const) assert.equal(last({ ...securityDefaults('secure'), publish }), inSecure, 'the switch under Publishing decides, not this line');
});
