// The standard of each AI text: shipped copy, feed copy and the fallback between them, offline.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { sha256 } from '../../../src/runtime/texts/manifest.ts';
import { Standards, strictText, type FeedState } from '../../../src/runtime/texts/standard.ts';

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function make(app = '0.3.28', manifest = true) {
  const root = mkdtempSync(path.join(tmpdir(), 'texts-standard-test-'));
  dirs.push(root);
  const resources = path.join(root, 'resources');
  const data = path.join(root, 'data');
  for (const [rel, text] of [['prompts/a.md', 'shipped a\n'], ['security/trust/x.md', 'shipped x\n']] as const) {
    mkdirSync(path.dirname(path.join(resources, ...rel.split('/'))), { recursive: true });
    writeFileSync(path.join(resources, ...rel.split('/')), text);
  }
  if (manifest) writeFileSync(path.join(resources, 'texts.json'), JSON.stringify({ format: 1, texts: { 'prompts/a.md': { v: 1, sha256: sha256('shipped a\n') }, 'security/trust/x.md': { v: 1, sha256: sha256('shipped x\n') } }, tasks: {} }));
  let stored: unknown;
  const kv = { get: <T>() => stored as T | undefined, set: (_ns: string, _key: string, value: unknown) => { stored = value; } };
  const standards = new Standards({ resources, data, app, kv, now: () => 5, feedTexts: { has: (rel: string) => /^(?:prompts|skills)\//.test(rel) } });
  const put = (text: string) => {
    mkdirSync(standards.objectDir(), { recursive: true });
    writeFileSync(standards.objectFile(sha256(text))!, text);
    return sha256(text);
  };
  return { root, resources, data, standards, put, kv };
}

test('shipped text without and with a usable feed copy', () => {
  const { standards, put } = make();
  assert.deepEqual(standards.get('prompts/a.md'), { text: 'shipped a\n', v: 1, from: 'app' });
  const state: FeedState = { texts: { 'prompts/a.md': { v: 2, sha256: put('fed a\n') } }, tasks: {} };
  standards.saveState(state);
  standards.invalidate();
  assert.deepEqual(standards.get('prompts/a.md'), { text: 'fed a\n', v: 2, from: 'feed' });
  assert.equal(standards.version('prompts/a.md'), 2);
});

test('fallback to the shipped text: missing or damaged object, older, other app version, paths the feed may not bring', () => {
  const { standards, put, data } = make();
  const sum = put('fed\n');
  const cases: Array<[string, FeedState['texts']]> = [
    ['missing object', { 'prompts/a.md': { v: 2, sha256: sha256('absent\n') } }],
    ['same version', { 'prompts/a.md': { v: 1, sha256: sum } }],
    ['app too old for it', { 'prompts/a.md': { v: 2, sha256: sum, minApp: '0.4.0' } }],
    ['app too new for it', { 'prompts/a.md': { v: 2, sha256: sum, maxApp: '0.3.1' } }],
    ['security path named in the state', { 'security/trust/x.md': { v: 2, sha256: sum } }],
    ['not a sum', { 'prompts/a.md': { v: 2, sha256: '../../../etc/passwd' } }],
    ['odd entry', { 'prompts/a.md': { v: 'x', sha256: sum } as never }],
  ];
  for (const [name, texts] of cases) {
    standards.saveState({ texts, tasks: {} });
    standards.invalidate();
    assert.equal(standards.get('prompts/a.md')?.from, 'app', name);
    assert.equal(standards.get('security/trust/x.md')?.text, 'shipped x\n', name);
  }
  assert.equal(existsSync(path.join(data, 'feed', 'prompts')), false);
  assert.equal(standards.get('prompts/con.md'), undefined);
  assert.equal(standards.get('../x.md'), undefined);
});

test('an install without a manifest reads every text as version 0; an unusable state reads as empty', () => {
  const { standards, kv } = make('0.3.28', false);
  assert.deepEqual(standards.get('prompts/a.md'), { text: 'shipped a\n', v: 0, from: 'app' });
  kv.get = () => 'not an object' as never;
  assert.deepEqual(standards.state(), { texts: {}, tasks: {} });
  kv.get = () => { throw new Error('store broken'); };
  assert.deepEqual(standards.state(), { texts: {}, tasks: {} });
});

test('state() is a copy: editing it changes the store only through saveState', () => {
  const { standards, put } = make();
  standards.saveState({ texts: { 'prompts/a.md': { v: 2, sha256: put('x\n') } }, tasks: {} });
  const copy = standards.state();
  copy.texts['prompts/a.md']!.v = 99;
  delete copy.texts['prompts/a.md'];
  assert.equal(standards.state().texts['prompts/a.md']?.v, 2);
});

test('prune drops names the app caught up with or that no longer hold, deletes no file, keeps good ones', () => {
  const { standards, put } = make();
  const good = put('good\n');
  const old = put('old\n');
  standards.saveState({ texts: { 'prompts/a.md': { v: 1, sha256: old }, 'security/trust/x.md': { v: 5, sha256: good } }, tasks: {} });
  assert.deepEqual(standards.prune().sort(), ['prompts/a.md', 'security/trust/x.md']);
  assert.deepEqual(standards.state().texts, {});
  assert.ok(existsSync(standards.objectFile(old)!) && existsSync(standards.objectFile(good)!), 'objects stay');
  assert.deepEqual(standards.unreferenced().files.sort(), [`${good}.md`, `${old}.md`].sort());
  standards.saveState({ texts: { 'prompts/a.md': { v: 3, sha256: good } }, tasks: {} });
  assert.deepEqual(standards.prune(), []);
  assert.equal(standards.unreferenced().files.length, 1);
});

test('strictText accepts valid UTF-8 and refuses invalid bytes and NUL', () => {
  assert.equal(strictText(Buffer.from('Grüße ✓\n')), 'Grüße ✓\n');
  assert.equal(strictText(new Uint8Array([0xc3, 0x28])), undefined);
  assert.equal(strictText(Buffer.from('a\u0000')), undefined);
});
