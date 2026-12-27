// A watch only names what changed. Merge each partial answer independently and compare with a fresh walk.
// Synthetic events on throwaway folders: no timing or dependence on the platform's watch implementation.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { diskSource } from '../../../src/runtime/devices/folders/disk.ts';
import { WHY, type Listing } from '../../../src/runtime/devices/folders/source.ts';

function folder(t: TestContext) {
  const home = mkdtempSync(path.join(tmpdir(), 'folders-disk-touch-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = path.join(home, 'root');
  const file = (rel: string) => path.join(root, rel);
  const save = (rel: string, text = rel) => {
    mkdirSync(path.dirname(file(rel)), { recursive: true });
    writeFileSync(file(rel), text);
  };
  save('untouched/keep');
  const source = diskSource(root);
  return { file, save, source, outside: path.join(home, 'outside') };
}

async function compare(source: ReturnType<typeof diskSource>) {
  let before = await source.list();
  return async (named: string[], changed: string[] = []) => {
    const paths = new Map<string, boolean>();
    for (const rel of changed) paths.set(rel.normalize('NFC'), false);
    for (const rel of named) paths.set(rel.normalize('NFC'), true);
    const part = await source.list({ paths, before });
    assert.ok(part.at, 'a whole walk would hide mistakes in the partial answer');
    const keep = (rel: string) => !part.at!.some((at) => rel === at || rel.startsWith(at + '/'));
    assert.ok(keep('untouched/keep'));
    const merged: Listing = {
      files: new Map([...before.files].filter(([rel]) => keep(rel))),
      problems: new Map([...before.problems].filter(([rel]) => keep(rel))),
      unread: [...before.unread.filter(keep), ...part.unread].sort(),
    };
    for (const [rel, entry] of part.files) { assert.ok(!keep(rel)); merged.files.set(rel, entry); }
    for (const [rel, reason] of part.problems) { assert.ok(!keep(rel)); merged.problems.set(rel, reason); }
    const all = await source.list();
    all.unread.sort();
    assert.deepEqual(merged, all, JSON.stringify([...paths]));
    before = merged;
    return part;
  };
}

test('a change notification for a folder read does not walk it; for a file only that file is listed', async (t) => {
  const { save, source } = folder(t);
  save('docs/a');
  save('docs/ab');
  const check = await compare(source);
  assert.deepEqual((await check([], ['docs', 'unknown'])).at, []);
  assert.deepEqual((await check([], ['docs', 'docs/a'])).at, ['docs/a']);
  save('docs/a', 'updated');
  save('docs/c');
  assert.equal((await check(['docs/c'], ['docs/a', 'docs'])).files.size, 2);
});

test('trees moved in, renamed in case alone, moved across folders and moved out', async (t) => {
  const { save, file, outside, source } = folder(t);
  save('dest/other');
  const check = await compare(source);
  mkdirSync(path.join(outside, 'below'), { recursive: true });
  writeFileSync(path.join(outside, 'below', 'a'), 'a');
  renameSync(outside, file('Docs'));
  assert.deepEqual((await check(['Docs/below/a', 'Docs'])).at, ['Docs']);
  renameSync(file('Docs'), outside);
  renameSync(outside, file('docs'));
  await check(['docs', 'Docs']);
  renameSync(file('docs'), file('dest/docs'));
  await check(['docs', 'dest/docs'], ['dest']);
  renameSync(file('dest/docs'), outside);
  await check(['dest/docs'], ['dest/docs/below/a']);
});

test('a file becomes a folder, a folder a file, and a missing parent covers its missing child', async (t) => {
  const { save, file, source } = folder(t);
  save('same');
  const check = await compare(source);
  rmSync(file('same'));
  save('same/child');
  await check([], ['same']);
  rmSync(file('same'), { recursive: true });
  save('same');
  await check([], ['same']);
  rmSync(file('same'));
  save('same/child');
  await check(['same']);
  rmSync(file('same'), { recursive: true });
  await check(['same/child']);
});

test('a link at or above the change is never followed or taken for a deletion', async (t) => {
  const { save, file, outside, source } = folder(t);
  save('door/inside');
  const check = await compare(source);
  const before = await source.list();
  renameSync(file('door'), outside);
  writeFileSync(path.join(outside, 'secret'), 'outside');
  symlinkSync(outside, file('door'), 'junction');
  const fallback = await source.list({ before, paths: new Map([['door/inside', true]]) });
  assert.equal(fallback.at, undefined);
  assert.equal(fallback.problems.get('door'), WHY.link);
  assert.ok(!fallback.files.has('door/secret'));
  const part = await check(['door/inside', 'door']);
  assert.deepEqual(part.unread, ['door']);
  assert.deepEqual((await check(['door/secret'])).at, []);
  rmSync(file('door'));
  renameSync(outside, file('door'));
  await check(['door']);
});

for (const [a, b] of [['Read', 'read'], ['é', 'e\u0301']] as const) {
  test(`clash starts and ends: ${a} / ${b}`, async (t) => {
    const { save, file, source } = folder(t);
    save(a + '/a');
    if (existsSync(file(b))) return t.skip('both spellings open the same folder on this disk');
    const check = await compare(source);
    save(b + '/b');
    const clash = await check([b], [a + '/a']);
    assert.equal(clash.problems.get(a), WHY.clash);
    rmSync(file(a), { recursive: true });
    await check([a]);
    save(b + '/b', 'changed');
    await check([], [b + '/b']);
  });
}

test('a non-NFC parent with an ASCII spelling is not mistaken for a missing folder', async (t) => {
  const { save, source } = folder(t);
  save('\u212A/child');
  const check = await compare(source);
  save('\u212A/child', 'updated');
  const part = await check([], ['K/child']);
  assert.ok(part.files.has('K/child'));
});

test('mixed creates, saves and removals in small batches', async (t) => {
  const { save, file, source } = folder(t);
  const check = await compare(source);
  let seed = 193;
  const pick = (n: number) => {
    seed = (seed * 16807) % 2147483647;
    return seed % n;
  };
  for (let round = 0; round < 12; round++) {
    const named: string[] = [];
    const changed: string[] = [];
    for (let i = 0; i < 6; i++) {
      const dir = 'folder' + pick(3);
      const rel = dir + '/file' + pick(5);
      changed.push(dir);
      if (!existsSync(file(rel))) { save(rel); named.push(rel); }
      else if (pick(2)) { rmSync(file(rel)); named.push(rel); }
      else { save(rel, String(round)); changed.push(rel); }
    }
    await check(named, changed);
  }
});

test('a missed parent clash must not turn a file in its other spelling into a deletion', async (t) => {
  const { save, file, source } = folder(t);
  save('e\u0301/child');
  if (existsSync(file('é'))) return t.skip('both spellings open the same folder on this disk');
  const before = await source.list();
  assert.ok(before.files.has('é/child'));
  mkdirSync(file('é'));
  const result = await source.list({ before, paths: new Map([['é/child', true]]) });
  assert.equal(result.at, undefined);
  assert.equal(result.problems.get('é'), WHY.clash);
});
