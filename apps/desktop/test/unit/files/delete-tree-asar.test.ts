// files.delete inside Electron (task 3.4.11): the runtime runs in Electron, whose fs calls `app.asar` a folder, so the
// walk went into the archive and ended in ENOTDIR with the build folder half deleted. The walk runs here in the real
// Electron binary as Node (ELECTRON_RUN_AS_NODE), on a folder holding a real asar archive, and must count the archive as
// one file and delete the whole folder. Skipped where the Electron binary is not installed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..', '..');
const electronPath = path.join(root, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : process.platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron');

/** A minimal asar archive with one file `a.txt` (header pickle, then the data), as Electron reads it. */
function asar(): Buffer {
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

function run(script: string, target: string): Promise<{ code: number | null; out: string }> {
  return new Promise((resolve) => {
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
    const child = spawn(electronPath, [script, target], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '';
    child.stdout.on('data', (chunk) => { out += String(chunk); });
    child.stderr.on('data', (chunk) => { out += String(chunk); });
    child.on('close', (code) => resolve({ code, out }));
  });
}

test('files.delete in Electron removes a built app folder with app.asar completely, the archive counted as one file', { skip: !existsSync(electronPath) && 'no Electron binary' }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'delete-asar-'));
  try {
    const target = path.join(dir, 'old-build');
    await mkdir(path.join(target, 'resources'), { recursive: true });
    await writeFile(path.join(target, 'resources', 'app.asar'), asar());
    await writeFile(path.join(target, 'readme.txt'), 'x');
    const entry = path.join(dir, 'entry.ts');
    await writeFile(entry, [
      `import { planTree, removeTree } from ${JSON.stringify(path.join(root, 'src', 'runtime', 'files', 'delete-tree.ts'))};`,
      'const plan = await planTree(process.argv[2]);',
      'const removal = await removeTree(process.argv[2]);',
      'console.log(JSON.stringify({ plan, removal }));',
    ].join('\n'));
    const script = path.join(dir, 'walk.mjs');
    await build({ entryPoints: [entry], outfile: script, bundle: true, platform: 'node', format: 'esm', target: 'node22', external: ['electron'], logLevel: 'warning' });

    const { code, out } = await run(script, target);
    assert.equal(code, 0, out);
    const { plan, removal } = JSON.parse(out.trim().split('\n').pop() ?? '{}') as { plan: { files: number; folders: number }; removal: { failed?: unknown } };
    assert.deepEqual({ files: plan.files, folders: plan.folders }, { files: 2, folders: 2 }, 'app.asar is one file, not a folder');
    assert.equal(removal.failed, undefined, out);
    assert.equal(existsSync(target), false, 'the folder is gone');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
