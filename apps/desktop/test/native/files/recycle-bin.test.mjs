// files.delete puts things into the Recycle Bin through Electron's shell.trashItem (host op 'trash', main/host-services.ts).
// This holds what that relies on, in the real Electron on Windows, on throwaway folders in the temp folder: a folder is
// either in the Recycle Bin or still whole – never deleted for good –, a junction inside is never followed, and a network
// path or a folder with a file held open is refused. A machine without a Recycle Bin for its temp folder (GitHub's Windows
// runner, 10.12.2026) refuses every folder: then all of it must still be there. Runs in build.yml's Windows job.
// Owns: these assertions only. Never: touches anything outside its own temp folder (and the machine's Recycle Bin).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const electron = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');

const MAIN = `
const { app, shell } = require('electron');
app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const out = {};
  for (const [name, target] of Object.entries(JSON.parse(process.env.TRASH_CASES))) {
    try { await shell.trashItem(target); out[name] = { ok: true }; } catch (error) { out[name] = { ok: false, message: error.message }; }
  }
  process.stdout.write('RESULT ' + JSON.stringify(out) + '\\n', () => app.exit(0));
});
`;

/** Holds `file` open without sharing until killed. */
async function hold(file) {
  const child = spawn('powershell.exe', ['-NoProfile', '-Command', `$f=[IO.File]::Open('${file}','Open','Read','None'); 'held'; Start-Sleep 120`], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', () => reject(new Error('the holder ended'))); });
  return child;
}

test('shell.trashItem on Windows: into the Recycle Bin or still whole, never deleted for good', { skip: process.platform !== 'win32', timeout: 180_000 }, async (t) => {
  assert.ok(existsSync(electron), 'the Electron binary is installed (node node_modules/electron/install.js)');
  const base = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'autark trash ')));
  const mark = path.basename(base).split(' ').pop();
  let holder;
  t.after(() => { holder?.kill(); rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); });
  const make = (name) => {
    const dir = path.join(base, name);
    mkdirSync(dir);
    writeFileSync(path.join(dir, 'a.txt'), 'a');
    writeFileSync(path.join(dir, 'b.txt'), 'b');
    return dir;
  };

  const outside = make('outside');
  const work = make(`work ${mark}`);
  chmodSync(path.join(work, 'a.txt'), 0o444);
  symlinkSync(outside, path.join(work, 'jump'), 'junction');
  const open = make('held open');
  const share = make('on a share');
  const unc = `\\\\localhost\\${share[0]}$${share.slice(2)}`;
  holder = await hold(path.join(open, 'a.txt'));

  const script = path.join(base, 'main.cjs');
  writeFileSync(script, MAIN);
  const cases = { work, open, ...(existsSync(unc) ? { share: unc } : {}) };
  const stdout = execFileSync(electron, [script], { env: { ...process.env, TRASH_CASES: JSON.stringify(cases) }, encoding: 'utf8', timeout: 120_000 });
  const result = JSON.parse(stdout.split('\n').find((line) => line.startsWith('RESULT ')).slice(7));
  t.diagnostic(JSON.stringify(result));

  assert.deepEqual(readdirSync(outside).sort(), ['a.txt', 'b.txt'], 'what the junction points to stays');
  if (result.work.ok) {
    assert.equal(existsSync(work), false);
    const binned = execFileSync('powershell.exe', ['-NoProfile', '-Command', '(New-Object -ComObject Shell.Application).Namespace(10).Items() | ForEach-Object { $_.Name }'], { encoding: 'utf8', timeout: 60_000 });
    assert.ok(binned.includes(`work ${mark}`), `the folder is in the Recycle Bin: ${binned.slice(0, 500)}`);
  } else {
    t.diagnostic('no Recycle Bin here: the folder was refused and has to be whole');
    assert.deepEqual(readdirSync(work).sort(), ['a.txt', 'b.txt', 'jump'], 'refused: nothing of it is deleted');
  }

  assert.equal(result.open.ok, false, 'a folder with a file held open is refused');
  assert.deepEqual(readdirSync(open).sort(), ['a.txt', 'b.txt'], 'and stays whole');
  if (result.share) {
    assert.equal(result.share.ok, false, 'a network path has no Recycle Bin');
    assert.deepEqual(readdirSync(share).sort(), ['a.txt', 'b.txt'], 'and stays whole');
  } else t.diagnostic('no admin share here: the network path was not tried');
});
