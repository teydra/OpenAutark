// Task 3.4.8: the search guard of shell.exec (files/shell-searches.ts, read by files/shell-deletes.ts' walk) – after the
// doctor's-date trial of 9.12.2026 (Sara, 0.3.42), in which a recursive grep/find from the home folder printed a Firefox
// profile's cookies. The recognizable recursive searches that would walk into a browser profile are refused with a line
// pointing to files.search; the ones that start inside a profile, or in a folder that holds none, pass. The pure readings use
// POSIX and win32 paths on any OS; the shell.exec run at the end uses a real temp home with a fake .mozilla.
// Owns: these assertions only. Never: searches outside its own temp folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { recursiveSearches } from '../../../src/runtime/files/shell-deletes.ts';
import { searchRefusal } from '../../../src/runtime/files/shell-searches.ts';
import { fileTools, type ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const HOME = '/var/tmp/autark-ux-3-1-75/vision'; // the fake home of the trial
const posix = (command: string, cwd = HOME, home = HOME) => {
  const scope = { platform: 'linux' as const, cwd, env: { HOME: home }, home, exists: (dir: string) => dir === `${home}/.mozilla` };
  return searchRefusal(recursiveSearches(command, scope), scope);
};
const W_HOME = 'C:\\Users\\x';
const W_ENV = { APPDATA: `${W_HOME}\\AppData\\Roaming`, LOCALAPPDATA: `${W_HOME}\\AppData\\Local` };
const win = (command: string, cwd = W_HOME) => {
  const scope = { platform: 'win32' as const, cwd, env: W_ENV, home: W_HOME, exists: (dir: string) => dir === `${W_HOME}\\AppData\\Roaming\\Mozilla\\Firefox` };
  return searchRefusal(recursiveSearches(command, scope), scope);
};
const REFUSAL = /^BLOCKED – not executed\. This search would also read your browser profiles \(Firefox\)\. Use files\.search – it skips them – or search a narrower folder such as your Documents folder\.$/;

test('search guard: the command of the trial (cd into the home, find, then grep -ril … .) is refused', () => {
  const line = `cd ${HOME}; find . -path ./.config -prune -o -path ./.cache -prune -o -type f -newermt "2026-12-09 09:40" -print; grep -ril finkentor --exclude-dir=.config --exclude-dir=.cache . 2>/dev/null | head`;
  assert.match(posix(line, '/') ?? '', REFUSAL);
  assert.deepEqual(recursiveSearches(line, { platform: 'linux', cwd: '/', env: { HOME }, home: HOME }), [{ dir: HOME, hidden: true }, { dir: HOME, hidden: true }]);
});

test('search guard: a recursive search from the home folder or above is refused – grep, rg, ag, ack, fd, find, in every spelling', () => {
  for (const line of [
    'grep -rl Termin ~', 'grep -rl Termin $HOME', 'grep -R Termin /var/tmp', 'grep --recursive Termin ~', 'egrep -ri "Termin|Arzt" ~', 'grep -r --include="*.txt" Termin ~',
    `rg --hidden Termin ${HOME}`, 'rg -uu -g "*.md" Termin ~', 'rg -. --files ~', 'ag -u Termin ~', 'ag --hidden Termin ~', 'ack -g jpg ~', 'fd -H jpg ~', 'fd --unrestricted jpg ~', 'find ~ -name "*.jpg"', 'find -L ~ -type f', 'find / -name x',
    'cd ~ && grep -r x .', 'cd ~ && grep -r x', 'cd ~ && fd -He jpg', 'cd ~ && find . -name x 2>/dev/null', 'cd ~ && grep -rn x 2>/dev/null', "sh -c 'grep -r x ~'", 'bash -c "cd ~; find . -type f"',
    'sudo grep -r x ~', 'find ~ | head', 'grep -r -e Termin ~', 'grep -rie Termin ~',
  ]) assert.match(posix(line, '/tmp') ?? '', REFUSAL, line);
  assert.match(posix('grep -r x', HOME) ?? '', REFUSAL, 'no folder named: it searches where it runs');
  assert.match(posix('find', HOME) ?? '', REFUSAL, 'find without a root searches where it runs');
});

test('search guard: a search in a folder without a profile, inside one, or one that is no recursive search passes', () => {
  for (const line of [
    'grep -r Termin ~/Documents', 'grep -r x ~/.mozilla/firefox', 'find ~/.mozilla -name cookies.sqlite', 'rg Termin ~/Documents ~/Pictures', `find ${HOME}/Documents -type f`,
    'cd ~/Documents && grep -r x .', 'grep Termin ~/letter.txt', 'grep -l Termin ~/*.txt', 'grep x ~', 'ls ~', 'cat ~/.mozilla/firefox/profiles.ini', 'echo grep -r x ~',
    'grep -r --exclude-dir .config -e x ~/Documents', 'rg -g "*.md" Termin ~/Documents', 'find ~/Documents ~/Pictures -name x', 'fd jpg ~/Pictures',
  ]) assert.equal(posix(line, '/tmp'), undefined, line);
});

// Felix 09.12.2026: rg, ag and fd skip dot folders by default – refusing `rg foo ~` would be a false stop agents learn to route around.
test('search guard: rg, ag and fd without --hidden/-u pass where the profile sits below a dot folder, and are refused where it does not', () => {
  for (const line of ['rg Termin ~', 'rg -g "*.md" Termin ~', 'rg --files ~', 'ag Termin ~', 'fd jpg ~', 'cd ~ && fd -e jpg', 'rg -H Termin ~', 'rg -i -w Termin ~'])
    assert.equal(posix(line, '/tmp'), undefined, line);
  const mac = '/Users/x';
  const scope = { platform: 'darwin' as const, cwd: '/tmp', env: { HOME: mac }, home: mac, exists: (dir: string) => dir === `${mac}/Library/Application Support/Firefox` };
  assert.match(searchRefusal(recursiveSearches('rg Termin ~', scope), scope) ?? '', REFUSAL, 'macOS: Library is no dot folder');
  assert.match(win('rg --hidden Termin $HOME') ?? '', REFUSAL, 'Windows: --hidden enters AppData');
  assert.equal(win('rg Termin $HOME'), undefined, 'Windows: rg skips the hidden AppData');
  assert.match(win('ag Termin $HOME') ?? '', REFUSAL, 'Windows: ag skips only dot names, so it walks into AppData (Felix 09.12)');
});

test('search guard: without a browser profile on this PC nothing is refused', () => {
  const scope = { platform: 'linux' as const, cwd: '/tmp', env: { HOME }, home: HOME, exists: () => false };
  assert.equal(searchRefusal(recursiveSearches('grep -rl Termin ~', scope), scope), undefined);
});

test('search guard: PowerShell and cmd on Windows – the profiles lie under AppData', () => {
  for (const line of [
    'Get-ChildItem $HOME -Recurse -Force | Select-String Termin', 'gci -r -fo $HOME -Filter *.txt', 'ls -Recurse -Force C:\\Users', 'dir -Path C:\\Users\\x -Recurse -Hidden', 'Get-ChildItem -Recurse -h',
    'gci -Recurse -Attributes Hidden $HOME', 'gci -Recurse -Attributes:Hidden,System $HOME', 'gci -Recurse -Attributes $attr $HOME', 'gci -Recurse $env:APPDATA', 'gci -Recurse -Depth 3 $env:APPDATA',
    'findstr /s Termin C:\\Users\\x\\*', 'cmd /c "findstr /s /i Termin C:\\Users\\x\\*.txt"', 'cmd /c dir /s /b C:\\Users\\x', 'cmd /c "cd /d C:\\Users\\x && dir /s"', 'findstr /s /c:"a b" C:\\Users\\x\\*',
    'powershell -Command "Get-ChildItem C:\\Users\\x -Recurse -Force"', 'rg --hidden Termin $HOME', 'rg -uu Termin C:\\Users\\x', 'rg Termin $env:APPDATA',
  ]) assert.match(win(line) ?? '', REFUSAL, line);
  for (const line of [
    'Get-ChildItem $HOME\\Documents -Recurse | Select-String Termin', 'Get-ChildItem $HOME', 'findstr /s Termin C:\\Users\\x\\Documents\\*', 'cmd /c dir C:\\Users\\x', 'findstr Termin C:\\Users\\x\\a.txt',
    'Get-ChildItem C:\\Users\\x\\AppData\\Roaming\\Mozilla\\Firefox -Recurse', 'cmd /c dir /s C:\\Users\\x\\Documents',
    // Felix 09.12.2026: gci without -Force/-Hidden and rg/fd without --hidden skip the hidden AppData – no false stop
    'Get-ChildItem $HOME -Recurse | Select-String Termin', 'gci -r $HOME -Filter *.txt', 'ls -Recurse C:\\Users', 'Get-ChildItem -Recurse', 'gci -Recurse -Force:$false $HOME',
    'gci -Recurse -Attributes ReadOnly $HOME', 'powershell -Command "Get-ChildItem C:\\Users\\x -Recurse"', 'rg Termin $HOME', 'fd jpg C:\\Users\\x',
  ]) assert.equal(win(line), undefined, line);
});

test('search guard: a folder the reading cannot know lets the command run (no throw)', () => {
  assert.equal(posix('grep -r x "$(pwd)"'), undefined);
  assert.equal(posix('cd "$(dirname $0)" && grep -r x .'), undefined);
  assert.equal(posix('cd "$(git rev-parse --show-toplevel)" && grep -r x . && rg -uu y'), undefined);
  assert.match(posix('cd "$(pwd)" && cd ~ && grep -r x .') ?? '', REFUSAL, 'a known cd after an unknown one counts again');
  assert.equal(posix('grep -r x $UNKNOWN_VARIABLE'), undefined);
});

// ---- shell.exec itself: the guard runs before the shell starts, with the home of this process

test('shell.exec: the home-wide search never reaches the shell; a search in Documents or inside the profile does', { skip: process.platform === 'win32' }, async (t) => {
  const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'wf-search-guard-')));
  const home = path.join(base, 'home');
  const workspace = path.join(base, 'ws');
  mkdirSync(path.join(home, '.mozilla', 'firefox', 'qa.default'), { recursive: true });
  mkdirSync(path.join(home, 'Documents'), { recursive: true });
  mkdirSync(workspace, { recursive: true });
  writeFileSync(path.join(home, '.mozilla', 'firefox', 'qa.default', 'cookies.sqlite'), 'Termin');
  const oldHome = process.env.HOME;
  const oldXdg = process.env.XDG_CONFIG_HOME;
  process.env.HOME = home;
  delete process.env.XDG_CONFIG_HOME;
  t.after(() => { if (oldHome === undefined) delete process.env.HOME; else process.env.HOME = oldHome; if (oldXdg !== undefined) process.env.XDG_CONFIG_HOME = oldXdg; rmSync(base, { recursive: true, force: true }); });
  const ctx = {
    agent: { id: 'ag_a', name: 'Ada' }, runId: 'r1', mode: 'general', signal: new AbortController().signal, status: () => undefined,
    services: { paths: { workspace, temp: path.join(base, 'tmp') }, host: { app: { companies: { first: path.join(base, 'X'), dir: path.join(base, 'X Companies') }, packaged: false, executable: process.execPath, resourcesDir: base, dataDir: path.join(base, 'X Companies', 'company-2'), version: '0' } }, secrets: { redact: (value: string) => value } },
  } as unknown as ToolContext;
  const ran: string[] = [];
  const shell: ShellSpawn = (command) => {
    ran.push(command);
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: null, kill: () => true });
    setImmediate(() => child.emit('close', 0));
    return child as unknown as ReturnType<ShellSpawn>;
  };
  const exec = fileTools({ shell }).find((tool) => tool.name === 'shell.exec')!;
  const message = (out: Awaited<ReturnType<typeof exec.run>>) => (out.content[0] as { text: string }).text;
  const blocked = await exec.run({ command: 'grep -rl Termin ~' }, ctx);
  assert.equal(blocked.isError, true);
  assert.match(message(blocked), REFUSAL);
  assert.deepEqual(ran, [], 'the shell never started');
  const viaCwd = await exec.run({ command: 'find . -name "*.sqlite"', cwd: home }, ctx);
  assert.equal(viaCwd.isError, true, 'the root is the cwd when the search names none');
  const allowed = await exec.run({ command: `grep -r Termin ${home}/Documents` }, ctx);
  assert.notEqual(allowed.isError, true, message(allowed));
  const inside = await exec.run({ command: 'grep -r Termin ~/.mozilla' }, ctx);
  assert.notEqual(inside.isError, true, message(inside));
  assert.deepEqual(ran, [`grep -r Termin ${home}/Documents`, 'grep -r Termin ~/.mozilla']);
});
