// 22.12.2026 (Claude Opus 5.6 came out, and Autark listed it nowhere: the Codex desktop app's copy stayed old for good, since
// Autark never touches a copy another app manages): the finder takes the newest of Autark's own CLI copies (accounts/programs.ts)
// before any copy on the PC – plain releases only, none that is retired (a cached one retired meanwhile is dropped at its next
// use), on Windows a Codex only with its code-mode helper beside it; findInstalled looks past them (the copy the person keeps),
// forget makes the next find look anew after a copy changed.
// Owns: these assertions only. Never: a real CLI, installer or file (a scripted disk; the platform is the finder's, so it runs on every OS).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ExecutableFinder, type FinderEnv, type FsLike } from '../../../src/runtime/accounts/executables.ts';

/** A scripted disk: `files` is what exists right now (a live set); folders are implied by the files below them. */
function disk(files: Set<string>, win: boolean): FsLike {
  const sep = win ? '\\' : '/';
  const key = (p: string) => (win ? p.toLowerCase() : p);
  const isFile = (p: string) => [...files].some((file) => key(file) === key(p));
  const isDir = (p: string) => [...files].some((file) => key(file).startsWith(`${key(p)}${sep}`));
  const gone = () => Object.assign(new Error('gone'), { code: 'ENOENT' });
  return {
    stat: async (p) => { if (!isFile(p) && !isDir(p)) throw gone(); return { isFile: () => isFile(p), isDirectory: () => isDir(p) }; },
    access: async (p) => { if (!isFile(p)) throw gone(); },
    readdir: async (p) => {
      if (!isDir(p)) throw gone();
      const prefix = `${key(p)}${sep}`;
      const names = new Set([...files].filter((file) => key(file).startsWith(prefix)).map((file) => file.slice(prefix.length).split(sep)[0]));
      return [...names].map((name) => ({ name, isFile: () => isFile(`${p}${sep}${name}`), isDirectory: () => isDir(`${p}${sep}${name}`) }));
    },
    readFile: async () => { throw gone(); },
  };
}

const PROGRAMS = '/data/autark/programs';
const PC_CLAUDE = '/home/p/.local/bin/claude';
const PC_CODEX = '/usr/bin/codex';
const claudeAt = (version: string) => `${PROGRAMS}/claude/${version}/node_modules/@anthropic-ai/claude-code/bin/claude.exe`;
const codexAt = (version: string) => `${PROGRAMS}/codex/${version}/node_modules/@openai/codex-linux-x64/vendor/x86_64-unknown-linux-musl/bin/codex`;
const nestedCodexAt = (version: string) => `${PROGRAMS}/codex/${version}/node_modules/@openai/codex/node_modules/@openai/codex-linux-x64/vendor/x86_64-unknown-linux-musl/bin/codex`;
const retired = (cli: string, version: string) => `${PROGRAMS}/${cli}/${version}/.retired`;

function linux(files: Set<string>, programs: string | null = PROGRAMS): FinderEnv {
  return { platform: 'linux', arch: 'x64', env: { PATH: '/usr/bin' }, home: '/home/p', fs: disk(files, false), ...(programs ? { programs } : {}) };
}

test('the newest own release wins over the copy on the PC; versions compare as numbers, not as text', async () => {
  const files = new Set([PC_CLAUDE, claudeAt('2.1.99'), claudeAt('2.1.360'), claudeAt('2.1.354')]);
  assert.equal((await new ExecutableFinder(linux(files)).find('claude'))?.command, claudeAt('2.1.360'));
  assert.deepEqual(await new ExecutableFinder(linux(files)).find('claude'), { command: claudeAt('2.1.360'), prefixArgs: [], path: claudeAt('2.1.360') }, 'started directly, nothing in between');
  assert.equal((await new ExecutableFinder(linux(files, null)).find('claude'))?.command, PC_CLAUDE, 'no programs folder: only the copies on the PC count');
});

test('a retired own copy is skipped: the next older one, and with every one retired the copy on the PC', async () => {
  const files = new Set([PC_CLAUDE, claudeAt('2.1.354'), claudeAt('2.1.360'), retired('claude', '2.1.360')]);
  assert.equal((await new ExecutableFinder(linux(files)).find('claude'))?.command, claudeAt('2.1.354'));
  files.add(retired('claude', '2.1.354'));
  assert.equal((await new ExecutableFinder(linux(files)).find('claude'))?.command, PC_CLAUDE);
});

test('only plain release folders count: a pre-release, a staging folder and one without its program are ignored', async () => {
  const files = new Set([
    PC_CLAUDE, claudeAt('2.1.354'), claudeAt('2.2.0-alpha.1'), claudeAt('.staging-1a2b3c4d'), claudeAt('v2.3.0'),
    `${PROGRAMS}/claude/2.4.0/node_modules/@anthropic-ai/claude-code/package.json`, // an install cut off before its program
  ]);
  assert.equal((await new ExecutableFinder(linux(files)).find('claude'))?.command, claudeAt('2.1.354'));
  const onlyOthers = new Set([PC_CLAUDE, claudeAt('2.2.0-alpha.1'), claudeAt('.staging-1a2b3c4d')]);
  assert.equal((await new ExecutableFinder(linux(onlyOthers)).find('claude'))?.command, PC_CLAUDE);
});

test('Codex: the native build of this platform, from a plain or a nested install; other CLIs never take an own copy', async () => {
  const files = new Set([PC_CODEX, codexAt('0.179.0'), nestedCodexAt('0.180.0'), '/usr/bin/gemini', `${PROGRAMS}/gemini/1.0.0/bin/gemini`]);
  const finder = new ExecutableFinder(linux(files));
  assert.equal((await finder.find('codex'))?.command, nestedCodexAt('0.180.0'));
  assert.equal((await finder.find('gemini'))?.command, '/usr/bin/gemini');
  const otherArch = new ExecutableFinder({ ...linux(files), arch: 'arm64' });
  assert.equal((await otherArch.find('codex'))?.command, PC_CODEX, 'a build for another processor is not this PC\'s');
});

test('Windows: an own Codex without codex-code-mode-host.exe beside it is skipped (every tool call of an agent would fail)', async () => {
  const programs = 'C:\\Users\\p\\AppData\\Roaming\\Autark Companies\\programs';
  const bin = (version: string) => `${programs}\\codex\\${version}\\node_modules\\@openai\\codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin`;
  const files = new Set(['C:\\Tools\\codex.exe', `${bin('0.180.0')}\\codex.exe`, `${bin('0.179.0')}\\codex.exe`, `${bin('0.179.0')}\\codex-code-mode-host.exe`]);
  const env = (): FinderEnv => ({
    platform: 'win32', arch: 'x64', env: { PATH: 'C:\\Tools', APPDATA: 'C:\\Users\\p\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\p\\AppData\\Local' },
    home: 'C:\\Users\\p', fs: disk(files, true), programs,
  });
  assert.equal((await new ExecutableFinder(env()).find('codex'))?.command, `${bin('0.179.0')}\\codex.exe`, 'the newer one alone is passed over');
  files.delete(`${bin('0.179.0')}\\codex-code-mode-host.exe`);
  assert.equal((await new ExecutableFinder(env()).find('codex'))?.command, 'C:\\Tools\\codex.exe', 'no own one with its helper: the copy on the PC');
  files.add(`${bin('0.180.0')}\\codex-code-mode-host.exe`);
  assert.equal((await new ExecutableFinder(env()).find('codex'))?.command, `${bin('0.180.0')}\\codex.exe`);

  const claude = `${programs}\\claude\\2.1.360\\node_modules\\@anthropic-ai\\claude-code\\bin\\claude.exe`;
  files.add(claude);
  assert.equal((await new ExecutableFinder(env()).find('claude'))?.command, claude, 'Claude Code needs no helper');
});

test('findInstalled never returns an own copy: the copy the person or another app keeps, or none', async () => {
  const files = new Set([PC_CLAUDE, claudeAt('2.1.360'), codexAt('0.180.0')]);
  const finder = new ExecutableFinder(linux(files));
  assert.equal((await finder.find('claude'))?.command, claudeAt('2.1.360'));
  assert.equal((await finder.findInstalled('claude'))?.command, PC_CLAUDE);
  assert.equal(await finder.findInstalled('codex'), null, 'only an own copy: nothing installed on the PC');
  assert.equal((await finder.find('codex'))?.command, codexAt('0.180.0'), 'findInstalled leaves the cached lookup alone');
});

test('forget: a copy placed while a found one is cached is seen at the next find after forget, not before; other CLIs keep theirs', async () => {
  const files = new Set([PC_CLAUDE, PC_CODEX]);
  const finder = new ExecutableFinder(linux(files));
  assert.equal((await finder.find('claude'))?.command, PC_CLAUDE);
  assert.equal((await finder.find('codex'))?.command, PC_CODEX);

  files.add(claudeAt('2.1.360'));
  files.add(codexAt('0.180.0'));
  assert.equal((await finder.find('claude'))?.command, PC_CLAUDE, 'the found copy is still there: the lookup stands');
  finder.forget('claude');
  assert.equal((await finder.find('claude'))?.command, claudeAt('2.1.360'));
  assert.equal((await finder.find('codex'))?.command, PC_CODEX, 'forget drops one CLI\'s lookup only');

  files.add(claudeAt('2.1.361'));
  assert.equal((await finder.find('claude'))?.command, claudeAt('2.1.360'), 'a newer copy alone leaves the cached lookup');
  files.add(retired('claude', '2.1.360'));
  assert.equal((await finder.find('claude'))?.command, claudeAt('2.1.361'), 'retired meanwhile: dropped at its next use, no forget needed');
});

test('a cached own copy that was retired is never handed out again (no new process starts from a copy about to be removed)', async () => {
  const files = new Set([PC_CLAUDE, claudeAt('2.1.360')]);
  const finder = new ExecutableFinder(linux(files));
  assert.equal((await finder.find('claude'))?.command, claudeAt('2.1.360'));
  files.add(retired('claude', '2.1.360'));
  assert.equal((await finder.find('claude'))?.command, PC_CLAUDE, 'every own copy retired: the copy on the PC');
  const pcOnly = new ExecutableFinder(linux(new Set([PC_CLAUDE, `${PROGRAMS}/claude/2.1.360/.retired`])));
  assert.equal((await pcOnly.find('claude'))?.command, PC_CLAUDE, 'a mark outside a found copy changes nothing');
  assert.equal((await pcOnly.find('claude'))?.command, PC_CLAUDE);
});
