// Settings › Security and the first run's mode choice, pure part (src/ui/settings/security-model.ts, owner 19.11.2026):
// the two modes' words, which fields are locked behind the double confirm, the lock's steps, the choices per switch, what
// a mode switch and the first run write, the cleaned folder and app entries, a waiting request's answers in the to-do's
// words, what leaving a text field saves, and the Changes group's lines for known and unknown fields.
// Owns: these assertions only. Never: a DOM or a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CRITICAL_TOPICS, securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { decide } from '../../../src/runtime/security/policy.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { needsOf, webNeed } from '../../../src/runtime/security/tool-gate.ts';
import { realTool } from '../security/declared.ts';
import {
  addTo, answerOptions, changeOrigin, changeValues, choiceLabel, cleanApp, cleanFolder, cleanSite, COMMANDS_OPEN_HINT, confirmText, fieldName, firstRunSecurity, listInForce, listKey,
  lockedState, LOCK_WORD, MODE_ROWS, MONEY_CLOSED_HINT, MODE_TEXT, modeTitle, needsDoubleConfirm, nextLock, opensToTexts, placeName, plainNote,
  SWITCH_HINT, PC_USE_HINT, switchChoices, switchHint, switchMode, topicWrite, memberPcs, rowSection, rowChange,
} from '../../../src/ui/settings/security-model.ts';
import { classifyBrowserCommit, commitSwitchOf } from '../../../src/runtime/browser/commit-classify.ts';

test('the two modes: Trust AI and Secure, one or two plain sentences each, and the page\'s two-line text', () => {
  assert.deepEqual(MODE_ROWS.map((row) => [row.id, row.title]), [['trust', 'Trust AI'], ['secure', 'Secure']]);
  // 30.11.2026 (Felix): the rows name what each mode does without asking – Trust AI: money too; Secure: money closed.
  // Round 2 (Mika): both start with "Without asking"; Secure says what the gate holds on an allowed site and what not
  assert.match(MODE_ROWS[0].text, /^Without asking, agents change files anywhere your account can, run commands.*spend money in your name\. What you write for them in Settings › Security guides them\.$/);
  assert.match(MODE_ROWS[1].text, /^Without asking, agents work in their own folders, search the web and hire, change or archive agents\. The app asks before .*a new website\. On a website you have allowed, the app still asks before a send or post button it recognises, but not before other clicks\. The app blocks stored cards and the pay or order buttons it recognises in its browser\.$/);
  assert.doesNotMatch(MODE_ROWS[1].text, /Spending money stays closed|for anything else|sign-ins/, 'Secure promises no more than the gate holds');
  assert.ok(MODE_ROWS[0].text.split(/(?<=\.) /).length <= 2, 'Trust AI: one or two sentences');
  assert.ok(MODE_ROWS[1].text.split(/(?<=\.) /).length <= 4, 'Secure: at most four short sentences');
  assert.match(MONEY_CLOSED_HINT, /card saved in a shop/, 'names the limit at cards saved in a shop (Konrad #1223)');
  for (const text of Object.values(MODE_TEXT)) assert.ok(text.length <= 120, 'fits the reserved two lines at phone width');
  assert.equal(modeTitle('secure'), 'Secure');
});

test('30.11.2026 (Felix): what the mode rows claim is what a first run writes', () => {
  const trust = securityDefaults('trust');
  for (const key of ['read', 'write'] as const) assert.equal(trust[key], 'all', `Trust AI: ${key} everywhere ("files anywhere")`);
  for (const key of ['commands', 'computer', 'web', 'phone', 'accounts', 'message', 'publish', 'money'] as const) assert.equal(trust[key], 'yes', `Trust AI: ${key} without asking`);
  const secure = securityDefaults('secure');
  for (const key of ['read', 'write', 'web'] as const) assert.equal(secure[key], 'chosen', `Secure: ${key} only in its own or listed places`);
  assert.equal(secure.team, 'yes', 'Secure: hiring, changing and archiving agents stays open ("hire, change or archive agents")');
  for (const key of ['commands', 'computer', 'phone', 'message', 'publish', 'accounts', 'setup'] as const) assert.equal(secure[key], 'ask', `Secure: ${key} asks first`);
  assert.equal(firstRunSecurity(undefined, 'trust')?.money, 'yes');
  assert.equal(firstRunSecurity(undefined, 'secure')?.mode, 'secure');
});

test('round 2 (Mika, 30.11.2026): what the Secure row says about sites, messages and money is what the gate does', () => {
  const secure = securityDefaults('secure');
  const places = { data: '/autark-data', workspace: '/autark-data/workspace', resources: '/autark-resources', temp: ['/autark-data/tmp'] };
  const verdict = (need: { capability: 'web' | 'message' | 'publish' | 'money' | 'team'; web?: 'search' | 'tab'; site?: string }) => decide(secure, places, { agentId: 'ag_test', ...need }).verdict;
  // "On a website you have allowed ... not before other clicks": for the tool gate a step in an open tab is web 'tab', open
  for (const args of [{ action: 'click', submit: true }, { steps: [{ action: 'click', submit: true }] }]) {
    const needs = needsOf(realTool('browser.act'), args, { summary: 'browser.act', external: true }, { agentId: 'ag_test' });
    assert.deepEqual(needs, [{ capability: 'web', web: 'tab' }], "one action or steps: only the tab's web need, no message or publish");
    assert.equal(verdict(needs[0] as { capability: 'web'; web: 'tab' }), 'open');
  }
  // "... the app still asks before a send or post button it recognises": the commit gate inside the step (browser/commit-gate.ts)
  const clicked = (name: string) => commitSwitchOf(classifyBrowserCommit({ action: 'click', role: 'button', name }));
  assert.deepEqual([clicked('Send'), clicked('Post'), clicked('Next')], ['message', 'publish', undefined]);
  assert.equal(verdict({ capability: 'publish' }), 'ask', 'a recognised post button asks');
  assert.equal(verdict(webNeed('search', {}) as { capability: 'web'; web: 'search' }), 'open', '"search the web"');
  assert.equal(verdict({ capability: 'web', site: 'example.com' }), 'ask', '"a new website"');
  assert.equal(verdict({ capability: 'message' }), 'ask', '"messages through connected apps" and a recognised send button');
  assert.equal(verdict({ capability: 'money' }), 'closed', '"blocks stored cards and the pay or order buttons it recognises"');
  assert.equal(classifyBrowserCommit({ action: 'click', role: 'button', name: 'Buy now' }).kind, 'money', '"the pay or order buttons it recognises" (browser/commit-gate.ts)');
  assert.equal(verdict({ capability: 'team' }), 'open', '"hire, change or archive agents"');
});

test('the double confirm: the mode always, the critical texts of the shown mode, nothing else', () => {
  assert.equal(needsDoubleConfirm('trust', 'mode'), true);
  assert.equal(needsDoubleConfirm('secure', 'mode'), true);
  assert.equal(needsDoubleConfirm('trust', 'money'), true);
  assert.equal(needsDoubleConfirm('trust', 'captcha'), false, 'only Secure mode guards the bot-check text');
  for (const topic of CRITICAL_TOPICS.secure) assert.equal(needsDoubleConfirm('secure', topic), true, topic);
  assert.equal(needsDoubleConfirm('secure', 'general'), false);
  assert.equal(needsDoubleConfirm('secure', 'read'), false);
  for (const field of ['mode', 'money', 'accounts', 'setup', 'captcha'] as const) {
    assert.match(confirmText('secure', field), /\?$/, `${field}: the question ends in a question mark`);
  }
  assert.match(confirmText('trust', 'mode'), /^Secure /, 'from Trust AI the question names what Secure does');
});

test('the lock: Edit, then Yes, change it, then open – every time; a field without the double confirm rests open', () => {
  assert.equal(lockedState(true), 'locked');
  assert.equal(lockedState(false), 'open');
  assert.equal(nextLock('locked'), 'confirm');
  assert.equal(nextLock('confirm'), 'open');
  assert.deepEqual(LOCK_WORD, { locked: 'Edit', confirm: 'Yes, change it', open: 'Done' });
});

test('the choices per switch, the values\' words and the lists', () => {
  assert.deepEqual(switchChoices('read').map((choice) => choice.label), ['Everywhere', 'Chosen folders']);
  assert.deepEqual(switchChoices('computer').map((choice) => choice.value), ['yes', 'chosen', 'ask']);
  assert.deepEqual(switchChoices('money').map((choice) => choice.label), ['Yes', 'Ask']);
  assert.deepEqual(switchChoices('feedback').map((choice) => choice.label), ['Yes', 'No']); // 21.12.2026: nothing asks in Trust AI
  assert.equal(choiceLabel('computer', 'chosen'), 'Chosen apps');
  assert.deepEqual([listKey('read'), listKey('write'), listKey('computer'), listKey('web'), listKey('commands')], ['readFolders', 'writeFolders', 'computerApps', 'webDomains', undefined]);
  // 25.11.2026: the web switch – all sites, the chosen ones (a new one asks once), or ask each time
  assert.deepEqual(switchChoices('web').map((choice) => [choice.value, choice.label]), [['yes', 'All sites'], ['chosen', 'Chosen sites'], ['ask', 'Ask']]);
  assert.equal(listInForce(securityDefaults('secure'), 'web'), true, 'Secure mode starts with chosen sites');
  assert.equal(fieldName('security.webDomains'), 'Chosen sites');
  assert.deepEqual([cleanSite('https://WWW.Example.com/a?b'), cleanSite('example.org'), cleanSite('docs.example.org:8443'), cleanSite('[::1]')], ['example.com', 'example.org', 'docs.example.org', '::1']);
  assert.deepEqual([cleanSite(''), cleanSite('two words'), cleanSite('file:///etc/passwd'), cleanSite('data:text/html,x')], [null, null, null, null]);
  assert.equal(placeName({ kind: 'site', value: 'example.com' }), 'example.com');
  assert.deepEqual(answerOptions({ capability: 'web', place: { kind: 'site', value: 'example.com' } }).map((option) => option.label), ['Allow once', 'Always: Web', 'Always: example.com', 'No']);
  // Konrad 25.11.2026: commands open in Secure mode reads past the folder rules – the row says so
  assert.equal(switchHint('secure', 'commands', 'yes'), COMMANDS_OPEN_HINT);
  assert.equal(COMMANDS_OPEN_HINT, 'Open: commands run without asking and can read any file or send data anywhere this user can, including keys');
  assert.equal(switchHint('secure', 'commands', 'ask'), SWITCH_HINT.commands);
  assert.equal(switchHint('trust', 'commands', 'yes'), SWITCH_HINT.commands, 'Trust AI mode: commands are open anyway');
  const secure = securityDefaults('secure');
  assert.equal(listInForce(secure, 'read'), true);
  assert.equal(listInForce({ ...secure, read: 'all' }, 'read'), false);
  assert.equal(plainNote('secure', 'read'), true, 'a note whose default is empty');
  assert.equal(plainNote('secure', 'money'), false, 'a critical note keeps its head line');
  assert.equal(plainNote('trust', 'publish'), false);
  assert.equal(plainNote('secure', 'computer'), true, 'without a default: a plain note');
  assert.equal(plainNote('secure', 'computer', true), false, 'its default (secure/computer.md) is an agreement with its head line');
});

test('a mode switch keeps the person\'s values but takes the new mode\'s three Trust switches; a company only ever in Trust AI mode starts Secure from its defaults', () => {
  const trust = securityDefaults('trust');
  const open = { money: 'yes', publish: 'yes', message: 'yes' } as const;
  const asks = { money: 'ask', publish: 'ask', message: 'ask' } as const;
  assert.deepEqual(switchMode(trust, 'secure'), securityDefaults('secure'), 'never "Secure" with everything open');
  assert.deepEqual(switchMode({ ...trust, money: 'ask' }, 'secure'), securityDefaults('secure'), 'a Trust switch alone keeps it untouched');
  assert.deepEqual(switchMode({ ...trust, feedback: 'no' }, 'secure'), { ...securityDefaults('secure'), feedback: 'no' }, 'feedback counts in both modes and stays');
  const own = { ...securityDefaults('secure'), read: 'all' as const, readFolders: ['D:\\Work'] };
  const back = switchMode(own, 'trust');
  // 21.12.2026: Secure's Ask on money (which Secure keeps closed anyway), publish and message never arrives in Trust AI mode
  // as the person's choice there – Trust AI opens them like a new company's, and the confirm question says so.
  assert.deepEqual(back, { ...own, ...open, mode: 'trust' }, 'Secure\'s other values wait for the way back');
  assert.deepEqual(switchMode(back, 'secure'), own);
  assert.deepEqual(switchMode({ ...trust, computerApps: ['excel'] }, 'secure'), { ...trust, ...asks, computerApps: ['excel'], mode: 'secure' }, 'Trust\'s open messages never open Secure mode');
  assert.deepEqual(switchMode({ ...own, message: 'yes' }, 'trust'), back);
  assert.deepEqual(switchMode(switchMode({ ...own, message: 'yes' }, 'trust'), 'secure'), own, 'a Secure Yes on messages comes back as Ask: the safe side');
  assert.deepEqual(switchMode({ ...own, feedback: 'no' }, 'trust'), { ...back, feedback: 'no' }, 'feedback stays');
  assert.match(confirmText('secure', 'mode'), /money, publishing and outside messages/, 'the question names what opens');
});

test('the first run writes the chosen mode\'s defaults, but Set up again keeps a company\'s own switches in the same mode', () => {
  assert.deepEqual(firstRunSecurity(undefined, 'trust'), securityDefaults('trust'));
  assert.deepEqual(firstRunSecurity(undefined, 'secure'), securityDefaults('secure'));
  assert.equal(firstRunSecurity({ ...securityDefaults('secure'), commands: 'yes' }, 'secure'), undefined);
  assert.deepEqual(firstRunSecurity(securityDefaults('secure'), 'trust'), securityDefaults('trust'));
});

test('folders and apps typed or picked are cleaned; a list takes an entry once', () => {
  assert.equal(cleanFolder('  C:\\Users\\Ada\\Docs\\ '), 'C:\\Users\\Ada\\Docs');
  assert.equal(cleanFolder('"D:\\Work"'), 'D:\\Work');
  assert.equal(cleanFolder('C:\\'), 'C:\\', 'a drive root keeps its slash');
  assert.equal(cleanFolder('/home/ada/'), '/home/ada');
  assert.equal(cleanFolder('\\\\server\\share'), '\\\\server\\share');
  assert.equal(cleanFolder('Docs'), null, 'a relative path is no folder on the PC');
  assert.equal(cleanFolder(''), null);
  assert.equal(cleanApp(' EXCEL.EXE '), 'excel');
  assert.equal(cleanApp('C:\\Program Files\\Google\\chrome.exe'), 'chrome');
  assert.equal(cleanApp('  '), null);
  assert.deepEqual(addTo(['excel'], 'chrome'), ['excel', 'chrome']);
  assert.equal(addTo(['D:\\Work'], 'd:\\work'), null, 'already there');
  assert.equal(addTo(Array.from({ length: 50 }, (_, i) => `a${i}`), 'b'), null, 'full');
});

test('a waiting request offers the to-do\'s answers: once, always the setting, always the place, decline', () => {
  const folder = answerOptions({ capability: 'read', place: { kind: 'folder', value: 'C:\\Users\\Ada\\Taxes\\' } });
  assert.deepEqual(folder.map((option) => option.answer), ['once', 'setting', 'place', 'decline']);
  assert.deepEqual(folder.map((option) => option.label), ['Allow once', 'Always: Reading files', 'Always: Taxes', 'No']);
  assert.equal(folder[2].title, 'C:\\Users\\Ada\\Taxes\\', 'the full place as the tooltip');
  assert.deepEqual(answerOptions({ capability: 'commands' }).map((option) => option.answer), ['once', 'setting', 'decline'], 'no place, no place answer');
  assert.equal(placeName({ kind: 'app', value: 'excel' }), 'excel');
});

test('leaving a text field saves only a change; an emptied one is removed', () => {
  assert.equal(topicWrite({ text: 'Keep it.' }, ' Keep it.\r\n'), undefined, 'unchanged');
  assert.equal(topicWrite({ text: 'a' }, 'b\r\nc'), 'b\nc', 'LF only');
  assert.equal(topicWrite({ text: 'a' }, '  '), null, 'emptied: the file goes');
  assert.equal(topicWrite({ text: '' }, ' \n'), undefined, 'empty as before');
  // a text with a default: emptied it stays empty (its own empty file), only "Reset to default" (null) brings the default back
  assert.equal(topicWrite({ text: 'Money spent is gone.', hasDefault: true }, ' '), '', 'emptied: an empty text of its own');
  assert.equal(topicWrite({ text: '', hasDefault: true }, ''), undefined, 'still empty: nothing to save');
});

test('the Changes group titles: current and legacy settings by their words, unknown fields by their name', () => {
  assert.deepEqual(
    ['securityMode', 'money', 'security.read', 'topic:secure/general', 'security/secure/general.md', 'forEveryAgent', 'libraryPublish', 'somethingNew'].map(fieldName),
    ['Mode', 'Spending money', 'Reading files', 'When to check with you', 'When to check with you – text (Secure)', 'For every agent', 'Share in the public library', 'Something New'],
  );
});

test('change previews keep the old and new values; text entries can open to before and after', () => {
  assert.equal(changeValues({ from: 'trust', to: 'secure' }), 'Trust AI → Secure');
  assert.equal(changeValues({ from: 'chosen', to: 'all' }), 'Chosen → Everywhere');
  assert.equal(changeValues({ from: 'on', to: 'off' }), 'On → Off');
  assert.equal(changeValues({ from: 'a\nb', to: 'c' }), '"a b" → "c"');
  assert.equal(changeValues({ from: '', to: 'no' }), 'Not set → No');
  assert.equal(opensToTexts({ from: 'yes', to: 'ask' }), false);
  assert.equal(opensToTexts({ from: '', to: 'a new text' }), true);
});

test('change origins distinguish the recorded actor roles without interpreting the name', () => {
  const name = 'settings.json or a linked PC';
  for (const [kind, role] of [['person', 'Person'], ['phone', 'Phone'], ['agent', 'Agent'], ['colleague', 'Colleague']] as const) {
    assert.deepEqual(changeOrigin({ kind, name }), { kind: 'actor', role, name });
  }
});

test('only a team agent gets an agent profile link', () => {
  assert.deepEqual(changeOrigin({ kind: 'agent', id: 'ag_1', name: 'Example agent' }), {
    kind: 'actor', role: 'Agent', name: 'Example agent', href: '#/team/ag_1',
  });
  assert.deepEqual(changeOrigin({ kind: 'agent', id: 'external_1', name: 'An external agent' }), {
    kind: 'actor', role: 'Agent', name: 'An external agent',
  });
  assert.deepEqual(changeOrigin({ kind: 'colleague', id: 'ag_1', name: 'A colleague' }), {
    kind: 'actor', role: 'Colleague', name: 'A colleague',
  });
});

test('unattributed changes show the known source, not when they happened', () => {
  for (const [name, display] of [
    ['settings.json or a linked PC', 'Direct file edit or a linked PC'],
    ['An edit of the file (an agent, an editor or a script)', 'Direct file edit'],
    ['A command on this PC (wf or a script, no agent named)', 'Command on this PC (no agent named)'],
    ['A linked PC', 'A linked PC'],
    ['While Autark was not running', 'Unknown'],
    ['  ', 'Unknown'],
  ]) {
    assert.deepEqual(changeOrigin({ kind: 'other', name }), { kind: 'source', name: display });
  }
});

test('Who uses this PC (02.12.2026): two choices, a hint per value, labels in the log', () => {
  assert.deepEqual(switchChoices('pcUse').map((choice) => [choice.value, choice.label]), [['shared', 'You too'], ['team', 'Only the team']]);
  assert.equal(choiceLabel('pcUse', 'team'), 'Only the team');
  assert.equal(switchHint('trust', 'pcUse', 'shared'), PC_USE_HINT.shared);
  assert.equal(switchHint('secure', 'pcUse', 'team'), PC_USE_HINT.team);
  assert.notEqual(PC_USE_HINT.shared, PC_USE_HINT.team);
  assert.match(PC_USE_HINT.shared, /your files, apps and windows as yours/);
  assert.match(PC_USE_HINT.team, /the team's own machine/);
  assert.equal(fieldName('pcUse'), 'Who uses this PC');
  assert.equal(changeValues({ from: 'shared', to: 'team' }), 'You too → Only the team');
});

test('2.1.83: a CEO\'s device shows each member\'s PC by its row – the row\'s mode and switches, the rest its mode\'s defaults, pcUse never sent', () => {
  const device = (id: string, more: Partial<Device>): Device => ({ id, name: id, kind: 'pc', role: 'node', fingerprint: id, addresses: [], caps: {}, status: 'online', self: false, ...more } as Device);
  const list = [
    device('own', { self: true, member: true }), device('lukas', { member: true }), device('ceo', {}),
    device('phone', { kind: 'phone', member: true } as Partial<Device>), device('gone', { member: true, status: 'revoked' }),
  ];
  assert.deepEqual(memberPcs(list).map((pc) => pc.id), ['lukas'], 'only another member\'s PC that is still in the list');
  assert.equal(rowSection({}), undefined, 'a PC that has not said its mode yet shows no guess');
  assert.equal(rowSection({ security: { mode: 'odd' } as never }), undefined);
  const shown = rowSection({ security: { mode: 'secure', commands: 'yes' } })!;
  assert.deepEqual(shown, { ...securityDefaults('secure'), commands: 'yes' });
  const sent = rowChange({ ...shown, pcUse: 'team' }, { web: 'chosen' });
  assert.equal('pcUse' in sent, false, 'who uses the PC stays that PC\'s own');
  assert.deepEqual(sent, { ...securityDefaults('secure'), commands: 'yes', web: 'chosen' }, 'the whole section with the change');
});