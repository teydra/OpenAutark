// macOS's rights asked for once (22.12.2026, task 2.1.125; src/main/mac-rights/): when Autark's own window shows and when it
// stays away, what each button does, and the commands behind them. The real macOS side was measured on runners (system.ts).
// Owns: these assertions only. Never: runs a command, opens a window or reads a real right – all of them are fakes here.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { type GuidePick, guideBody, guidePick } from '../../../src/main/mac-rights/page.ts';
import { besideSettings } from '../../../src/main/mac-rights/place.ts';
import { leftFile, MacRights, type MacRightsDeps } from '../../../src/main/mac-rights/rights.ts';
import { type Area, MacRightsSystem, type MacSystemDeps, textLanguages } from '../../../src/main/mac-rights/system.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { MAC_RIGHTS, type MacRight, type MacRightsStatus } from '../../../src/shared/model/mac-rights.ts';

const NAMES = { control: 'Bedienungshilfen', screen: 'Aufnahme von Bildschirm & Systemaudio', files: 'Festplattenvollzugriff', place: 'Datenschutz & Sicherheit' };
const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)); };

/** A Mac with these rights off, and what happened there. `on()` is the person's switch: a new process sees it, the running one only
 *  where `live`. `look()` lets the open window look once more. */
function mac(off: MacRight[], options: { first?: boolean; left?: MacRight[]; copies?: string[] } = {}) {
  const missing = new Set(off), old = new Set(off), did: string[] = [], states: MacRightsStatus[] = [], bodies: string[] = [];
  let left = options.left ?? [], quitting = false, open: { pick(pick: GuidePick): void; closed(): void } | null = null, due: (() => void) | null = null;
  let stays = false, silent = false, settings: Area | undefined;
  const system: MacRightsDeps['system'] = {
    has: right => !old.has(right),
    look: async () => ({ rights: silent ? {} : Object.fromEntries(MAC_RIGHTS.map(right => [right, !missing.has(right)])) as Record<MacRight, boolean>, ...(settings ? { settings } : {}) }),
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
      return { draw: body => { bodies.push(body); }, show: front => { did.push(front ? 'front' : 'behind'); }, aside: at => { did.push(at ? `aside ${at.x}` : 'aside'); }, close: () => { open = null; on.closed(); } };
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
    on: (right: MacRight, live = false) => { missing.delete(right); if (live) old.delete(right); }, off: (right: MacRight) => { missing.add(right); old.add(right); },
    settingsAt: (x: number) => { settings = { x, y: 60, width: 830, height: 620 }; },
    quit: () => { quitting = true; }, refuseTrash: () => { stays = true; }, silence: (on: boolean) => { silent = on; },
  };
}

test('the window comes by itself once; closed, it stays away until a right is lost that was on', async () => {
  const m = mac(['control', 'files']);
  m.rights.offer();
  await settle();
  assert.deepEqual(m.did, ['window', 'front']);
  m.rights.offer();
  await settle();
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
  await settle();
  assert.deepEqual([m.left(), m.isOpen()], [[], false]);
  m.off('control');
  m.rights.offer();
  await settle();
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
  await settle();
  assert.deepEqual([m.did, m.states.at(-1)?.needed], [[], undefined]);
  m.rights.need('control');
  await settle();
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
  await settle();
  assert.equal(m.states.at(-1)?.needed, undefined, 'gone with the switch');
});

test('looking at the screen without the right never reaches macOS; the person\'s own click shows the window even if it was closed', async () => {
  const m = mac(['screen'], { left: ['screen'] });
  const refused = (error: unknown) => error instanceof WorkforceError && error.code === 'unavailable' && /Settings › General/.test(error.message);
  assert.throws(() => m.rights.mayLook(), refused);
  await settle();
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
  m.settingsAt(500);
  await m.look();
  await m.look();
  assert.deepEqual(m.did.splice(0), ['aside 500'], 'beside System Settings, once: the person may move it away');
  m.on('control');
  await m.look();
  assert.match(m.page(), /<li class="on">.*✓ On/, 'the running Autark still hears macOS\'s first answer, a new process sees the switch');
  assert.deepEqual(m.states.at(-1)?.rights, { control: 'on', screen: 'on', files: 'off' });
  await m.pick('control');
  assert.deepEqual(m.did, [], 'an entry that works is never removed');
});

test('no answer from a new process: the click opens the list and removes nothing, because the switch may be on already', async () => {
  const m = mac(['control']);
  m.rights.offer();
  await settle();
  m.silence(true);
  await m.pick('control');
  assert.deepEqual(m.did.splice(0), ['window', 'front', 'aside', 'open control']);
  m.silence(false);
  await m.pick('control');
  assert.deepEqual(m.did, ['aside', 'renew control', 'open control'], 'answered "off": now the old entry goes');
});

test('one restart for all: while another switch is still off, that one is the next step and not the restart', () => {
  const view = { names: NAMES, copies: [], icon: '' };
  const main = (page: string) => /class="main"[^>]*>([^<]*)</.exec(page)?.[1];
  assert.equal(main(guideBody({ ...view, rights: { control: 'on', screen: 'restart', files: 'off' } })), 'Turn on');
  assert.equal(main(guideBody({ ...view, rights: { control: 'on', screen: 'restart', files: 'on' } })), 'Restart Autark');
});

test('only the person\'s own share passes a closed window; an agent\'s look or share in a meeting never does', () => {
  const source = readFileSync(path.join(import.meta.dirname, '../../../src/main/desktop.ts'), 'utf8');
  assert.match(source, /screenSources: async \(\) => \{ macRights\?\.mayLook\(true\);/);
  assert.equal(source.match(/mayLook\(true\)/g)?.length, 1);
  assert.equal(source.match(/desktopCapturer\.getSources\(/g)?.length, source.match(/mayLook\(/g)?.length, 'no look without the question before it');
});

test('Full Disk Access is on but counts from the next start: the row offers the restart, and closing keeps nothing left off', async () => {
  const m = mac(['files']);
  m.rights.offer();
  await settle();
  m.on('files');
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
    run: async (command, args) => { ran.push([command, ...args].join(' ')); const stdout = answers(command, args); return { code: stdout === undefined ? 1 : 0, stdout: stdout ?? '', stderr: stdout === undefined && command === '/usr/bin/head' ? 'head: TCC.db: Operation not permitted' : '' }; },
    trusted: () => { ran.push('trusted?'); return false; }, seesScreen: () => false, askScreen: async () => { ran.push('ask screen'); return []; }, disk: () => 'missing',
    openUrl: async url => { ran.push(url); }, trash: async file => { ran.push(`trash ${file}`); }, names: () => { throw new Error('ENOENT'); },
    helper: '/helper', home: '/Users/ada', bundle: '/Applications/Autark.app', languages: () => ['de-AT'], ...overrides,
  };
  return { system: new MacRightsSystem(deps), ran };
}

test('renewing removes only Autark\'s own entry of that one right and has macOS list this Autark; only Screen Recording asks', async () => {
  const { system: one, ran } = system(() => '');
  const asked = ['/helper --probe', '/usr/bin/head -c 1 /Users/ada/Library/Application Support/com.apple.TCC/TCC.db']; // new processes: the running one would not list Autark again
  const newOnes = () => ran.splice(0).filter(line => line !== 'trusted?');
  await one.renew('control');
  assert.deepEqual(newOnes(), ['/usr/bin/tccutil reset Accessibility com.teydralab.workforce', ...asked]);
  await one.renew('files');
  assert.deepEqual(newOnes(), ['/usr/bin/tccutil reset SystemPolicyAllFiles com.teydralab.workforce', ...asked]);
  await one.renew('screen');
  assert.deepEqual(ran.splice(0), ['/usr/bin/tccutil reset ScreenCapture com.teydralab.workforce', 'ask screen']);
  for (const right of ['control', 'screen', 'files'] as const) await one.open(right);
  assert.deepEqual(ran, ['Privacy_Accessibility', 'Privacy_ScreenCapture', 'Privacy_AllFiles'].map(list => `x-apple.systempreferences:com.apple.preference.security?${list}`));
  const other = system(() => '', { openUrl: async () => { throw new Error('no such address'); } });
  await other.system.open('files');
  assert.deepEqual(other.ran, ['/usr/bin/open -b com.apple.systempreferences'], 'an address macOS does not know: System Settings all the same');
});

test('the look: what a new process has, and where System Settings is; what none could tell is left out', async () => {
  const settings = { x: 142, y: 57, width: 833, height: 624 };
  const seen = await system(command => (command === '/helper' ? JSON.stringify({ trusted: true, seesScreen: false, settings }) : 'S')).system.look();
  assert.deepEqual(seen, { rights: { control: true, screen: false, files: true }, settings });
  for (const answer of [undefined, 'not JSON', '{"protocol":4}']) {
    assert.deepEqual(await system(command => (command === '/helper' ? answer : undefined), { seesScreen: () => true }).system.look(), { rights: { files: false } });
  }
  for (const stderr of ['', 'head: TCC.db: No such file or directory']) { // it hung and was ended, or there is no such file: no entry is removed for that
    assert.deepEqual(await system(() => '', { run: async () => ({ code: 1, stdout: '', stderr }) }).system.look(), { rights: {} });
  }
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

test('the window never covers the switches at System Settings\' right side', () => {
  const own = { width: 360, height: 560 }, at = (width: number, height: number, x: number, y = 60) => ({ settings: { x, y, width: 833, height: 624 }, screen: { x: 0, y: 30, width, height } });
  const place = (one: ReturnType<typeof at>) => besideSettings(one.settings, one.screen, own);
  assert.deepEqual(place(at(1920, 1000, 400)), { x: 1245, y: 60 }, 'right of it where there is room');
  assert.deepEqual(place(at(1440, 830, 480)), { x: 108, y: 60 }, 'else left of it');
  assert.deepEqual(place(at(1024, 680, 142)), { x: 12, y: 60 }, 'on a small screen over its left column');
  assert.deepEqual(place(at(1024, 680, 0)), { x: 8, y: 60 });
  assert.deepEqual(place(at(1920, 1000, 400, 900)), { x: 1245, y: 462 }, 'never below the screen');
  assert.deepEqual(besideSettings(undefined, at(1024, 680, 0).screen, own), { x: 8, y: 38 });
});

test('Autark is recognised in macOS\'s lists: the Mac icon has no small PNG that macOS draws scrambled for an app', () => {
  const root = path.join(import.meta.dirname, '../../..'), build = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).build;
  assert.equal(build.mac.icon, 'assets/icon.icns', 'made by hand: electron-builder writes exactly those PNGs (icp4, icp5, icp6)');
  const icon = readFileSync(path.join(root, build.mac.icon)), types: string[] = [];
  for (let at = 8; at < icon.length; at += icon.readUInt32BE(at + 4)) types.push(icon.toString('latin1', at, at + 4));
  assert.deepEqual(types, ['is32', 's8mk', 'il32', 'l8mk', 'ic07', 'ic08', 'ic09', 'ic10', 'ic11', 'ic12', 'ic13', 'ic14']);
  assert.equal(icon.readUInt32BE(4), icon.length);
});