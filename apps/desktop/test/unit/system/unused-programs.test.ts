// Which other programs may be closed to free memory (runtime/system/unused-programs.ts): only a heavy one that provably
// stands unused; whatever is in use or cannot be judged stays open, with its reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDLE_MS, programsOf, type PcScene, type ProgramWindow } from '../../../src/runtime/system/unused-programs.ts';
import type { UsageRow } from '../../../src/runtime/system/pc-usage.ts';

const MIB = 1024 ** 2;
const row = (pid: number, parent: number, name: string, mib: number, created = pid): UsageRow => ({ pid, parent, created, bytes: mib * MIB, name });
const win = (pid: number, title: string, more: Partial<ProgramWindow> = {}): ProgramWindow => ({ hwnd: pid * 10, pid, title, enabled: true, ...more });

// Explorer started Chrome (with two helpers); nobody touched the PC for an hour.
const LIST = [row(10, 1, 'explorer.exe', 200), row(100, 10, 'chrome.exe', 250), row(101, 100, 'chrome.exe', 400), row(102, 100, 'chrome.exe', 100)];
const scene = (more: Partial<PcScene> = {}): PcScene => ({
  idleMs: 2 * IDLE_MS, front: 10, windows: [win(100, 'News - Google Chrome')], sound: [],
  cpu: new Map([10, 100, 101, 102, 200, 201, 300].map((pid) => [pid, 0])), sampleMs: 2000, ...more,
});
const chrome = (more: Partial<PcScene> = {}, list = LIST) => programsOf(list, scene(more)).find((one) => one.name === 'chrome');

test('a heavy program nobody used stands unused: its helpers count for it', () => {
  const found = chrome();
  assert.equal(found?.keep, undefined);
  assert.equal(found?.bytes, 750 * MIB);
  assert.deepEqual(found?.pids, [100, 101, 102]);
  assert.deepEqual(found?.windows.map((one) => one.hwnd), [1000]);
});

test('a program in use stays open, and one that cannot be judged too', () => {
  const stays: [string, Partial<PcScene>, RegExp][] = [
    ['the PC was used a moment ago', { idleMs: IDLE_MS - 1 }, /used this PC/],
    ['in front', { front: 101 }, /in front/],
    ['a helper plays sound', { sound: [102] }, /sound/],
    ['sound could not be read', { sound: undefined }, /could not be read/],
    ['a helper works', { cpu: new Map([[100, 0], [101, 400], [102, 0]]) }, /working/],
    ['a process may not be read', { cpu: new Map([[100, 0], [101, 0]]) }, /cannot be read/],
    ['a dialog is open', { windows: [win(100, 'News', { enabled: false })] }, /dialog/],
    ['no window', { windows: [] }, /no window/],
    ['a private window', { windows: [win(100, 'News'), win(100, 'Neuer Tab - Google Chrome (Inkognito)', { hwnd: 7 })] }, /private/],
  ];
  for (const [what, more, why] of stays) assert.match(chrome(more)?.keep ?? '', why, what);
});

test('a title that says unsaved keeps a program open; a plain one does not', () => {
  const editor = (title: string) => programsOf([row(200, 10, 'notepad.exe', 400)], scene({ windows: [win(200, title)] }))[0]!.keep;
  for (const title of ['*draft.txt - Notepad', 'draft.txt* - Notepad', '● plan.md - Editor', 'plan (modified)', 'Brief – nicht gespeichert']) assert.match(editor(title) ?? '', /unsaved/, title);
  for (const title of ['draft.txt - Notepad', 'Five * six', 'News']) assert.equal(editor(title), undefined, title);
});

test('terminals, document editors and whole machines stay open: Windows does not show their work', () => {
  for (const name of ['WindowsTerminal.exe', 'WINWORD.EXE', 'vmmemWSL', 'mstsc.exe', 'obs64.exe', 'AppUpdater.exe']) {
    assert.match(programsOf([row(200, 10, name, 900)], scene({ windows: [win(200, 'x')] }))[0]?.keep ?? '', /does not show/, name);
  }
});

test('an editor, a mail or chat program and a download stay open: a job, a draft or a call in them does not show; a browser may still close', () => {
  const kept = [
    'Code.exe', 'Code - Insiders.exe', 'VSCodium.exe', 'Cursor.exe', 'Windsurf.exe', 'devenv.exe', 'idea64.exe', 'pycharm64.exe', 'studio64.exe', 'rider64.exe', 'sublime_text.exe', 'notepad++.exe',
    'thunderbird.exe', 'slack.exe', 'ms-teams.exe', 'Teams.exe', 'Discord.exe', 'WhatsApp.exe', 'WhatsApp.Root.exe', 'Telegram.exe', 'Signal.exe', 'Zoom.exe',
    'qbittorrent.exe', 'steam.exe', 'JDownloader2.exe', 'IDMan.exe',
  ];
  for (const name of kept) assert.match(programsOf([row(200, 10, name, 900)], scene({ windows: [win(200, 'x')] }))[0]?.keep ?? '', /does not show/, name);
  for (const name of ['chrome.exe', 'msedge.exe', 'firefox.exe', 'Spotify.exe', 'codeblocks-help.exe']) {
    assert.equal(programsOf([row(200, 10, name, 900)], scene({ windows: [win(200, 'News')] }))[0]?.keep, undefined, name);
  }
});

test('what Autark started is Autark\'s: shown with its window, never closed; the person\'s own Chrome is judged apart', () => {
  const list = [...LIST, row(20, 10, 'Autark.exe', 900), row(200, 20, 'chrome.exe', 500), row(201, 20, 'codex.exe', 800)];
  const found = programsOf(list, scene({ windows: [win(100, 'News'), win(200, 'A page an agent opened')] }));
  assert.deepEqual(found.map((one) => [one.name, one.pids.length, one.keep]), [['chrome', 3, undefined], ['chrome', 1, 'Autark started it']]);
});

test('a reused parent pid is no parent, a small program is not worth it, and the biggest comes first', () => {
  const list = [row(300, 999, 'spotify.exe', 500, 5), row(999, 10, 'autark.exe', 100, 50), row(100, 10, 'chrome.exe', 900), row(200, 10, 'calc.exe', 40)];
  const found = programsOf(list, scene({ windows: [win(100, 'News'), win(200, 'Calculator'), win(300, 'Music')] }));
  assert.deepEqual(found.map((one) => [one.name, one.keep]), [['chrome', undefined], ['spotify', undefined]]);
});

test('a program with the open window of another one it started stays, and without Windows nothing is said to be unused', () => {
  const list = [row(200, 10, 'launcher.exe', 400), row(201, 200, 'game.exe', 900)];
  assert.match(programsOf(list, scene({ windows: [win(200, 'Launcher'), win(201, 'Game')] }))[0]?.keep ?? '', /another program/);
  assert.match(programsOf(LIST, undefined)[0]?.keep ?? '', /Windows only/);
});
