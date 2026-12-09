import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createNodeHost, linkOpener, pathOpener } from '../../../src/runtime/host-node.ts';

const env = { SystemRoot: 'C:\\Windows' };
const signIn = 'https://auth.example.com/authorize?response_type=code&client_id=abc&redirect_uri=http%3A%2F%2F127.0.0.1%3A5000%2Fcb&scope=openid%20email&state=s1#part';

test('a sign-in link reaches a fixed Windows program whole, as one argument', () => {
  assert.deepEqual(linkOpener(signIn, 'win32', env), { file: 'C:\\Windows\\System32\\rundll32.exe', args: ['C:\\Windows\\System32\\url.dll,FileProtocolHandler', signIn] });
  assert.deepEqual(linkOpener(signIn, 'darwin', env), { file: 'open', args: [signIn] });
  assert.deepEqual(linkOpener(signIn, 'linux', env), { file: 'xdg-open', args: [signIn] });
});

test('only web links open on Windows; other OSes retain mail links', () => {
  assert.equal(linkOpener('http://example.com', 'win32', env)?.args[1], 'http://example.com/');
  assert.equal(linkOpener('mailto:ada@example.com?subject=Hello there', 'win32', env), null);
  assert.equal(linkOpener('mailto:ada@example.com?subject=Hello there', 'linux', env)?.args[0], 'mailto:ada@example.com?subject=Hello%20there');
  for (const other of ['ftp://example.com/a', 'file:///C:/notes.txt', 'example.com', '']) assert.equal(linkOpener(other, 'win32', env), null, other);
});

test('an absolute path goes to Explorer in its Windows form, quoted', () => {
  assert.deepEqual(pathOpener('C:/Users/Ada/Plans, 2027/Q1 & Q2.pdf', 'win32', env),
    { file: 'C:\\Windows\\explorer.exe', args: ['"C:\\Users\\Ada\\Plans, 2027\\Q1 & Q2.pdf"'], verbatim: true });
  assert.deepEqual(pathOpener('/home/ada/a file.pdf', 'linux', env), { file: 'xdg-open', args: ['/home/ada/a file.pdf'] });
  for (const platform of ['win32', 'linux'] as const) assert.equal(pathOpener('notes.txt', platform, env), null, platform);
});

test('the headless host starts the opener without a shell', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wf-opener-'));
  const file = path.join(dir, 'a note.txt');
  writeFileSync(file, 'x');
  const native = createRequire(import.meta.url)('node:child_process') as typeof import('node:child_process');
  const spawned = t.mock.method(native, 'spawn', () => ({ on: () => {}, unref: () => {} })); // nothing is really opened
  syncBuiltinESMExports();
  try {
    const host = createNodeHost({ dataDir: dir, resourcesDir: dir, version: '0.0.0' });
    await host.openExternal(signIn);
    await host.openPath(file);
    await host.openPath(path.join(dir, 'not there.txt'));
    const expected = [linkOpener(signIn)!, pathOpener(file)!];
    assert.deepEqual(spawned.mock.calls.map((c) => c.arguments.slice(0, 2)), expected.map((o) => [o.file, o.args]));
    for (const call of spawned.mock.calls) {
      const [program, , options] = call.arguments as unknown as [string, string[], { shell?: boolean }];
      assert.equal(options.shell, false);
      assert.doesNotMatch(path.basename(program), /^(cmd|powershell|pwsh|sh|bash)(\.exe)?$/i);
    }
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    rmSync(dir, { recursive: true, force: true });
  }
});
