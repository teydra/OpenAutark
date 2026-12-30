// The runtime runs in an Electron utility process, whose fs opens every .asar it meets as an archive and keeps it open: on
// Windows a built app in the company folder could then not be deleted while Autark ran. host/own-archives.ts leaves only
// the app's own archives to it. Held here in a real utility process on throwaway folders: without it, one lstat holds the
// file (Electron's behaviour, the reason for the module; when this fails after an Electron update, the module may go);
// with it, the calls of node:fs and the device sync's own scan see a file, let go of it, and the app's own archive is still
// read. Runs in build.yml's Windows job, where Electron is installed and a file held open cannot be deleted.
// Owns: these assertions only. Never: touches anything outside its own temp folder.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const electron = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const from = (file) => JSON.stringify(path.join(root, 'src', ...file.split('/')));
const CALLS = ['lstat', 'longPath', 'statSync', 'readFile', 'readdir', 'sync'];

/** A minimal asar archive with one file `a.txt` (header pickle, then the data), as Electron reads it. */
function asar() {
  const data = Buffer.from('hi\n');
  const json = Buffer.from(JSON.stringify({ files: { 'a.txt': { size: data.length, offset: '0' } } }));
  const padded = Math.ceil(json.length / 4) * 4;
  const head = Buffer.alloc(16 + padded);
  head.writeUInt32LE(4, 0);
  head.writeUInt32LE(padded + 8, 4);
  head.writeUInt32LE(padded + 4, 8);
  head.writeUInt32LE(json.length, 12);
  json.copy(head, 16);
  return Buffer.concat([head, data]);
}

// The child writes its result itself; the main process writes why there is none (its exit code and output), as neither
// process of a windowed program surely has a console to say it on.
const MAIN = `
const { app, utilityProcess } = require('electron');
const disk = require('original-fs');
const say = (text) => disk.appendFileSync(process.env.ASAR_OUT + '.log', text + '\\n');
process.on('uncaughtException', (error) => { say('main: ' + error.stack); app.exit(1); });
app.disableHardwareAcceleration();
app.whenReady().then(() => {
  const child = utilityProcess.fork(process.env.ASAR_CHILD, [], { stdio: 'pipe' });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (data) => say(String(data)));
  child.on('error', (...said) => say('child error: ' + said.join(' ')));
  child.once('exit', (code) => { say('child exit: ' + code); app.exit(0); });
});
`;

const CHILD = `
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { onlyOwnArchives } from ${from('host/own-archives.ts')};
import { Guard, look, walk } from ${from('runtime/devices/files/scan.ts')};

const disk = createRequire(import.meta.url)('original-fs');
const kind = (info) => info.isFile() ? 'file' : info.isDirectory() ? 'folder' : 'other';
const tree = { carries: () => true };
const calls = {
  lstat: async (dir, file) => kind(await fs.promises.lstat(file)),
  longPath: async (dir, file) => kind(fs.lstatSync(path.toNamespacedPath(file))),
  statSync: async (dir, file) => kind(fs.statSync(file)),
  readFile: async (dir, file) => (await fs.promises.readFile(file)).length,
  readdir: async (dir) => (await fs.promises.readdir(path.join(dir, 'resources'), { withFileTypes: true })).map((entry) => [entry.name, kind(entry)]),
  sync: async (dir) => ({ files: await walk(dir, tree), size: (await look(dir, 'resources/app.asar', undefined, new Guard(dir, tree))).size }),
};
async function round(name) {
  const out = {};
  for (const [call, run] of Object.entries(calls)) {
    const dir = path.join(process.env.ASAR_BASE, name, call);
    let saw; try { saw = await run(dir, path.join(dir, 'resources', 'app.asar')); } catch (error) { saw = 'throws ' + (error.code ?? error.message); }
    let gone = true; try { disk.rmSync(dir, { recursive: true }); } catch (error) { gone = error.code; }
    out[call] = { saw, gone };
  }
  return out;
}
const own = path.join(process.resourcesPath, 'default_app.asar');
const before = await round('before');
const on = onlyOwnArchives();
const after = await round('after');
// Node's own lookup: the folder's package.json names the file to load. On Windows it asks by the long form of the path.
let found; try { found = path.relative(own, createRequire(path.join(own, 'x.cjs')).resolve('./')); } catch (error) { found = error.code; }
disk.writeFileSync(process.env.ASAR_OUT, JSON.stringify({ before, on, after, found, own: { kind: kind(fs.statSync(own)), name: typeof JSON.parse(fs.readFileSync(path.join(own, 'package.json'), 'utf8')).name } }));
process.exit(0);
`;

test('a built app in the company folder is a file to the runtime and can be deleted while it runs; its own archive is still read', { skip: process.platform !== 'win32', timeout: 120_000 }, async () => {
  assert.ok(existsSync(electron), 'the Electron binary is installed (node node_modules/electron/install.js)');
  const { build } = await import('esbuild');
  const base = mkdtempSync(path.join(os.tmpdir(), 'autark archives '));
  try {
    for (const round of ['before', 'after']) for (const call of CALLS) {
      const dir = path.join(base, round, call, 'resources');
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, 'app.asar'), asar());
    }
    const main = path.join(base, 'main.cjs');
    const child = path.join(base, 'child.mjs');
    const out = path.join(base, 'out.json');
    writeFileSync(main, MAIN);
    writeFileSync(path.join(base, 'child.ts'), CHILD);
    await build({ entryPoints: [path.join(base, 'child.ts')], outfile: child, bundle: true, platform: 'node', format: 'esm', target: 'node24', external: ['electron'], logLevel: 'warning' });
    const { ELECTRON_RUN_AS_NODE: _node, ...env } = process.env;
    await new Promise((resolve, reject) => execFile(electron, [`--user-data-dir=${path.join(base, 'profile')}`, main],
      { env: { ...env, ASAR_BASE: base, ASAR_CHILD: child, ASAR_OUT: out }, timeout: 90_000, windowsHide: true },
      (error, stdout, stderr) => error || !existsSync(out)
        ? reject(new Error(`no result: ${error?.message ?? ''}\n${stdout}\n${stderr}\n${existsSync(`${out}.log`) ? readFileSync(`${out}.log`, 'utf8') : 'no log'}`)) : resolve()));
    const { before, on, after, found, own } = JSON.parse(readFileSync(out, 'utf8'));

    assert.equal(before.lstat.saw, 'folder', 'Electron alone: an archive is a folder');
    assert.notEqual(before.lstat.gone, true, 'Electron alone: one look, and the build cannot be deleted');
    assert.notEqual(before.sync.gone, true, 'Electron alone: so does the device sync');

    assert.equal(on, true, 'in force in a utility process');
    const size = asar().length;
    assert.deepEqual(after, {
      lstat: { saw: 'file', gone: true },
      longPath: { saw: 'file', gone: true },
      statSync: { saw: 'file', gone: true },
      readFile: { saw: size, gone: true },
      readdir: { saw: [['app.asar', 'file']], gone: true },
      sync: { saw: { files: ['resources/app.asar'], size }, gone: true },
    });
    assert.deepEqual(own, { kind: 'folder', name: 'string' }, 'the app\'s own archive opens as before');
    assert.equal(found, 'main.js', 'Node finds a package inside the app\'s own archive');
  } finally {
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});

test('an own archive is known in each form Windows writes its path, another one in none', { skip: process.platform !== 'win32' }, async () => {
  const { archivesIn } = await import('../../../src/host/own-archives.ts');
  const local = archivesIn(['C:\\Programs\\Autark\\resources']);
  for (const file of ['C:\\Programs\\Autark\\resources\\app.asar', 'c:\\programs\\autark\\RESOURCES\\app.asar', '\\\\?\\C:\\Programs\\Autark\\resources\\app.asar']) assert.equal(local(file), true, file);
  for (const file of ['C:\\Work\\resources\\app.asar', '\\\\?\\C:\\Work\\resources\\app.asar', 'C:\\Programs\\Autark\\resources-old\\app.asar']) assert.equal(local(file), false, file);
  const share = archivesIn(['\\\\server\\share\\Autark\\resources']);
  for (const file of ['\\\\server\\share\\Autark\\resources\\app.asar', '\\\\?\\UNC\\server\\share\\Autark\\resources\\app.asar']) assert.equal(share(file), true, file);
  assert.equal(share('\\\\?\\UNC\\server\\other\\Autark\\resources\\app.asar'), false);
  assert.equal(archivesIn(['\\\\?\\C:\\Programs\\Autark\\resources'])('C:\\Programs\\Autark\\resources\\app.asar'), true, 'a start by the long form');
});

test('every long-running entry of the app opens only its own archives', () => {
  for (const entry of ['main/index.ts', 'runtime/entry-electron.ts', 'runtime/cli.ts']) {
    assert.match(readFileSync(path.join(root, 'src', ...entry.split('/')), 'utf8'), /^onlyOwnArchives\(\);/m, entry);
  }
});
