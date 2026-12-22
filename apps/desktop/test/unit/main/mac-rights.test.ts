// macOS's rights asked for once (22.12.2026, task 2.1.125; src/main/mac-rights/): when Autark's own window shows and when it
// stays away, what each button does, and the commands behind them. The real macOS side was measured on runners (system.ts).
// Owns: these assertions only. Never: runs a command, opens a window or reads a real right – all of them are fakes here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type GuidePick, guideBody, guidePick } from '../../../src/main/mac-rights/page.ts';
import { leftFile, MacRights, type MacRightsDeps } from '../../../src/main/mac-rights/rights.ts';
import { MacRightsSystem, type MacSystemDeps, textLanguages } from '../../../src/main/mac-rights/system.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { MacRight, MacRightsStatus } from '../../../src/shared/model/mac-rights.ts';

const NAMES = { control: 'Bedienungshilfen', screen: 'Aufnahme von Bildschirm & Systemaudio', files: 'Festplattenvollzugriff', place: 'Datenschutz & Sicherheit' };
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };

/** A Mac with these rights off, and what happened there. `look()` lets the open window look once more. */
function mac(off: MacRight[], options: { first?: boolean; left?: MacRight[]; copies?: string[]; restart?: boolean } = {}) {
  const missing = new Set(off), did: string[] = [], states: MacRightsStatus[] = [], bodies: string[] = [];
  let left = options.left ?? [], quitting = false, open: { pick(pick: GuidePick): void; closed(): void } | null = null, due: (() => void) | null = null;
  let stays = false;
  const system: MacRightsDeps['system'] = {
    has: right => !missing.has(right),
    waitsForRestart: async right => right === 'files' && options.restart === true,
    renew: async right => { did.push(`renew ${right}`); },
    open: async right => { did.push(`open ${right}`); },
    names: async () => NAMES,
    copies: async () => options.copies ?? [],
    remove: async copy => { if (stays) throw new Error('refused'); did.push(`trash ${copy}`); },
  };
  const rights = new MacRights({
    system, first: options.first ?? true, icon: 'data:image/png;base64,AA==',
    open: on => {
      open = on;
      did.push('window');
      return { draw: body => { bodies.push(body); }, show: front => { did.push(front ? 'front' : 'behind'); }, aside: () => { did.push('aside'); }, close: () => { open = null; on.closed(); } };
    },
    left: { read: () => left, write: next => { left = next; } },
    changed: status => { states.push(status); }, reveal: file => { did.push(`reveal ${file}`); }, restart: () => { did.push('restart'); },
    quitting: () => quitting, log: () => {},
    setTimer: run => { due = run; return 1; }, clearTimer: () => { due = null; },
  });
  return {
    rights, did, states, page: () => bodies.at(-1) ?? '', left: () => left, isOpen: () => open !== null,
    pick: async (pick: GuidePick) => { open!.pick(pick); await settle(); },
    look: async () => { due!(); await settle(); },
    on: (right: MacRight) => { missing.delete(right); }, off: (right: MacRight) => { missing.add(right); },
    quit: () => { quitting = true; }, refuseTrash: () => { stays = true; },
  };
}

test('the window comes by itself once; closed, it stays away until a right is lost that was on', async () => {
  const m = mac(['control', 'files']);
  m.rights.offer();
  await settle();
  assert.deepEqual(m.did, ['window', 'front']);
  m.rights.offer();
  assert.deepEqual(m.did, ['window', 'front'], 'one window, however often the person comes back to Autark');
  await m.pick('close');
  assert.deepEqual(m.left(), ['control', 'files']);
  m.rights.offer();
  await settle();
  assert.equal(m.isOpen(), false, 'left off once: never asked again');
  m.off('screen');
  m.rights.offer();
  await settle();
  assert.equal(m.isOpen(), true, 'macOS took one away that was on, e.g. with an update');
});

test('a right that came on since is forgotten as left off, so its later loss shows the window again', async () => {
  const m = mac([], { left: ['control'] });
  m.rights.offer();
  assert.deepEqual([m.left(), m.isOpen()], [[], false]);
  m.off('control');
  m.rights.offer();
  assert.equal(m.isOpen(), true);
});

test('with every right on nothing ever shows', async () => {
  const m = mac([]);
  m.rights.offer();
  m.rights.need('control');
  m.rights.mayLook();
  await settle();
  assert.deepEqual(m.did, []);
  assert.deepEqual(m.rights.status(), { rights: { control: 'on', screen: 'on', files: 'on' } });
});

test('a further open company never brings the window by itself: it says it in its own status line', async () => {
  const m = mac(['control'], { first: false });
  m.rights.offer();
  assert.deepEqual([m.did, m.states.at(-1)?.needed], [[], undefined]);
  m.rights.need('control');
  assert.deepEqual([m.did, m.states.at(-1)?.needed], [[], 'control']);
});

test('an agent\'s work that stops: the window without the focus the first time, the status line once the person closed it', async () => {
  const m = mac(['control']);
  m.rights.need('control');
  await settle();
  assert.deepEqual(m.did, ['window', 'behind'], 'typing goes on where it was');
  await m.pick('close');
  for (let i = 0; i < 5; i++) m.rights.need('control');
  await settle();
  assert.equal(m.isOpen(), false);
  assert.equal(m.states.at(-1)?.needed, 'control');
  assert.equal(m.states.filter(state => state.needed).length, 1, 'said once, not for each try of the agent');
  m.on('control');
  m.rights.offer();
  assert.equal(m.states.at(-1)?.needed, undefined, 'gone with the switch');
});

test('looking at the screen without the right never reaches macOS; the person\'s own click shows the window even if it was closed', async () => {
  const m = mac(['screen'], { left: ['screen'] });
  const refused = (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable' && /Settings › General/.test(error.message);
  assert.throws(() => m.rights.mayLook(), refused);
  assert.deepEqual([m.isOpen(), m.states.at(-1)?.needed], [false, 'screen']);
  assert.throws(() => m.rights.mayLook(true), refused);
  await settle();
  assert.deepEqual([m.isOpen(), m.states.at(-1)?.needed], [true, undefined]);
});

test('Turn on: old entry removed, the list opened beside the window; a second click only opens it; the row ticks itself off', async () => {
  const m = mac(['control', 'files']);
  m.rights.offer();
  await settle();
  await m.pick('control');
  assert.deepEqual(m.did.splice(0), ['window', 'front', 'aside', 'renew control', 'open control']);
  assert.match(m.page(), /Switch <b>Autark<\/b> on in System Settings › Datenschutz &amp; Sicherheit › Bedienungshilfen\./);
  await m.pick('control');
  assert.deepEqual(m.did.splice(0), ['aside', 'open control'], 'a switch the person has just turned on is not undone');
  m.on('control');
  await m.look();
  assert.match(m.page(), /<li class="on">.*✓ On/);
  assert.deepEqual(m.states.at(-1)?.rights, { control: 'on', screen: 'on', files: 'off' });
  await m.pick('control');
  assert.deepEqual(m.did, [], 'an entry that works is never removed');
});

test('Full Disk Access is on but counts from the next start: the row offers the restart, and closing keeps nothing left off', async () => {
  const m = mac(['files'], { restart: true });
  m.rights.offer();
  await settle();
  await m.pick('files');
  assert.deepEqual(m.did.splice(0), ['window', 'front'], 'the switch is on already: no list, no new entry');
  assert.equal(m.rights.status().rights.files, 'restart');
  assert.match(m.page(), /Restart Autark/);
  await m.pick('restart');
  assert.deepEqual(m.did, ['restart']);
  await m.pick('close');
  assert.deepEqual(m.left(), []);
});

test('quitting closes the window without counting as the person\'s Later', async () => {
  const m = mac(['files']);
  m.rights.offer();
  await settle();
  m.quit();
  m.rights.dispose();
  assert.deepEqual([m.isOpen(), m.left()], [false, []]);
});

test('other Autarks on the Mac go to the Trash with one click; one that macOS keeps is shown in Finder', async () => {
  const m = mac(['control'], { copies: ['/Applications/Autark 2.app'] });
  m.rights.offer();
  await settle();
  assert.match(m.page(), /Autark 2\.app in \/Applications/);
  await m.pick('copies');
  assert.equal(m.did.at(-1), 'trash /Applications/Autark 2.app');
  assert.doesNotMatch(m.page(), /Another Autark/);
  const kept = mac(['control'], { copies: ['/Applications/Autark 2.app'] });
  kept.refuseTrash();
  kept.rights.offer();
  await settle();
  await kept.pick('copies');
  assert.equal(kept.did.at(-1), 'reveal /Applications/Autark 2.app');
  assert.match(kept.page(), /shown in Finder/);
});

test('the page: names and paths cannot become markup, and only its own buttons are heard', () => {
  const view = { rights: { control: 'off', screen: 'on', files: 'off' }, names: { ...NAMES, control: '<img onerror=x>' }, copies: ['/Users/a<b>/Autark.app'], icon: '"><script>' } as const;
  const body = guideBody({ ...view, opened: 'control' });
  assert.doesNotMatch(body, /<img onerror|<b>\/Autark|"><script>/);
  assert.equal(guidePick('https://autark.invalid/files') ?? guidePick(/location\.href='([^']+)files'/.exec(body)![1] + 'files'), 'files');
  for (const url of ['https://example.com/', 'data:text/html,x', '']) assert.equal(guidePick(url), undefined);
  const main = (page: string) => (page.match(/class="main"/g) ?? []).length;
  assert.deepEqual([main(guideBody(view)), main(body)], [1, 0], 'one next step; after the click it is the switch in System Settings');
});

test('what was left off is kept in a file; a broken or strange one counts as nothing left off', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mac-rights-'));
  try {
    const file = path.join(dir, 'mac-rights.json'), left = leftFile(file);
    assert.deepEqual(left.read(), []);
    left.write(['files', 'control']);
    assert.deepEqual(left.read(), ['control', 'files']);
    for (const text of ['{', 'null', '{"left":"files"}', '{"left":["camera",1]}']) { writeFileSync(file, text); assert.deepEqual(left.read(), [], text); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

function system(answers: (command: string, args: string[]) => string | undefined, overrides: Partial<MacSystemDeps> = {}) {
  const ran: string[] = [];
  const deps: MacSystemDeps = {
    run: async (command, args) => { ran.push([command, ...args].join(' ')); const stdout = answers(command, args); return { code: stdout === undefined ? 1 : 0, stdout: stdout ?? '' }; },
    trusted: () => { ran.push('trusted?'); return false; }, seesScreen: () => false, askScreen: async () => { ran.push('ask screen'); return []; }, disk: () => 'missing',
    openUrl: async url => { ran.push(url); }, trash: async file => { ran.push(`trash ${file}`); }, names: () => { throw new Error('ENOENT'); },
    home: '/Users/ada', bundle: '/Applications/Autark.app', languages: () => ['de-AT'], ...overrides,
  };
  return { system: new MacRightsSystem(deps), ran };
}

test('renewing removes only Autark\'s own entry of that one right and has macOS list this Autark; only Screen Recording asks', async () => {
  const { system: one, ran } = system(() => '');
  await one.renew('control');
  assert.deepEqual(ran.splice(0), ['/usr/bin/tccutil reset Accessibility com.teydralab.workforce', 'trusted?']);
  await one.renew('files');
  assert.deepEqual(ran.splice(0), ['/usr/bin/tccutil reset SystemPolicyAllFiles com.teydralab.workforce']);
  await one.renew('screen');
  assert.deepEqual(ran.splice(0), ['/usr/bin/tccutil reset ScreenCapture com.teydralab.workforce', 'ask screen']);
  for (const right of ['control', 'screen', 'files'] as const) await one.open(right);
  assert.deepEqual(ran, ['Privacy_Accessibility', 'Privacy_ScreenCapture', 'Privacy_AllFiles'].map(list => `x-apple.systempreferences:com.apple.preference.security?${list}`));
});

test('only Full Disk Access waits for a restart, told by a new process that may read what this one may not', async () => {
  const { system: one, ran } = system(command => (command.endsWith('head') ? 'S' : undefined));
  assert.deepEqual([await one.waitsForRestart('control'), await one.waitsForRestart('screen'), ran.length], [false, false, 0]);
  assert.equal(await one.waitsForRestart('files'), true);
  assert.equal(await system(() => undefined).system.waitsForRestart('files'), false);
  assert.equal(system(() => '', { disk: () => undefined }).system.has('files'), true, 'where nothing can be told nothing is claimed to be off');
});

test('the lists are called what System Settings calls them here, in English where macOS\'s texts cannot be read', async () => {
  const texts: Record<string, string> = { Localizable: '{"ACCESSIBILITY":"Gerätesteuerung und Datenzugriff","ALL_FILES":"Festplattenvollzugriff"}', InfoPlist: '{"CFBundleDisplayName":"Datenschutz & Sicherheit"}' };
  const { system: one, ran } = system((_, args) => (args[1] === 'de' ? texts[path.posix.basename(args.at(-1)!, '.loctable')] : undefined));
  assert.deepEqual(await one.names(), { control: 'Gerätesteuerung und Datenzugriff', screen: 'Screen & System Audio Recording', files: 'Festplattenvollzugriff', place: 'Datenschutz & Sicherheit' });
  await one.names();
  assert.equal(ran.length, 4, 'de_AT then de, for each file, once');
  assert.deepEqual(await system(() => undefined).system.names(), { control: 'Accessibility', screen: 'Screen & System Audio Recording', files: 'Full Disk Access', place: 'Privacy & Security' });
  assert.deepEqual([textLanguages('de-DE'), textLanguages('en'), textLanguages('zh-Hans-CN'), textLanguages('zh-Hant-HK'), textLanguages('es-419'), textLanguages(undefined)],
    [['de_DE', 'de'], ['en'], ['zh_CN'], ['zh_HK'], ['es_419', 'es'], ['en']]);
});

test('other Autarks: found by macOS\'s search and in the app folders; never this one, another disk\'s, an update\'s leftover or an app of someone else', async () => {
  const listed = ['/Applications/Autark.app', '/Users/ada/Downloads/Autark.app', '/Volumes/Autark/Autark.app', '/Users/ada/.Trash/Autark.app', '/Applications/Autark.app/Contents/Frameworks/Autark Helper.app'];
  const ids: Record<string, string> = { '/Applications/Autark 2.app/Contents/Info.plist': 'com.teydralab.workforce\n', '/Applications/Autarkie.app/Contents/Info.plist': 'org.example.autarkie\n' };
  const { system: one, ran } = system((command, args) => (command.endsWith('mdfind') ? listed.join('\n') : ids[args.at(-1)!]),
    { names: folder => { if (folder !== '/Applications') throw new Error('ENOENT'); return ['Autark.app', 'Autark 2.app', 'Autarkie.app', 'Notes.app']; } });
  assert.deepEqual(await one.copies(), ['/Applications/Autark 2.app', '/Users/ada/Downloads/Autark.app']);
  assert.ok(ran.every(line => !line.includes('Notes')));
  assert.deepEqual(await system(() => listed.join('\n'), { bundle: null }).system.copies(), [], 'not run from an app: nothing is called a copy');
});
