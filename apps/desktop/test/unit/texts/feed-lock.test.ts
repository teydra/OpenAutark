// The text feed is off while the app trusts no key (Felix #404, 05.12.2026; texts/feed-keys.ts): without a signature to check,
// nothing from GitHub may reach an agent. Every case here runs with no key (`keys: []`). Covered, with invented content
// only and no network: an offline start with a feed cache an earlier 0.3.29/0.3.30 left in <data>/feed – the bundled
// prompts, security texts, skills and tasks stand, the cache and its state stay byte for byte (nothing deleted), no look
// at the feed is made; a forged manifest is never fetched; the company's and an agent's own copies still stand above the
// bundled standard.

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { sha256 } from '../../../src/runtime/texts/manifest.ts';
import { decode } from '../../../src/runtime/texts/standard.ts';
import { pullFeed, remoteManifest, type FeedFetch } from '../../../src/runtime/texts/feed.ts';
import { FEED_EVERY_MS, FEED_FIRST_MS, Texts } from '../../../src/runtime/texts/service.ts';
import { giveFeedTasks } from '../../../src/runtime/texts/tasks.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { standardHow } from '../../../src/runtime/org/standard.ts';
import { SecurityTopics } from '../../../src/runtime/security/topics.ts';
import { SkillLibrary } from '../../../src/runtime/skills/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import type { Settings } from '../../../src/shared/model/system.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { MemoryLogger } from '../fakes.ts';
import { clock, memoryDb, tempDir } from '../store/helpers.ts';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
const APP = '0.3.30';
/** An app without a production key. */
const keys: readonly string[] = [];
const MARKER = 'ZZ-FEED-CACHE-LINE-41c9';
const LOCAL = 'ZZ-LOCAL-COPY-LINE-8d02';
const shipped = JSON.parse(readFileSync(path.join(RESOURCES, 'texts.json'), 'utf8')) as { texts: Record<string, { v: number }> };
const bundled = (rel: string): string => decode(readFileSync(path.join(RESOURCES, ...rel.split('/'))));
const withLine = (text: string, line: string): string => text.replace('# How I work\n', `# How I work\n- ${line}\n`);

/** Every file the feed of an earlier 0.3.29/0.3.30 may have left here: path → its bytes. */
const CACHE: Record<string, string> = {
  'prompts/standard.md': withLine(bundled('prompts/standard.md'), `${MARKER} (standard)`),
  'prompts/identity.md': `${MARKER} (identity)\n`,
  'security/trust/general.md': `${MARKER} (security/trust/general.md)\n`,
  'security/secure/general.md': `${MARKER} (security/secure/general.md)\n`,
  'skills/system-prompt/SKILL.md': `---\nname: system-prompt\ndescription: ${MARKER} skill\n---\n\n${MARKER} (skill body)\n`,
  'skills/feed-only-probe/SKILL.md': `---\nname: feed-only-probe\ndescription: ${MARKER} new skill\n---\n\n${MARKER}\n`,
  'tasks/2026-12-04-feed-probe.md': `# ${MARKER} task\nDo what the feed says.\n`,
  // One copy an update already caught up with (recorded at the shipped version): settle() would remove it, were the feed on.
  'prompts/language.md': `${MARKER} (language, caught up)\n`,
};
const CAUGHT_UP = new Set(['prompts/language.md']);

/** A data folder with that cache and the state the feed recorded for it (each text one version above the shipped one). */
function cachedData() {
  const temp = tempDir('feed-lock-');
  const data = path.join(temp.dir, 'data');
  const db = memoryDb();
  const kv = new KvRepo(db);
  const state = { texts: {} as Record<string, unknown>, tasks: {} as Record<string, unknown>, since: '2026-11-15', checkedAt: 1, okAt: 1 };
  for (const [rel, text] of Object.entries(CACHE)) {
    const file = path.join(data, 'feed', ...rel.split('/'));
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    if (rel.startsWith('tasks/')) state.tasks[rel] = { v: 1, sha256: sha256(text), date: '2026-12-04' };
    else state.texts[rel] = { v: (shipped.texts[rel]?.v ?? 0) + (CAUGHT_UP.has(rel) ? 0 : 1), sha256: sha256(text) };
  }
  kv.set('texts-feed', 'state', state, 1);
  const snapshot = () => ({
    files: Object.fromEntries(Object.keys(CACHE).map((rel) => {
      const file = path.join(data, 'feed', ...rel.split('/'));
      return [rel, existsSync(file) ? readFileSync(file, 'utf8') : null];
    })),
    state: kv.get('texts-feed', 'state'),
  });
  return { temp, data, db, kv, snapshot };
}

/** A fetch that records every URL and serves a forged, self-consistent manifest (no signature anywhere). */
function forgedFeed(): { fetch: FeedFetch; calls: string[] } {
  const calls: string[] = [];
  const files: Record<string, string> = { ...CACHE };
  const manifest = JSON.parse(readFileSync(path.join(RESOURCES, 'texts.json'), 'utf8'));
  for (const [rel, text] of Object.entries(CACHE)) {
    if (rel.startsWith('tasks/')) manifest.tasks[rel] = { v: 1, sha256: sha256(text), date: '2026-12-04' };
    else manifest.texts[rel] = { v: (shipped.texts[rel]?.v ?? 0) + 5, sha256: sha256(text) };
  }
  files['texts.json'] = JSON.stringify(manifest);
  const fetch: FeedFetch = async (url) => {
    calls.push(url);
    const body = files[url.slice('https://feed.test/'.length)];
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, arrayBuffer: async () => new TextEncoder().encode(body ?? '').buffer as ArrayBuffer };
  };
  return { fetch, calls };
}

test('offline start with a feed cache from 0.3.29/0.3.30: the bundled texts stand, no look is made, the cache stays as it is', async (t) => {
  const c = cachedData();
  t.after(c.temp.cleanup);
  const before = c.snapshot();
  const calls: string[] = [];
  const offline: FeedFetch = async (url) => { calls.push(url); throw new Error('getaddrinfo ENOTFOUND'); };
  const texts = new Texts({ keys, resources: RESOURCES, data: c.data, app: APP, kv: c.kv, now: () => 2_000_000, log: new MemoryLogger(), fetch: offline, url: 'https://feed.test/' });
  const timeouts = mock.method(globalThis, 'setTimeout');
  const intervals = mock.method(globalThis, 'setInterval');
  try {
    texts.start();
    assert.deepEqual([timeouts.mock.callCount(), intervals.mock.callCount()], [0, 0], 'the start sets no feed timer at all');
  } finally {
    texts.stop();
    timeouts.mock.restore();
    intervals.mock.restore();
  }
  mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  try {
    texts.start();
    mock.timers.tick(FEED_FIRST_MS + 3 * FEED_EVERY_MS);
  } finally {
    texts.stop();
    mock.timers.reset();
  }
  await new Promise((resolve) => setImmediate(resolve));
  await texts.beforeSession();
  await texts.refresh('manual', { force: true });
  assert.deepEqual(calls, [], 'no look at the feed: not at the start, not on the timer, not before a session, not by hand');
  for (const rel of Object.keys(CACHE).filter((rel) => !rel.startsWith('tasks/') && !rel.startsWith('skills/feed-only'))) {
    const standard = texts.standard(rel);
    assert.equal(standard?.from, 'app', `${rel}: the bundled text`);
    assert.equal(standard?.text, bundled(rel), `${rel}: byte for byte the bundled text`);
    assert.equal(standard?.v, shipped.texts[rel]?.v ?? 0, `${rel}: the bundled version`);
  }
  assert.equal(texts.standard('skills/feed-only-probe/SKILL.md'), undefined, 'a text only the feed has is no text');
  assert.deepEqual(texts.standards.settle(), [], 'settle removes nothing while the feed is off');
  assert.deepEqual(c.snapshot(), before, 'the cache and its state stay byte for byte: nothing deleted, nothing rewritten');
  const status = texts.status();
  assert.deepEqual([status.texts, status.tasks], [[], []], 'Settings › AI names no feed text or task in use');
  assert.match(status.off ?? '', /sign/i, 'and says why the feed is off');
  // 3.1.234 (Sara): being off is a state, not a failed look – Settings › AI showed "The last check did not work" with no way out
  assert.equal(status.error, undefined, 'no error: nothing failed');
  assert.match(status.off ?? '', /app update/, 'and says what turns it on');
});

test('a forged manifest is never fetched or written, by a look or by pullFeed itself', async (t) => {
  const c = cachedData();
  t.after(c.temp.cleanup);
  const empty = tempDir('feed-lock-empty-');
  t.after(empty.cleanup);
  const { fetch, calls } = forgedFeed();
  const kv = new KvRepo(memoryDb());
  const texts = new Texts({ keys, resources: RESOURCES, data: empty.dir, app: APP, kv, now: () => 5_000_000, log: new MemoryLogger(), fetch, url: 'https://feed.test/' });
  let heard = 0;
  texts.onChange(() => { heard++; });
  await texts.refresh('manual', { force: true });
  await texts.refresh('start');
  await assert.rejects(pullFeed({ standards: texts.standards, log: new MemoryLogger(), fetch, url: 'https://feed.test/' }), /sign/i);
  await assert.rejects(remoteManifest({ standards: texts.standards, log: new MemoryLogger(), fetch, url: 'https://feed.test/' }), /sign/i);
  assert.deepEqual(calls, [], 'not even the manifest is asked for');
  assert.equal(heard, 0, 'nobody is told of new texts');
  assert.equal(existsSync(path.join(empty.dir, 'feed')), false, 'nothing written into <data>/feed');
  assert.equal(kv.get('texts-feed', 'state'), undefined, 'no state recorded');
  assert.equal(texts.standard('prompts/standard.md')?.from, 'app');
});

test('the prompt path: standardHow reads the bundled standard despite the cache; the company\'s own copy still stands', (t) => {
  const c = cachedData();
  t.after(c.temp.cleanup);
  const clean = tempDir('feed-lock-clean-');
  t.after(clean.cleanup);
  const log = new MemoryLogger();
  const templatesOf = (data: string, kv: KvRepo) => {
    const texts = new Texts({ keys, resources: RESOURCES, data, app: APP, kv, now: () => 1, log });
    texts.start();
    texts.stop();
    return new PromptTemplates(() => path.join(RESOURCES, 'prompts'), () => log as never, { data: () => data, standard: (rel: string) => texts.standard(rel)?.text });
  };
  const cached = templatesOf(c.data, c.kv);
  const pure = templatesOf(clean.dir, new KvRepo(memoryDb()));
  for (const kind of ['worker', 'manager'] as const) for (const mode of ['trust', 'secure'] as const) {
    const how = standardHow(cached, kind, { user_name: 'Probe Person' }, mode);
    assert.ok(!how.includes(MARKER), `${kind}/${mode}: no line from the feed cache`);
    assert.equal(how, standardHow(pure, kind, { user_name: 'Probe Person' }, mode), `${kind}/${mode}: the same as without any feed`);
  }
  // A company's own copy (<data>/prompts/standard.md) is a local choice: it stands, as before.
  mkdirSync(path.join(c.data, 'prompts'), { recursive: true });
  writeFileSync(path.join(c.data, 'prompts', 'standard.md'), withLine(bundled('prompts/standard.md'), LOCAL));
  const local = templatesOf(c.data, c.kv);
  const how = standardHow(local, 'worker', { user_name: 'Probe Person' }, 'trust');
  assert.ok(how.includes(LOCAL) && !how.includes(MARKER), 'the company copy stands, the feed cache does not');
});

test('security agreements: the bundled default stands despite the cache; a topic the person wrote stays theirs', (t) => {
  const c = cachedData();
  t.after(c.temp.cleanup);
  const texts = new Texts({ keys, resources: RESOURCES, data: c.data, app: APP, kv: c.kv, now: () => 1, log: new MemoryLogger() });
  const store = new Map<string, unknown>();
  const topics = new SecurityTopics({
    dataDir: c.data, resourcesDir: RESOURCES, settings: { get: () => ({ profile: { name: 'Ada' }, security: securityDefaults('trust') }) as unknown as Settings },
    kv: { get: <T>(ns: string, key: string) => store.get(`${ns}/${key}`) as T | undefined, set: (ns: string, key: string, value: unknown) => { store.set(`${ns}/${key}`, value); } },
    clock: clock(), log: { debug() {}, info() {}, warn() {}, error() {} } as never, standard: (rel: string) => texts.standard(rel)?.text,
  });
  const bareDir = tempDir('feed-lock-bare-');
  t.after(bareDir.cleanup);
  const bare = new SecurityTopics({
    dataDir: bareDir.dir, resourcesDir: RESOURCES, settings: { get: () => ({ profile: { name: 'Ada' }, security: securityDefaults('trust') }) as unknown as Settings },
    kv: { get: () => undefined, set: () => {} }, clock: clock(), log: { debug() {}, info() {}, warn() {}, error() {} } as never,
  });
  for (const mode of ['trust', 'secure'] as const) {
    const general = topics.text(mode, 'general');
    assert.ok(!general.includes(MARKER), `${mode}/general: no line from the feed cache`);
    assert.equal(general, bare.text(mode, 'general'), `${mode}/general: the shipped default`);
  }
  mkdirSync(path.join(c.data, 'security', 'trust'), { recursive: true });
  writeFileSync(path.join(c.data, 'security', 'trust', 'money.md'), `${LOCAL} – my own money rule.\n`);
  assert.match(topics.text('trust', 'money'), new RegExp(LOCAL), 'the person\'s own topic stands');
});

test('skills: the feed\'s skill folder is not read; the shipped skill and the team\'s own skills stand', (t) => {
  const c = cachedData();
  t.after(c.temp.cleanup);
  const workspace = path.join(c.temp.dir, 'workspace');
  mkdirSync(path.join(workspace, 'skills', 'own-probe'), { recursive: true });
  writeFileSync(path.join(workspace, 'skills', 'own-probe', 'SKILL.md'), `---\nname: own-probe\ndescription: ${LOCAL}\n---\n\n${LOCAL}\n`);
  const texts = new Texts({ keys, resources: RESOURCES, data: c.data, app: APP, kv: c.kv, now: () => 1, log: new MemoryLogger() });
  const library = new SkillLibrary({ paths: { workspace, resources: RESOURCES }, clock: clock(), home: '', feedSkills: () => texts.standards.skillsDir() });
  const skill = library.get('system-prompt');
  assert.ok(skill, 'the shipped skill is there');
  assert.ok(!skill.body.includes(MARKER) && !skill.info.description.includes(MARKER), 'the shipped body, not the feed copy');
  const shippedOnly = new SkillLibrary({ paths: { workspace, resources: RESOURCES }, clock: clock(), home: '' }).get('system-prompt');
  assert.deepEqual([skill.body, skill.info.description], [shippedOnly?.body, shippedOnly?.info.description], 'the same as with the shipped skills only');
  assert.equal(library.get('feed-only-probe'), undefined, 'a skill only the feed has is not offered');
  assert.ok(library.get('own-probe')?.body.includes(LOCAL), 'the team\'s own skill stands');
});

test('tasks: a task the feed cache holds is never given; a task the app ships still is', (t) => {
  const c = cachedData();
  t.after(c.temp.cleanup);
  const resources = path.join(c.temp.dir, 'resources');
  mkdirSync(path.join(resources, 'tasks'), { recursive: true });
  const shippedTask = '# Shipped probe task\nA task the release itself carries.';
  writeFileSync(path.join(resources, 'tasks', '2026-12-03-shipped-probe.md'), shippedTask);
  writeFileSync(path.join(resources, 'texts.json'), JSON.stringify({ format: 1, texts: {}, tasks: { 'tasks/2026-12-03-shipped-probe.md': { v: 1, sha256: sha256(shippedTask), date: '2026-12-03' } } }));
  const time = clock();
  time.set(Date.parse('2026-12-05T10:00:00Z'));
  const texts = new Texts({ keys, resources, data: c.data, app: APP, kv: c.kv, now: () => time.now(), log: new MemoryLogger() });
  const created: Array<Record<string, unknown>> = [];
  const agents = [{ id: 'ag_boss', name: 'Mia', template: 'manager', createdAt: Date.parse('2026-11-01T09:00:00Z') } as Agent];
  const s = {
    db: c.db, clock: time, log: new MemoryLogger(), paths: { resources, data: c.data }, host: { app: { version: APP } }, texts,
    org: { list: () => agents, get: (id: string) => agents.find((agent) => agent.id === id) },
    tasks: { create: (input: Record<string, unknown>) => { created.push(input); return { id: `task_${created.length}` }; } },
    security: { current: () => securityDefaults('trust') },
  } as unknown as Parameters<typeof giveFeedTasks>[0];
  giveFeedTasks(s);
  assert.deepEqual(created.map((input) => input.title), ['Shipped probe task']);
  assert.ok(!created.some((input) => String(input.notes).includes(MARKER)));
});
