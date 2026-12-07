// KI-Texte 02.12.2026 (runtime/texts): the manifest's format and its safe paths, the standard of a text – the app's own or a
// newer feed copy whose bytes still match –, a look at the feed with a fake GitHub (newer and matching only; a wrong sum, an
// older text or an app outside a text's window is skipped; a broken manifest changes nothing), its 10-minute pace and
// listeners, prune after an app update, and the shipped manifest being current (scripts/texts-manifest.mjs --check).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fitsApp, isTextPath, parseManifest, sha256 } from '../../../src/runtime/texts/manifest.ts';
import { Standards } from '../../../src/runtime/texts/standard.ts';
import { pullFeed, type FeedFetch } from '../../../src/runtime/texts/feed.ts';
import { FEED_MIN_GAP_MS, Texts } from '../../../src/runtime/texts/service.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { MemoryLogger } from '../fakes.ts';
import { clock, memoryDb, tempDir } from '../store/helpers.ts';

const APP_DIR = path.resolve(import.meta.dirname, '../../..');
/** The feed is off until it is signed (texts/standard.ts FEED_TEXTS_APPLY, Felix #404; feed-lock.test.ts covers the off state): these describe how it looked and applied texts, for when it comes back signed. */
const SIGNED_ONLY = 'text feed off until signed (Felix #404)';

function setup(app = '0.3.28') {
  const { dir, cleanup } = tempDir('texts-');
  const resources = path.join(dir, 'resources');
  const data = path.join(dir, 'data');
  mkdirSync(path.join(resources, 'prompts'), { recursive: true });
  mkdirSync(data, { recursive: true });
  const ship = (rel: string, text: string, v: number) => {
    writeFileSync(path.join(resources, ...rel.split('/')), text);
    const file = path.join(resources, 'texts.json');
    const manifest = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { format: 1, texts: {}, tasks: {} };
    manifest.texts[rel] = { v, sha256: sha256(text) };
    writeFileSync(file, JSON.stringify(manifest));
  };
  const db = memoryDb();
  const kv = new KvRepo(db);
  const time = clock();
  const log = new MemoryLogger();
  const standards = new Standards({ resources, data, app, kv, now: () => time.now(), log });
  return { dir, resources, data, ship, kv, time, log, standards, db, cleanup, app };
}

/** A fake GitHub: the manifest and files it serves; anything else is a 404. */
function github(files: Record<string, string>, calls: string[] = []): FeedFetch {
  return async (url) => {
    calls.push(url);
    const rel = url.slice('https://feed.test/'.length);
    const body = files[rel];
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, arrayBuffer: async () => new TextEncoder().encode(body ?? '').buffer as ArrayBuffer };
  };
}

const manifestOf = (texts: Record<string, { text: string; v: number; minApp?: string; maxApp?: string }>, tasks: Record<string, { text: string; v: number; date: string }> = {}) => JSON.stringify({
  format: 1,
  texts: Object.fromEntries(Object.entries(texts).map(([rel, t]) => [rel, { v: t.v, sha256: sha256(t.text), ...(t.minApp ? { minApp: t.minApp } : {}), ...(t.maxApp ? { maxApp: t.maxApp } : {}) }])),
  tasks: Object.fromEntries(Object.entries(tasks).map(([rel, t]) => [rel, { v: t.v, sha256: sha256(t.text), date: t.date }])),
});

test('the manifest: format 1 only, safe paths only, bad entries left out', () => {
  assert.equal(parseManifest({ format: 2, texts: {} }), undefined);
  assert.equal(parseManifest('x'), undefined);
  const parsed = parseManifest({
    format: 1,
    texts: {
      'prompts/standard.md': { v: 3, sha256: 'a'.repeat(64) },
      '../etc/passwd.md': { v: 1, sha256: 'a'.repeat(64) },
      'prompts/../x.md': { v: 1, sha256: 'a'.repeat(64) },
      'other/x.md': { v: 1, sha256: 'a'.repeat(64) },
      'prompts/bad-sum.md': { v: 1, sha256: 'nope' },
      'prompts/zero.md': { v: 0, sha256: 'a'.repeat(64) },
      'tasks/2026-12-03-x.md': { v: 1, sha256: 'a'.repeat(64) },
    },
    tasks: { 'tasks/2026-12-03-x.md': { v: 1, sha256: 'a'.repeat(64), date: '2026-12-03' }, 'tasks/no-date.md': { v: 1, sha256: 'a'.repeat(64) } },
  });
  assert.deepEqual(Object.keys(parsed!.texts), ['prompts/standard.md']);
  assert.deepEqual(Object.keys(parsed!.tasks), ['tasks/2026-12-03-x.md']);
  assert.equal(isTextPath('security/trust/money.md'), true);
  assert.equal(isTextPath('skills/system-prompt/SKILL.md'), true);
  assert.equal(isTextPath('prompts/.hidden.md'), false);
  assert.equal(sha256('a\r\nb'), sha256('a\nb'), 'line ends do not change the sum');
  assert.equal(fitsApp({ minApp: '0.3.28' }, '0.3.27'), false);
  assert.equal(fitsApp({ minApp: '0.3.28', maxApp: '0.3.40' }, '0.3.30'), true);
  assert.equal(fitsApp({ maxApp: '0.3.40' }, '0.3.41'), false);
});

test('a newer matching text from the feed stands; a wrong sum, an older text or one for another app version is skipped', { skip: SIGNED_ONLY }, async () => {
  const t = setup();
  try {
    t.ship('prompts/standard.md', 'shipped standard', 2);
    t.ship('prompts/identity.md', 'shipped identity', 5);
    t.ship('prompts/skills.md', 'shipped skills', 1);
    t.ship('prompts/language.md', 'shipped language', 1);
    const calls: string[] = [];
    const remote = manifestOf({
      'prompts/standard.md': { text: 'feed standard', v: 3 },
      'prompts/identity.md': { text: 'older identity', v: 4 },
      'prompts/skills.md': { text: 'feed skills', v: 2 },
      'prompts/language.md': { text: 'future language', v: 2, minApp: '0.4.0' },
    });
    const fetch = github({ 'texts.json': remote, 'prompts/standard.md': 'feed standard', 'prompts/skills.md': 'tampered skills', 'prompts/identity.md': 'older identity' }, calls);
    const result = await pullFeed({ standards: t.standards, app: t.app, now: () => t.time.now(), log: t.log, fetch, url: 'https://feed.test/' });
    assert.deepEqual(result.changed.map((item) => [item.rel, item.before?.text, item.after.text, item.after.from, item.after.v]), [['prompts/standard.md', 'shipped standard', 'feed standard', 'feed', 3]]);
    assert.equal(t.standards.get('prompts/skills.md')?.text, 'shipped skills', 'a wrong sum is no text');
    assert.equal(t.standards.get('prompts/identity.md')?.text, 'shipped identity', 'an older text is never fetched');
    assert.ok(!calls.some((url) => url.endsWith('prompts/identity.md')));
    assert.ok(!calls.some((url) => url.endsWith('prompts/language.md')), 'a text for a newer app is never fetched');
    assert.equal(t.standards.get('prompts/language.md')?.text, 'shipped language');
    assert.ok(t.log.entries.some((entry) => entry.message === 'feed text skipped'));
  } finally { t.cleanup(); }
});

test('a damaged feed copy falls back to the app\'s own text and is fetched again; an app update that catches up prunes it', { skip: SIGNED_ONLY }, async () => {
  const t = setup();
  try {
    t.ship('prompts/standard.md', 'shipped standard', 2);
    const files = { 'texts.json': manifestOf({ 'prompts/standard.md': { text: 'feed standard', v: 3 } }), 'prompts/standard.md': 'feed standard' };
    await pullFeed({ standards: t.standards, app: t.app, now: () => t.time.now(), log: t.log, fetch: github(files), url: 'https://feed.test/' });
    assert.equal(t.standards.get('prompts/standard.md')?.from, 'feed');
    writeFileSync(t.standards.feedFile('prompts/standard.md'), 'broken on disk');
    t.standards.invalidate();
    assert.deepEqual(t.standards.get('prompts/standard.md'), { text: 'shipped standard', v: 2, from: 'app' });
    const again = await pullFeed({ standards: t.standards, app: t.app, now: () => t.time.now(), log: t.log, fetch: github(files), url: 'https://feed.test/' });
    assert.equal(again.changed[0]?.after.text, 'feed standard', 'the repaired copy');
    // The next release ships v3 itself: the feed copy goes.
    t.ship('prompts/standard.md', 'released standard', 3);
    const fresh = new Standards({ resources: t.resources, data: t.data, app: t.app, kv: t.kv, now: () => t.time.now(), log: t.log });
    assert.deepEqual(fresh.prune(), ['prompts/standard.md']);
    assert.deepEqual(fresh.get('prompts/standard.md'), { text: 'released standard', v: 3, from: 'app' });
    assert.equal(existsSync(fresh.feedFile('prompts/standard.md')), false);
  } finally { t.cleanup(); }
});

test('no network, a deleted manifest or one of another format changes nothing; the error is kept for Settings › AI', { skip: SIGNED_ONLY }, async () => {
  const t = setup();
  try {
    t.ship('prompts/standard.md', 'shipped standard', 2);
    const texts = new Texts({ resources: t.resources, data: t.data, app: t.app, kv: t.kv, now: () => t.time.now(), log: t.log, url: 'https://feed.test/', fetch: github({}) });
    await texts.refresh('timer');
    assert.equal(texts.standard('prompts/standard.md')?.text, 'shipped standard');
    assert.match(texts.status().error ?? '', /HTTP 404/);
    const odd = new Texts({ resources: t.resources, data: t.data, app: t.app, kv: new KvRepo(memoryDb()), now: () => t.time.now(), log: t.log, url: 'https://feed.test/', fetch: github({ 'texts.json': '{"format":7}' }) });
    await odd.refresh('timer');
    assert.match(odd.status().error ?? '', /not a text manifest/);
    const offline = new Texts({ resources: t.resources, data: t.data, app: t.app, kv: new KvRepo(memoryDb()), now: () => t.time.now(), log: t.log, fetch: async () => { throw new Error('getaddrinfo ENOTFOUND'); } });
    await offline.refresh('start');
    assert.equal(offline.standard('prompts/standard.md')?.text, 'shipped standard');
  } finally { t.cleanup(); }
});

test('one look in 10 minutes (a forced one any time); listeners hear only a look that brought something', { skip: SIGNED_ONLY }, async () => {
  const t = setup();
  try {
    t.ship('prompts/standard.md', 'shipped standard', 2);
    const calls: string[] = [];
    const files: Record<string, string> = { 'texts.json': manifestOf({ 'prompts/standard.md': { text: 'shipped standard', v: 2 } }) };
    const texts = new Texts({ resources: t.resources, data: t.data, app: t.app, kv: t.kv, now: () => t.time.now(), log: t.log, url: 'https://feed.test/', fetch: github(files, calls) });
    const heard: string[][] = [];
    texts.onChange((result) => heard.push(result.changed.map((item) => item.rel)));
    await texts.refresh('start');
    await texts.refresh('fold');
    assert.equal(calls.length, 1, 'the second look within 10 minutes is skipped');
    assert.deepEqual(heard, [], 'nothing new, nobody hears');
    files['texts.json'] = manifestOf({ 'prompts/standard.md': { text: 'better standard', v: 3 } });
    files['prompts/standard.md'] = 'better standard';
    await texts.refresh('manual', { force: true });
    assert.deepEqual(heard, [['prompts/standard.md']]);
    t.time.advance(FEED_MIN_GAP_MS);
    await texts.refresh('timer');
    assert.equal(calls.filter((url) => url.endsWith('texts.json')).length, 3);
    assert.deepEqual(texts.status().texts, [{ rel: 'prompts/standard.md', v: 3 }]);
  } finally { t.cleanup(); }
});

test('the shipped manifest names every AI text with its current sum (node scripts/texts-manifest.mjs writes it)', () => {
  execFileSync(process.execPath, [path.join(APP_DIR, 'scripts', 'texts-manifest.mjs'), '--check'], { cwd: APP_DIR, stdio: 'pipe' });
  const manifest = parseManifest(JSON.parse(readFileSync(path.join(APP_DIR, 'resources', 'texts.json'), 'utf8')))!;
  for (const rel of ['prompts/standard.md', 'prompts/language.md', 'prompts/language.english.md', 'security/trust/computer.team.md', 'security/trust/write.team.md', 'skills/system-prompt/SKILL.md']) {
    assert.ok(manifest.texts[rel], `${rel} is in the manifest`);
  }
});
