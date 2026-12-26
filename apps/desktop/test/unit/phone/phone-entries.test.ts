// How the list behind phone.shortcuts is read, over ADB and through the Autark app, and how one of its entries starts: the answers here have
// the shape Android 14 and 17 print, with made-up apps. What the tool makes of the list: shortcuts.test.ts.
// Owns: these assertions. Never: a real adb or phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { answered, isCall, LIST, listOf, openShortcuts, ownIntent, parseApps, parsePages, parseShortcuts, readIntent, startError, startOf } from '../../../src/runtime/phone/adb-shortcuts.ts';
import { AdbOpen } from '../../../src/runtime/phone/adb-open.ts';
import { AppPhones } from '../../../src/runtime/phone/app-driver.ts';
import type { PhoneEntries, PhoneEntry, PhoneOpenTarget, PhoneState } from '../../../src/runtime/phone/driver.ts';
import { mergedPhones } from '../../../src/runtime/phone/drivers.ts';
import { CUT_KEPT_MS, entriesOf, ENTRIES_KEPT_MS, entryMemory, joinEntries, openedOf, readBoth } from '../../../src/runtime/phone/entries.ts';
import { NEEDS_SHORTCUTS_APP } from '../../../src/runtime/phone/old-app.ts';
import { SETTINGS_PAGES } from '../../../src/runtime/phone/settings-pages.ts';
import type { PhoneUseRequest } from '../../../src/shared/api/methods-phone.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { recordingBus } from '../devices/fakes.ts';
import { fakeAdb, out, utf8, type Answer } from './fakes.ts';

const S = '192.168.1.20:37099';
const APP = 'dev_phone0000001';
const CHAT = 'org.example.chat';
const SETTINGS = 'com.android.settings';
const BLUETOOTH = 'android.settings.BLUETOOTH_SETTINGS';
const NOTIFY = 'android.settings.APP_NOTIFICATION_SETTINGS';
const DETAILS = 'android.settings.APPLICATION_DETAILS_SETTINGS';

/** One answer of `query-activities --brief`. */
const brief = (...components: string[]) => [`${components.length} activities found:`, ...components.flatMap((component, n) => [`  Activity #${n}:`, '    priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=false', `    ${component}`])].join('\n');
/** One answer of `query-activities` in full, as the grep leaves it. */
const activity = (name: string, { pkg = SETTINGS, exported = true, permission = '' } = {}) => ['  ActivityInfo:', `    name=${name}`, `    packageName=${pkg}`, ...(permission ? [`    permission=${permission}`] : []), `    enabled=true exported=${exported} directBootAware=false`, '  ApplicationInfo:', '    name=android.app.Application', `    packageName=${pkg}`, '    enabled=true minSdkVersion=35'].join('\n');
const shortcut = (id: string, label: string, intent: string, flags = 'Man') => [`    ShortcutInfo {id=${id}, flags=0x20 [${flags}], packageName=${CHAT},`, `      shortLabel=${label}, resId=0[null]`, '      longLabel=null, resId=0[null]', `      intents=[${intent}]`].join('\n');
const starts = (words: string) => `Intent { ${words} }/null`;

const APPS = brief(`${CHAT}/.Main`, 'org.example.tools/org.example.tools.Ruler', 'org.example.tools/org.example.tools.Torch');
/** What this phone answers to each question about an activity it knows. */
const PAGES: Record<string, string> = {
  [BLUETOOTH]: activity('com.android.settings.Bluetooth'), [NOTIFY]: activity('com.android.settings.AppNotify'), [`${DETAILS} data`]: activity('com.android.settings.AppInfo'),
  // Where the shortcuts lead. Android lets adb start neither an app's closed activity nor one that asks for a permission.
  [`${CHAT}/.Compose`]: activity(`${CHAT}.Compose`, { pkg: CHAT }), [`${CHAT}/.Inbox`]: activity(`${CHAT}.Inbox`, { pkg: CHAT }),
  [`${CHAT}/.NewTab`]: activity(`${CHAT}.NewTab`, { pkg: CHAT, exported: false }), [`${CHAT}/.Guarded`]: activity(`${CHAT}.Guarded`, { pkg: CHAT, permission: 'org.example.chat.OWN' }),
};
const NOTHING = 'No activities found';
const pagesFor = (line: string, pages = PAGES): string => [...line.matchAll(/echo '@ ([^']+)'/g)].map(([, asked]) => `@ ${asked}\n${pages[asked] ?? NOTHING}`).join('\n');
const SHORTCUTS = [
  `@ ${CHAT}`,
  shortcut('new_chat', 'New chat', starts(`act=android.intent.action.VIEW cat=[a.b.C] cmp=${CHAT}/.Compose`)),
  shortcut('back', 'Back stack', `${starts(`act=x cmp=${CHAT}/.Main`)}, ${starts(`act=android.intent.action.VIEW cmp=${CHAT}/.Inbox`)}`),
  // A name may have several lines, whatever they say.
  shortcut('lines', `Plan\n    ShortcutInfo {id=made_up, flags=0x20 [Man]\n      intents=[${starts(`act=x cmp=${CHAT}/.Compose`)}]\n  of today`, starts(`act=x cmp=${CHAT}/.Inbox`)),
  shortcut('off', 'Switched off', starts(`act=x cmp=${CHAT}/.Compose`), 'DisMan'),
  shortcut('data', 'With data', starts(`act=android.intent.action.VIEW dat=chat:/... cmp=${CHAT}/.Compose`)),
  shortcut('extras', 'With extras', starts(`act=x cmp=${CHAT}/.Compose (has extras)`)),
  shortcut('mia', 'Mia', starts(`act=android.intent.action.CALL cmp=${CHAT}/.Out`)),
  shortcut('mia2', 'Mia', starts(`act=x cmp=${CHAT}/.VideoCallActivity`)),
  shortcut('away', 'Elsewhere', starts('act=x cmp=org.example.other/.Main')),
  shortcut('closed', 'New tab', starts(`act=x cmp=${CHAT}/.NewTab`)),
  shortcut('guarded', 'Guarded', starts(`act=x cmp=${CHAT}/.Guarded`)),
  'Success',
].join('\n');

/** A phone that answers the three questions of the list; `more` answers first. */
const LISTING = (more: Answer = () => undefined): Answer => (args) => {
  const line = args.join(' ');
  return more(args) ?? (line.includes(`get-shortcuts ${CHAT}`) ? out(SHORTCUTS) : line.includes('get-shortcuts org.example.tools') ? out('@ org.example.tools\nSuccess') : line.includes('echo \'@ ') ? out(pagesFor(line)) : line.includes('category.LAUNCHER') && line.includes('query-activities') ? out(APPS) : undefined);
};

test('the answers over ADB: every icon, the settings pages any app may open, and shortcuts that stay in their app and call nobody', () => {
  assert.deepEqual(parseApps(APPS), [{ package: CHAT, activity: `${CHAT}.Main` }, { package: 'org.example.tools', activity: 'org.example.tools.Ruler' }, { package: 'org.example.tools', activity: 'org.example.tools.Torch' }]);
  assert.deepEqual(parseApps('No activities found\r\n'), []);
  const page = (...answers: string[]) => parsePages([`@ ${BLUETOOTH}`, ...answers].join('\n')).map((item) => `${item.package}/${item.activity}`);
  assert.deepEqual(page(activity('x.Hidden', { exported: false }), activity('x.Guarded', { permission: 'android.permission.WRITE_SECURE_SETTINGS' })), [], 'adb may start these, an app may not');
  const guarded = [`@ ${BLUETOOTH}`, activity('x.Hidden', { exported: false }), activity('x.Guarded', { permission: 'android.permission.GRANT_RUNTIME_PERMISSIONS' })].join('\n');
  assert.deepEqual(parsePages(guarded, new Set([BLUETOOTH])).map((item) => item.activity), ['x.Guarded'], 'one the catalogue names opens over ADB; a hidden one never');
  assert.deepEqual(page(activity('org.example.Page', { pkg: 'org.example.other' }), activity('a.Page')), [`${SETTINGS}/a.Page`], 'the settings\' own comes first');
  const shortcuts = parseShortcuts(SHORTCUTS);
  assert.deepEqual(shortcuts.slice(0, 2), [
    { package: CHAT, id: 'new_chat', label: 'New chat', target: `${CHAT}/.Compose`, start: ['-a', '\'android.intent.action.VIEW\'', '-c', '\'a.b.C\'', '-n', `'${CHAT}/.Compose'`] },
    { package: CHAT, id: 'back', label: 'Back stack', target: `${CHAT}/.Inbox`, start: ['-a', '\'android.intent.action.VIEW\'', '-n', `'${CHAT}/.Inbox'`] },
  ]);
  assert.deepEqual(shortcuts.map((item) => item.id), ['new_chat', 'back', 'lines', 'closed', 'guarded'], 'those the phone itself lists, without one that is switched off');
  assert.deepEqual([shortcuts[2].label, shortcuts[2].target], ['Plan', `${CHAT}/.Inbox`], 'a name of several lines shows its first');
  assert.deepEqual(openShortcuts(shortcuts, pagesFor(LIST.targets(shortcuts).join('\n'))).map((item) => item.id), ['new_chat', 'back', 'lines'], 'Android refuses adb the other two');
  assert.deepEqual(['CallActivity', 'startVideoCall', 'android.intent.action.CALL', 'Mia anrufen', 'Llamar a Mia'].map(isCall), [true, true, true, true, true]);
  assert.deepEqual(['Recent calls', 'android.intent.action.DIAL', 'Recall', 'Callisto', 'New chat'].map(isCall), [false, false, false, false, false]);
});

test('a shortcut\'s intent is taken only inside its own app, without a call and without its own flags', () => {
  const uri = (more: string, data = '') => `intent:${data}#Intent;${more}end`;
  const own = `component=${CHAT}/.Compose;`;
  assert.equal(ownIntent(uri(`action=x;launchFlags=0x10000000;${own}S.to=notes;`), CHAT), uri(`action=x;${own}S.to=notes;`));
  for (const bad of [
    uri('action=x;component=org.example.other/.Main;'), uri('action=x;'), uri(`action=android.intent.action.CALL;${own}`), uri(`action=x;scheme=tel;${own}`, '123'),
    uri(`action=x;component=${CHAT}/.VoiceCall;`), uri(`action=x;${own}S.kind=video%20call;`), uri(`action=x;${own}SEL;action=y;`), `intent:#Intent;action=x;${own}`, `https://example.org#Intent;${own}end`, uri(`${own}S.x=${'a'.repeat(4000)};`),
  ]) assert.equal(ownIntent(bad, CHAT), undefined, bad.slice(0, 90));
  const other = 'component=org.example.other';
  assert.deepEqual(readIntent(uri(`action=x;${other}/.New;`)), { uri: uri(`action=x;${other}/.New;`), package: 'org.example.other' });
  for (const bad of [uri('action=x;'), uri(`action=x;${other}/.VoiceCall;`), uri(`action=x;scheme=tel;${other}/.New;`, '123'), uri('action=x;component=other/.New;'), uri(`action=x;${other};`)]) assert.equal(readIntent(bad), undefined, bad);
});

test('an app\'s shortcut is checked again as it starts: it is that app\'s own, by package and id, and its page is open to others still', async () => {
  const OTHER = 'org.example.other';
  // An app's name for its shortcut is any text, also one of several lines.
  const said = ['Shortcuts: [', `    ShortcutInfo {id=own, flags=0x1 [Dyn], packageName=${OTHER},`, '      shortLabel=a', `@ ${CHAT}`, '    ShortcutInfo {id=own, flags=0x1 [Dyn]', `      intents=[${starts(`act=x cmp=${CHAT}/.Compose`)}]`,
    '    ShortcutInfo {id=own, flags=0x1 [Dyn]', '      z, resId=0[null]', `      intents=[${starts(`act=x cmp=${OTHER}/.Own`)}]`, ']', 'Success'];
  const phone = (own = activity(`${OTHER}.Own`, { pkg: OTHER }), filters = true) => async (command: string): Promise<string> => {
    if (!command.includes('get-shortcuts')) return pagesFor(command, { ...PAGES, [`${OTHER}/.Own`]: own });
    assert.match(command, /\| grep -E '\^ \*\(ShortcutInfo/, 'the same lines as for the list');
    return [`@ ${OTHER}`, ...said.filter((line) => !filters || /^ *(ShortcutInfo \{|shortLabel=|longLabel=|disabledMessage=|intents=|Success|Unknown command)|, resId=-?[0-9]+\[/.test(line))].join('\n');
  };
  const entry: PhoneEntry = { kind: 'shortcut', package: OTHER, id: 'own' };
  assert.deepEqual(await startOf(entry, phone()), { command: `am start -a 'x' -n '${OTHER}/.Own' 2>&1 || true`, package: OTHER });
  await assert.rejects(startOf(entry, phone(undefined, false)), { code: 'not_found' }, 'one of another package is not it, whatever its id');
  // The same with the intent the Autark app read: the list is kept for a while, and the app may have been updated since.
  const kept: PhoneEntry = { ...entry, intent: `intent:#Intent;action=x;component=${OTHER}/.Own;S.to=notes;end` };
  assert.deepEqual(await startOf(kept, phone()), { command: `am start '${kept.intent}' 2>&1 || true`, package: OTHER });
  for (const closed of [NOTHING, activity(`${OTHER}.Own`, { pkg: OTHER, exported: false }), activity(`${OTHER}.Own`, { pkg: OTHER, permission: 'a.b.OWN' })]) {
    for (const item of [entry, kept]) await assert.rejects(startOf(item, phone(closed)), { code: 'not_found' });
    await assert.rejects(startOf(kept, phone(closed), 7), { code: 'not_found' });
  }
  assert.ok('refused' in await startOf(entry, phone(NOTHING), 7));
  for (const item of [entry, kept]) await assert.rejects(startOf(item, phone('')), { code: 'unavailable' }, 'a phone that does not answer has not said that it is gone');
});

test('names and ids over ADB are cut like the Autark app\'s own answer', () => {
  const item = (id: string, name: string) => ({ package: CHAT, id, label: name, target: `${CHAT}/.Main`, start: [] });
  const { shortcuts } = listOf([], '', [item('long', `New\t chat ${'x'.repeat(500)}`), item('blank', '  '), item('z'.repeat(200), ''), item('y'.repeat(301), 'Endless'), item('a\tb', 'Control')]);
  const unnamed = { package: CHAT, id: 'z'.repeat(200), label: 'z'.repeat(120) };
  assert.deepEqual(shortcuts, [{ package: CHAT, id: 'long', label: `New chat ${'x'.repeat(111)}` }, { package: CHAT, id: 'blank', label: 'blank' }, unnamed]);
  assert.deepEqual(entriesOf({ shortcuts: [{ package: CHAT, id: unnamed.id, label: '', intent: `intent:#Intent;component=${CHAT}/.Main;end` }] }).shortcuts.map((one) => one.label), [unnamed.label], 'and its own answer too');
});

test('over ADB the phone is asked for all three and nothing is started; shortcuts that could not be read leave the rest', async () => {
  const { phone, calls } = fakeAdb([LISTING()]);
  const entries = await phone.entries(S);
  assert.deepEqual(entries.settings.map(({ action, app }) => [action, app]).sort(), [[NOTIFY, 'needs'], [DETAILS, 'needs'], [BLUETOOTH, undefined]].sort());
  assert.deepEqual(entries.shortcuts, [{ package: CHAT, id: 'new_chat', label: 'New chat' }, { package: CHAT, id: 'back', label: 'Back stack' }, { package: CHAT, id: 'lines', label: 'Plan' }]);
  assert.equal(entries.apps.length, 3);
  assert.equal(entries.cut, undefined);
  assert.ok(calls.every((args) => !/am start|input |monkey|statusbar/.test(args.join(' '))), 'it only reads');
  const asked = calls.flatMap((args) => [...args.join(' ').matchAll(/echo '@ ([^']+)'/g)].map(([, one]) => one));
  assert.deepEqual(asked.filter((one) => !one.endsWith(' data') && !one.includes('/')).sort(), SETTINGS_PAGES.map((page) => page.action).sort(), 'several shells share the pages, and each is asked for once');
  assert.deepEqual(asked.filter((one) => one.includes('/')).sort(), ['Compose', 'Guarded', 'Inbox', 'NewTab'].map((name) => `${CHAT}/.${name}`), 'and so is each place a shortcut leads to');
  const broken = fakeAdb([LISTING((args) => { if (args.join(' ').includes('get-shortcuts')) throw new WorkforceError('unavailable', 'too slow'); return undefined; })]);
  const rest = await broken.phone.entries(S);
  assert.deepEqual([rest.shortcuts, rest.cut, rest.apps.length], [[], true, 3]);
});

test('over ADB a question the phone left without an answer is a hole in the list, and nothing there is an answer', async () => {
  const cut = async (silent: string) => (await fakeAdb([LISTING((args) => (args.join(' ').includes(silent) ? out('') : undefined))]).phone.entries(S)).cut;
  for (const silent of ['category.LAUNCHER', `-a '${BLUETOOTH}'`, 'get-shortcuts org.example.tools', `-n '${CHAT}/.Compose'`]) assert.equal(await cut(silent), true, silent);
  assert.equal(await cut('never asked'), undefined);
  const pages = LIST.targets([{ target: `${CHAT}/.Compose` }, { target: `${CHAT}/.Gone` }]);
  assert.equal(answered(pages, pagesFor(pages.join('\n'))), true);
  assert.equal(answered(pages, `@ ${CHAT}/.Compose\n@ ${CHAT}/.Gone\n${NOTHING}`), false, 'one of two');
  const shortcuts = LIST.shortcuts([{ package: CHAT, activity: 'a.B' }]);
  assert.deepEqual(['Success', 'Unknown command: get-shortcuts', ''].map((said) => answered(shortcuts, `@ ${CHAT}\n${said}`)), [true, true, false], 'before Android 11 there are none to ask for');
});

test('the commands run in a real shell: what they filter is what the list needs, and a start keeps its words whole', { skip: process.platform === 'win32' ? 'needs a POSIX sh' : false }, async () => {
  // Android's `cmd` and `am` as functions of that shell; `am` says each argument it got.
  const phone = [
    'cmd() {', '  case "$1 $2 $*" in',
    `    *category.LAUNCHER*) printf '%s\\n' '${APPS}' ;;`,
    `    *category.SECONDARY_HOME*) printf '%s\\n' '${brief('com.android.internal/.Plain', 'org.example.home/.Second')}' ;;`,
    '    *category.HOME*) printf \'priority=0\\norg.example.home/.Launcher\\n\' ;;',
    `    *"-a ${BLUETOOTH} -c"*) printf '%s\\n' 'Activity #0:' '${activity('com.android.settings.Bluetooth')}' '    noise=1' ;;`,
    `    *"-n ${CHAT}/.Compose"*) printf '%s\\n' 'Activity #0:' '${activity(`${CHAT}.Compose`, { pkg: CHAT })}' ;;`,
    `    *"-n ${CHAT}/.NewTab"*) printf '%s\\n' 'Activity #0:' '${activity(`${CHAT}.NewTab`, { pkg: CHAT, exported: false })}' ;;`,
    '    *query-activities*) echo \'No activities found\' ;;',
    `    *"get-shortcuts ${CHAT}"*) printf '%s\\n' 'Shortcuts: [' '${SHORTCUTS.split('\n').slice(1, -1).join('\n')}' ']' 'Success' ;;`,
    '    *get-shortcuts*) echo Success ;;', '  esac', '}', 'getprop() { [ "$1" = ro.build.version.sdk ] && echo 35; }',
    'am() { for word in "$@"; do printf \'[%s]\' "$word"; done; echo; }',
  ].join('\n');
  const run = async (command: string): Promise<string> => {
    const { stdout, stderr } = spawnSync('sh', { input: `${phone}\n{ ${command}\n} </dev/null\nexit\n`, encoding: 'utf8', timeout: 30_000 });
    assert.equal(stderr, '', command.slice(0, 200));
    return stdout;
  };
  const all = async (commands: string[]) => (await Promise.all(commands.map(run))).join('\n');
  const apps = parseApps(await run(LIST.apps));
  const said = async (commands: string[]) => { const told = await all(commands); assert.ok(answered(commands, told), 'each question has its answer'); return told; };
  const shortcuts = parseShortcuts(await said(LIST.shortcuts(apps)));
  const list = listOf(apps, await said(LIST.settings()), openShortcuts(shortcuts, await said(LIST.targets(shortcuts))));
  assert.equal(list.apps.length, 3);
  assert.deepEqual(list.settings, [{ action: BLUETOOTH, package: SETTINGS, activity: 'com.android.settings.Bluetooth' }]);
  assert.deepEqual([shortcuts, list.shortcuts].map((items) => items.map((item) => item.id)), [['new_chat', 'back', 'lines', 'closed', 'guarded'], ['new_chat']]);
  const words = async (entry: PhoneEntry): Promise<string> => { const start = await startOf(entry, run, 7); assert.ok('command' in start, JSON.stringify(start)); return (await run(start.command)).trim(); };
  const own = '[start][--display][7][-f][0x18800000]';
  assert.equal(await words({ kind: 'place', place: 'home' }), `${own}[-a][android.intent.action.MAIN][-c][android.intent.category.SECONDARY_HOME][-n][org.example.home/org.example.home.Second]`);
  assert.equal(await words({ kind: 'settings', action: BLUETOOTH, page: SETTINGS }), `${own}[-a][${BLUETOOTH}][-n][${SETTINGS}/com.android.settings.Bluetooth]`);
  const intent = `intent:#Intent;action=x;component=${CHAT}/.Compose;S.to=it's $(id) "a" ;end`;
  assert.equal(await words({ kind: 'shortcut', package: CHAT, id: 'data', intent }), `${own}[${intent}]`, 'an app\'s own words are never read as a command');
});

test('over ADB an entry starts with one command, on the person\'s screen or on the second one', async () => {
  const command = async (entry: PhoneEntry, display?: number): Promise<string> => {
    const { phone, calls } = fakeAdb([LISTING((args) => {
      const line = args.join(' ');
      if (line.includes('category.SECONDARY_HOME') && !line.includes('am start')) return out([brief('org.example.home/.Launcher').split('\n').at(-1), '@ ', brief('com.android.internal/.Plain', 'org.example.home/.Second'), '@ ', '35'].join('\n'));
      return line.includes('am start') ? out('Starting: Intent { }') : undefined;
    })]);
    const started = await phone.startEntry(S, entry, undefined, display);
    assert.ok('package' in started, JSON.stringify(started));
    return calls.map((args) => args.join(' ')).filter((line) => /am start|input |statusbar/.test(line)).map((line) => line.replace(/^.* shell /, '').replace(' 2>&1 || true', '')).join(' + ');
  };
  const own = '--display 7 -f 0x18800000';
  const main = '-a android.intent.action.MAIN';
  assert.equal(await command({ kind: 'app', package: 'org.example.tools', activity: 'org.example.tools.Torch' }), `am start ${main} -c android.intent.category.LAUNCHER -n 'org.example.tools/org.example.tools.Torch'`);
  assert.equal(await command({ kind: 'settings', action: BLUETOOTH, page: SETTINGS }), `am start -f 0x10008000 -a '${BLUETOOTH}' -n '${SETTINGS}/com.android.settings.Bluetooth'`);
  assert.equal(await command({ kind: 'settings', action: BLUETOOTH, page: SETTINGS }, 7), `am start ${own} -a '${BLUETOOTH}' -n '${SETTINGS}/com.android.settings.Bluetooth'`);
  assert.equal(await command({ kind: 'settings', action: DETAILS, page: SETTINGS, package: CHAT }, 7), `am start ${own} -a '${DETAILS}' -d 'package:${CHAT}' -n '${SETTINGS}/com.android.settings.AppInfo'`, 'the app as the page\'s data');
  assert.equal(await command({ kind: 'settings', action: NOTIFY, page: SETTINGS, package: CHAT }, 7), `am start ${own} -a '${NOTIFY}' --es android.provider.extra.APP_PACKAGE '${CHAT}' --es android.intent.extra.PACKAGE_NAME '${CHAT}' -n '${SETTINGS}/com.android.settings.AppNotify'`, 'this one takes it by name');
  assert.equal(await command({ kind: 'shortcut', package: CHAT, id: 'new_chat' }, 7), `am start ${own} -a 'android.intent.action.VIEW' -c 'a.b.C' -n '${CHAT}/.Compose'`);
  const intent = `intent:#Intent;action=x;component=${CHAT}/.Compose;S.to=notes;end`;
  assert.equal(await command({ kind: 'shortcut', package: CHAT, id: 'data', intent }, 7), `am start ${own} '${intent}'`, 'with what the Autark app read');
  assert.equal(await command({ kind: 'place', place: 'home' }), 'input keyevent KEYCODE_HOME');
  assert.equal(await command({ kind: 'place', place: 'home' }, 7), `am start ${own} ${main} -c android.intent.category.SECONDARY_HOME -n 'org.example.home/org.example.home.Second'`, 'the phone\'s own home screen, not Android\'s bare one');
  assert.equal(await command({ kind: 'place', place: 'quick_settings' }), 'cmd statusbar expand-settings');
});

test('what does not go says so: no second home, a shortcut told too little about, one that is gone, a start Android refused', async () => {
  const none = async () => '';
  assert.match((await startOf({ kind: 'place', place: 'home' }, async () => `${APPS}\n@ \n${brief('com.android.internal/.Plain')}`, 7) as { refused: string }).refused, /no version for a second screen/);
  const homeOn = async (sdk: string) => startOf({ kind: 'place', place: 'home' }, async () => `priority=0\norg.example.home/.Launcher\n@ \n${brief('org.example.home/.Second')}\n@ \n${sdk}\n`, 7);
  for (const sdk of ['34', '']) assert.match((await homeOn(sdk) as { refused: string }).refused, /comes up in front of the person/, `SDK "${sdk}"`);
  assert.equal((await homeOn('36') as { package: string }).package, 'org.example.home');
  assert.match((await startOf({ kind: 'place', place: 'notifications' }, none, 7) as { refused: string }).refused, /phone's own screen/);
  assert.match((await startOf({ kind: 'shortcut', package: CHAT, id: 'data' }, async () => SHORTCUTS, 7) as { refused: string }).refused, /too little/);
  await assert.rejects(startOf({ kind: 'shortcut', package: CHAT, id: 'gone' }, async () => SHORTCUTS), /no longer offers/);
  await assert.rejects(startOf({ kind: 'settings', action: BLUETOOTH, page: SETTINGS }, async (command) => pagesFor(command, {})), /has no settings page/);
  await assert.rejects(startOf({ kind: 'settings', action: BLUETOOTH, page: SETTINGS }, none), { code: 'unavailable' }, 'no answer is not a no');
  assert.equal(startError('Starting: Intent { act=x }\nWarning: Activity not started, its current task has been brought to the front'), undefined);
  assert.equal(startError('Starting: Intent { }\nError type 3\nError: Activity class {a/b} does not exist.'), 'Error: Activity class {a/b} does not exist.');
  assert.equal(startError(`Starting: Intent { act=x cmp=${CHAT}/.NewTab }\r\n\r\nException occurred while executing 'start':\r\njava.lang.SecurityException: Permission Denial: starting Intent { act=x cmp=${CHAT}/.NewTab } from null (pid=1, uid=2000) not exported from uid 10146\r\n\tat a.b.C(D.java:1)`),
    'java.lang.SecurityException: Permission Denial: starting it from null (pid=1, uid=2000) not exported from uid 10146', 'the reason, not the line that announces it');
  assert.equal(startError('Exception occurred while executing \'start\':'), 'Exception occurred while executing \'start\':');
  const denied = fakeAdb([LISTING((args) => (args.join(' ').includes('am start') ? out('java.lang.SecurityException: Permission Denial') : undefined))]);
  await assert.rejects(denied.phone.open(S, { shortcut: { kind: 'settings', action: BLUETOOTH, page: SETTINGS } }), /Android did not open it/);
  assert.match((await denied.phone.startEntry(S, { kind: 'settings', action: BLUETOOTH, page: SETTINGS }, undefined, 7) as { refused: string }).refused, /did not start it on a second screen/);
});

test('over ADB the answer names what is in front when a page closed itself; one that comes up a moment later is there', async () => {
  const start = async (shortcut: PhoneEntry, fronts: Array<Partial<PhoneState>>) => {
    let look = 0;
    const waits: number[] = [];
    const said = (text: string) => ({ code: 0, stdout: utf8(text), stderr: '' });
    const opener = new AdbOpen({
      pick: async () => S, admit: () => {}, run: async (_args, options) => { const line = options?.stdin ?? ''; return said(line.includes(`get-shortcuts ${CHAT}`) ? SHORTCUTS : pagesFor(line)); }, input: async () => said('Starting: Intent { }'),
      state: async () => ({ serial: S, interactive: true, locked: false, biometric: false, ...fronts[Math.min(look++, fronts.length - 1)] }), wait: async (ms) => { waits.push(ms); }, cut: async () => {},
    });
    return { answer: await opener.open(S, { shortcut }), waits: waits.length };
  };
  const opened = (...fronts: Array<Partial<PhoneState>>) => start({ kind: 'settings', action: BLUETOOTH, page: SETTINGS }, fronts);
  const home = { front: { pkg: 'org.example.home' } };
  const page = { front: { pkg: SETTINGS } };
  assert.deepEqual(await opened(home, page), { answer: SETTINGS, waits: 2 });
  assert.deepEqual(await opened(home, home, home, page), { answer: SETTINGS, waits: 4 }, 'a page that comes up late gets its whole time too');
  const instead = { opened: SETTINGS, front: 'org.example.home' };
  assert.deepEqual(await opened(home), { answer: instead, waits: 2 });
  assert.deepEqual(await opened(home, page, home), { answer: instead, waits: 2 }, 'it came up and closed itself');
  assert.deepEqual(await opened(home, home, home, page, page, home), { answer: instead, waits: 4 });
  assert.deepEqual(await start({ kind: 'app', package: SETTINGS, activity: 'a.B' }, [home, page]), { answer: SETTINGS, waits: 0 }, 'an app does not close itself');
  assert.deepEqual(await opened({ locked: true }), { answer: { opened: SETTINGS, behind: true }, waits: 0 });
  // Between two windows a phone names none for a moment.
  const none = {};
  const unknown = { opened: SETTINGS, stateUnknown: true };
  assert.deepEqual(await opened(home, none, page), { answer: SETTINGS, waits: 3 });
  assert.deepEqual(await opened(home, page, none, home), { answer: instead, waits: 2 }, 'it closed itself while no app was named');
  assert.deepEqual(await opened(home, page, none, page), { answer: SETTINGS, waits: 3 });
  assert.deepEqual(await opened(home, page, none), { answer: unknown, waits: 3 }, 'not proven to stay');
  assert.deepEqual(await opened(none), { answer: unknown, waits: 2 }, 'a phone that never says what is in front');
  assert.deepEqual(await opened(none, page), { answer: unknown, waits: 2 }, 'no app was named before the start: it may have been this one, with another page');
  assert.deepEqual(await start({ kind: 'shortcut', package: CHAT, id: 'new_chat' }, [none, { front: { pkg: CHAT } }]), { answer: { opened: CHAT, stateUnknown: true }, waits: 0 });
  assert.deepEqual(await start({ kind: 'app', package: SETTINGS, activity: 'a.B' }, [none, page]), { answer: SETTINGS, waits: 0 }, 'of an app no more is asked than that it is in front');
  // The app was in front already, and ADB names no more than the app: the page from before looks the same as the new one.
  assert.deepEqual(await opened(page, page, home, page), { answer: unknown, waits: 4 }, 'it came up and closed itself, and the page from before shows again');
  assert.deepEqual(await start({ kind: 'shortcut', package: CHAT, id: 'new_chat' }, [{ front: { pkg: CHAT } }]), { answer: { opened: CHAT, stateUnknown: true }, waits: 0 });
  assert.deepEqual(await start({ kind: 'app', package: SETTINGS, activity: 'a.B' }, [page]), { answer: SETTINGS, waits: 0 }, 'the app itself is what was asked for');
  assert.deepEqual(await opened({ ...page, locked: true }), { answer: { opened: SETTINGS, behind: true }, waits: 0 });
  assert.deepEqual(await opened(page, home), { answer: instead, waits: 2 }, 'the app is gone');
});

test('over ADB a run that is stopped right after the start ends there, without a word about the screen', async () => {
  const run = new AbortController();
  const { phone } = fakeAdb([LISTING((args) => {
    if (!args.join(' ').includes('am start')) return undefined;
    run.abort(new WorkforceError('cancelled', 'Stopped.'));
    return out('Starting: Intent { }');
  })]);
  await assert.rejects(phone.open(S, { shortcut: { kind: 'settings', action: BLUETOOTH, page: SETTINGS } }, { signal: run.signal }), { code: 'cancelled' });
});

test('the Autark app\'s answer to an open: what it says about the screen reaches the tool', () => {
  assert.equal(openedOf({ opened: SETTINGS, stateUnknown: false, biometric: false }, 'x'), SETTINGS);
  assert.deepEqual(openedOf({ opened: SETTINGS, stateUnknown: true, biometric: false }, 'x'), { opened: SETTINGS, stateUnknown: true }, 'Settings before, Settings again after');
  assert.deepEqual(openedOf({ opened: SETTINGS, front: 'org.example.home' }, 'x'), { opened: SETTINGS, front: 'org.example.home' });
});

const ANSWER = {
  apps: [{ package: CHAT, activity: `${CHAT}.Main`, label: '  Parrot\n Chat ' }, { package: 'x; reboot', activity: 'a.B' }, null, 'x'],
  settings: [{ action: BLUETOOTH, package: SETTINGS, activity: 'a.B', label: 'Bluetooth' }, { action: 'org.example.NOT_ASKED', package: SETTINGS }, { action: NOTIFY, package: SETTINGS, app: 'needs' }],
  shortcuts: [
    { package: CHAT, id: 'new_chat', label: 'New chat', intent: `intent:#Intent;action=x;component=${CHAT}/.Compose;end` }, { package: CHAT, id: 'long', label: 'Long' },
    { package: CHAT, id: 'mia', label: 'Mia', intent: `intent:tel:1#Intent;action=android.intent.action.CALL;component=${CHAT}/.Out;end` }, { package: CHAT, id: 'a\nb', label: 'Bad id' },
    { package: CHAT, id: 'person', label: 'New person', intent: 'intent:#Intent;action=x;component=org.example.people/.New;end' }, { package: CHAT, id: 'where', label: 'Anywhere', intent: 'intent:#Intent;action=x;end' },
    { package: CHAT, id: 'ring', label: 'Mia', intent: 'intent:#Intent;action=x;component=org.example.people/.VoiceCall;end' },
  ],
  cut: true,
};
const READ: PhoneEntries = {
  apps: [{ package: CHAT, activity: `${CHAT}.Main`, label: 'Parrot Chat' }],
  settings: [{ action: BLUETOOTH, package: SETTINGS, activity: 'a.B', label: 'Bluetooth' }, { action: NOTIFY, package: SETTINGS, app: 'needs' }],
  shortcuts: [{ package: CHAT, id: 'new_chat', label: 'New chat', intent: `intent:#Intent;action=x;component=${CHAT}/.Compose;end` }, { package: CHAT, id: 'person', label: 'New person', opens: 'org.example.people' }],
  cut: true,
};
/** The same from a phone that answered everything. */
const WHOLE: PhoneEntries = { apps: READ.apps, settings: READ.settings, shortcuts: READ.shortcuts };

test('the Autark app\'s answer: only what has the shape and was asked for; no shortcut that calls or does not say which app it opens, and one into another app without its intent', () => {
  assert.deepEqual(entriesOf(ANSWER), READ);
  for (const nothing of [undefined, null, 'x', { apps: 'x', settings: 3 }]) assert.deepEqual(entriesOf(nothing), { apps: [], settings: [], shortcuts: [] });
});

test('both sides make one list: the app\'s words stand, what only ADB lists says so; one side is enough', async () => {
  const adb: PhoneEntries = { apps: [{ package: CHAT, activity: `${CHAT}.Main` }], settings: [], shortcuts: [{ package: CHAT, id: 'dynamic', label: 'Draft' }] };
  const both = joinEntries(READ, adb);
  assert.deepEqual([both.apps, both.shortcuts.at(-1), both.cut], [READ.apps, { package: CHAT, id: 'dynamic', label: 'Draft', way: 'adb' }, true]);
  const fails = async (): Promise<never> => { throw new WorkforceError('unavailable', 'off'); };
  assert.deepEqual((await readBoth(async () => READ, fails)).apps, READ.apps);
  assert.equal((await readBoth(fails, async () => adb)).shortcuts[0].way, 'adb');
  await assert.rejects(readBoth(fails, async () => undefined), /off/);
});

test('a side that failed or came too late is a hole in the list; ADB holds up a list that is there only for a while', async () => {
  const adb: PhoneEntries = { apps: [], settings: [], shortcuts: [{ package: CHAT, id: 'dynamic', label: 'Draft' }] };
  const app = async () => WHOLE;
  const fails = (code: 'unavailable' | 'cancelled', message = 'off') => async (): Promise<never> => { throw new WorkforceError(code, message); };
  const slow = (ms: number) => () => new Promise<PhoneEntries>((done) => { setTimeout(done, ms, adb); });
  const cut = async (...sides: Parameters<typeof readBoth>) => (await readBoth(...sides)).cut;
  assert.equal(await cut(app, async () => adb), undefined);
  assert.equal(await cut(app, async () => undefined), undefined, 'ADB does not reach this phone: nothing was asked there');
  assert.equal(await cut(app, fails('unavailable')), true);
  assert.equal(await cut(fails('unavailable'), async () => adb), true);
  assert.equal(await cut(fails('unavailable', NEEDS_SHORTCUTS_APP), async () => adb), undefined, 'an app too old for the list says no more when it is asked again');
  assert.deepEqual(await readBoth(app, slow(300), 20), { ...WHOLE, cut: true });
  assert.equal((await readBoth(fails('unavailable'), slow(60), 20)).shortcuts[0].id, 'dynamic', 'alone it gets its whole time');
  await assert.rejects(readBoth(app, fails('cancelled')), { code: 'cancelled' });
});

test('a list is kept for a short while, read again when asked fresh, and two at once read it once', async () => {
  let now = 0;
  let read = 0;
  const list = entryMemory(() => now);
  const ask = (fresh?: boolean, phone = 'a') => list(phone, async () => { read++; return WHOLE; }, fresh);
  assert.deepEqual((await Promise.all([ask(), ask()])).map((entries) => entries.cached), [undefined, undefined]);
  assert.equal(read, 1);
  now = ENTRIES_KEPT_MS - 1;
  assert.equal((await ask()).cached, true);
  await ask(false, 'b');
  assert.equal(read, 2, 'each phone has its own');
  assert.equal((await ask(true)).cached, undefined);
  now += ENTRIES_KEPT_MS;
  assert.equal((await ask()).cached, undefined);
  assert.equal(read, 4);
});

test('a list with a hole is read again sooner, and the list of a phone that is gone does not stay', async () => {
  let now = 0;
  const kept = new Map();
  const list = entryMemory(() => now, kept);
  const ask = async (entries: PhoneEntries, phone = 'a') => (await list(phone, async () => entries)).cached;
  await ask(READ);
  await ask(WHOLE, 'gone');
  now = CUT_KEPT_MS - 1;
  assert.equal(await ask(WHOLE), true, 'long enough to open what it holds');
  now = CUT_KEPT_MS;
  assert.equal(await ask(WHOLE), undefined);
  now = ENTRIES_KEPT_MS;
  assert.equal(await ask(WHOLE), true, 'a whole one stays');
  assert.deepEqual([...kept.keys()], ['a']);
});

const tick = () => new Promise((resolve) => setImmediate(resolve));

/** A phone with the Autark app, and the same phone as this PC's ADB sees it. */
function twoWays() {
  const { bus } = recordingBus();
  const phones = new AppPhones({ bus, devices: () => [{ id: APP, name: 'Pixel 8' } as never] });
  const requests: PhoneUseRequest[] = [];
  bus.on('phoneUse.request', (request) => requests.push(request));
  bus.emit('phoneUse.attached', { deviceId: APP, on: true, model: 'Pixel 8', ready: true });
  const over: Array<[string | undefined, PhoneOpenTarget]> = [];
  let read = 0;
  let answered = 0;
  const adb = {
    available: async () => true, devices: async () => [{ serial: S, state: 'device', model: 'Pixel 8' }],
    entries: async (): Promise<PhoneEntries> => { read++; return { apps: [], settings: [], shortcuts: [{ package: CHAT, id: 'dynamic', label: 'Draft' }] }; },
    open: async (serial: string | undefined, target: PhoneOpenTarget) => { over.push([serial, target]); return CHAT; },
  } as unknown as Parameters<typeof mergedPhones>[0];
  /** Answers the app's next request once it is there; `leaves`: and the phone is away right after. */
  const answer = async (body: { result?: unknown; error?: { code: string; message: string } }, leaves = false) => {
    for (let n = 0; n < 200 && requests.length === answered; n++) await tick();
    const request = requests[answered++];
    assert.ok(request, 'the app was asked');
    bus.emit('phoneUse.reply', { deviceId: APP, id: request.id, ...body });
    if (leaves) bus.emit('phoneUse.attached', { deviceId: APP, on: false });
    return request;
  };
  return { phones, merged: mergedPhones(adb, phones), over, answer, reads: () => read };
}

test('through the Autark app: it is asked for the known pages, opens one entry with nothing beside it, and a place is its key', async () => {
  const { phones, answer } = twoWays();
  const send = async <T>(work: Promise<T>, body: Parameters<typeof answer>[0]) => { work.catch(() => undefined); return { request: await answer(body), told: await work.catch((error: Error) => error.message) }; };
  const list = await send(phones.entries(APP), { result: ANSWER });
  assert.deepEqual([list.request.op, list.request.args], ['shortcuts', { actions: SETTINGS_PAGES.map((page) => page.action) }]);
  assert.deepEqual(list.told, READ);
  const page = await send(phones.open(APP, { shortcut: { kind: 'settings', action: NOTIFY, page: SETTINGS, package: CHAT } }), { result: { opened: SETTINGS } });
  assert.deepEqual([page.request.op, page.request.args, page.told], ['open', { shortcut: { kind: 'settings', action: NOTIFY, package: CHAT } }, SETTINGS]);
  const own = await send(phones.open(APP, { shortcut: { kind: 'shortcut', package: CHAT, id: 'new_chat', intent: 'intent:#Intent;end' } }), { result: { opened: CHAT, front: 'org.example.other' } });
  assert.deepEqual([own.request.args, own.told], [{ shortcut: { kind: 'shortcut', package: CHAT, id: 'new_chat' } }, { opened: CHAT, front: 'org.example.other' }], 'the app starts it by its id');
  const place = async (state: Parameters<typeof answer>[0]) => {
    const opening = phones.open(APP, { shortcut: { kind: 'place', place: 'home' } });
    opening.catch(() => undefined);
    const asked = [await answer({ result: { key: 'home' } }), await answer(state)].map(({ op, args }) => [op, args]);
    assert.deepEqual(asked, [['key', { key: 'home' }], ['state', { aside: false, place: true }]]);
    return opening;
  };
  assert.deepEqual(await place({ result: { interactive: true, locked: false, biometric: false, home: true } }), { opened: 'home' });
  assert.deepEqual(await place({ result: { interactive: true, locked: true, biometric: false } }), { opened: 'home', behind: true }, 'the lock screen still shows');
  assert.deepEqual(await place({ error: { code: 'unavailable', message: 'No answer.' } }), { opened: 'home', stateUnknown: true });
  await assert.rejects(place({ error: { code: 'cancelled', message: 'Cancelled.' } }), { code: 'cancelled' }, 'a stopped run ends there');
  const old = await send(phones.entries(APP), { error: { code: 'bad_request', message: 'Unknown step shortcuts.' } });
  assert.equal(old.told, NEEDS_SHORTCUTS_APP);
  const pressed = phones.open(APP, { shortcut: { kind: 'place', place: 'home' } });
  pressed.catch(() => undefined);
  await answer({ result: { key: 'home' } }, true);
  assert.deepEqual(await pressed, { opened: 'home', stateUnknown: true }, 'the phone is away after the key: it was pressed all the same');
});

test('a phone reached both ways: one list, kept; what only ADB lists opens over ADB, the rest through the app', async () => {
  const { merged, over, answer, reads } = twoWays();
  const reading = merged.entries!(undefined);
  await answer({ result: ANSWER });
  const entries = await reading;
  assert.deepEqual(entries.shortcuts.map(({ id, way }) => [id, way]), [['new_chat', undefined], ['person', undefined], ['dynamic', 'adb']]);
  assert.equal((await merged.entries!(APP)).cached, true, 'the same phone by its name');
  assert.equal(reads(), 1);
  const dynamic: PhoneEntry = { kind: 'shortcut', package: CHAT, id: 'dynamic', way: 'adb' };
  await merged.open(undefined, { shortcut: dynamic });
  assert.deepEqual(over, [[S, { shortcut: dynamic }]]);
  const opening = merged.open(undefined, { shortcut: { kind: 'app', package: 'org.example.tools', activity: 'org.example.tools.Torch' } });
  assert.deepEqual((await answer({ result: { opened: 'org.example.tools' } })).args, { shortcut: { kind: 'app', package: 'org.example.tools', activity: 'org.example.tools.Torch' } });
  assert.equal(await opening, 'org.example.tools');
  assert.equal(over.length, 1);
});

test('an app too old for the list still leaves what ADB lists', async () => {
  const { merged, answer } = twoWays();
  const reading = merged.entries!(APP);
  await answer({ error: { code: 'bad_request', message: 'Unknown step shortcuts.' } });
  assert.deepEqual([(await reading).shortcuts, (await reading).cut], [[{ package: CHAT, id: 'dynamic', label: 'Draft', way: 'adb' }], undefined]);
});
