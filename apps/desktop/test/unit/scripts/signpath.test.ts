// What goes to SignPath and what comes back (scripts/signpath.mjs): our own programs only, unchanged but for the signature.
// Owns: these assertions and their throwaway folders. Never: a real signature, the network or an installed app.
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { OWN_FILES, applyOwn, requireExactly, requireSigned, sameProgram, updateMetadata } from '../../../scripts/signpath.mjs';

/** The smallest 64-bit PE header with a body behind it. */
function program(body: string): Buffer {
  const file = Buffer.concat([Buffer.alloc(512), Buffer.from(body)]);
  file.writeUInt16LE(0x5a4d, 0);
  file.writeUInt32LE(64, 60);
  file.writeUInt32LE(0x4550, 64);
  file.writeUInt16LE(0x20b, 88);
  return file;
}

/** What signing does to a file: zeros up to 8 bytes, the certificate table, its header entry and a checksum. */
function signed(file: Buffer): Buffer {
  const body = Buffer.concat([file, Buffer.alloc((8 - file.length % 8) % 8)]), certificate = Buffer.alloc(24, 7);
  const out = Buffer.concat([body, certificate]);
  out.writeUInt32LE(1234, 88 + 64);
  out.writeUInt32LE(body.length, 88 + 112 + 32);
  out.writeUInt32LE(certificate.length, 88 + 112 + 36);
  return out;
}

function folder(t: TestContext): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'autark-signpath-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function put(root: string, name: string, data: Buffer): void {
  mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
  writeFileSync(path.join(root, name), data);
}

test('a signed program is the submitted one; any other change is refused', () => {
  const file = program('our program'), back = signed(file);
  assert.ok(sameProgram(file, back));
  requireSigned('a.exe', file, back);
  const other = Buffer.from(back);
  other.write('X', 512);
  assert.throws(() => requireSigned('a.exe', file, other), /other content/);
  assert.throws(() => requireSigned('a.exe', file, file), /without a signature/);
  assert.throws(() => requireSigned('a.exe', file, Buffer.concat([back, Buffer.from('x')])), /behind the signature/);
});

test('the request holds four programs, all ours, and SignPath checks name and version of each', () => {
  const names = Object.keys(OWN_FILES).sort();
  assert.deepEqual(names, ['Autark.exe', 'broker/AutarkDesktopBroker.exe', 'broker/schedule/AutarkWakeHelper.exe', 'uninstaller.exe']);
  for (const [file, expected] of [['own-files.xml', names], ['installer.xml', ['autark-windows-x64.exe']]] as const) {
    const entries = [...readFileSync(path.join('signpath', file), 'utf8').matchAll(/<pe-file path="([^"]+)"([^>]*)>/g)];
    assert.deepEqual(entries.map((entry) => entry[1]).sort(), expected, file);
    for (const entry of entries) assert.equal(entry[2], ' product-name="Autark" product-version="${version}"', entry[1]);
  }
});

test('signed programs reach the app folder and the installer\'s own broker; one bad file changes nothing', async (t) => {
  const root = folder(t), at = (name: string) => path.join(root, name);
  const places = Object.entries(OWN_FILES) as [string, string | null][];
  for (const [name, place] of places) {
    put(at('own'), name, program(name));
    put(at('back'), name, signed(program(name)));
    if (place) put(at('app'), place, program(name));
  }
  put(at('back'), 'uninstaller.exe', program('uninstaller.exe'));
  await assert.rejects(applyOwn(at('own'), at('back'), at('app'), at('project')), /uninstaller\.exe without a signature/);
  for (const [name, place] of places) if (place) assert.deepEqual(readFileSync(path.join(at('app'), place)), program(name));
  put(at('back'), 'uninstaller.exe', signed(program('uninstaller.exe')));
  await applyOwn(at('own'), at('back'), at('app'), at('project'));
  for (const [name, place] of places) if (place) assert.deepEqual(readFileSync(path.join(at('app'), place)), signed(program(name)));
  const broker = 'broker/AutarkDesktopBroker.exe';
  assert.deepEqual(readFileSync(path.join(at('project'), 'resources', broker)), signed(program(broker)));
  put(at('own'), 'ffmpeg.dll', program('not ours'));
  await assert.rejects(requireExactly(at('own'), Object.keys(OWN_FILES)), /found .*ffmpeg\.dll/);
});

test('latest.yml names the signed installer, and only if it named the unsigned one', () => {
  const before = Buffer.from('unsigned'), after = Buffer.from('signed bytes');
  const digest = (file: Buffer) => createHash('sha512').update(file).digest('base64');
  const yml = (file: Buffer) => `version: 1.2.3\nfiles:\n  - url: a.exe\n    sha512: ${digest(file)}\n    size: ${file.length}\npath: a.exe\nsha512: ${digest(file)}\n`;
  assert.equal(updateMetadata(yml(before), before, after), yml(after));
  assert.throws(() => updateMetadata(yml(after), before, after), /another installer/);
});
