// KI-Texte 02.12.2026 (runtime/texts), signed since 19.12.2026 (Felix #404): the manifest's format and its safe paths; a look at
// the feed with a fake GitHub and a throwaway key – only what a trusted key signed counts, never an older signed manifest;
// newer, matching and fitting texts only, never a security text; a withdrawn text or key takes its texts back; a damaged copy falls back to the
// app's own; the skills as whole folders; the 10-minute pace and the listeners; and the shipped manifest being current
// (scripts/texts-manifest.mjs --check). No network, no real key: the keys are made here and forgotten with the run.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fitsApp, isTextPath, MAX_MANIFEST_BYTES, parseManifest, placeholdersOf, sha256 } from '../../../src/runtime/texts/manifest.ts';
import { FEED_KEYS } from '../../../src/runtime/texts/feed-keys.ts';
import { openFeed, publicOf, signFeed } from '../../../src/runtime/texts/signature.ts';
import { Standards } from '../../../src/runtime/texts/standard.ts';
import { pullFeed, type FeedFetch } from '../../../src/runtime/texts/feed.ts';
import { FEED_MIN_GAP_MS, Texts } from '../../../src/runtime/texts/service.ts';
import { SkillLibrary } from '../../../src/runtime/skills/service.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { MemoryLogger } from '../fakes.ts';
import { clock, memoryDb, tempDir } from '../store/helpers.ts';

const APP_DIR = path.resolve(import.meta.dirname, '../../..');
const URL_BASE = 'https://feed.test/';
const STANDARD = 'prompts/work.md';
const MONEY = 'security/trust/money.md';

const newKey = (): string => generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const KEY = newKey();
const OTHER = newKey();

interface FeedText { text: string; v: number; minApp?: string; maxApp?: string; uses?: string[]; date?: string }

const payloadOf = (serial: number | undefined, texts: Record<string, FeedText>, tasks: Record<string, FeedText> = {}) => {
  const entries = (from: Record<string, FeedText>) => Object.fromEntries(Object.entries(from).map(([rel, { text, ...entry }]) => [rel, { ...entry, sha256: sha256(text) }]));
  return Buffer.from(JSON.stringify({ format: 1, ...(serial ? { serial } : {}), texts: entries(texts), tasks: entries(tasks) }));
};

/** What the branch `texts-feed` holds after a signing: feed.json and each text under its sum. */
function published(serial: number, texts: Record<string, FeedText>, tasks: Record<string, FeedText> = {}, key = KEY): Record<string, string> {
  const files = Object.fromEntries([...Object.values(texts), ...Object.values(tasks)].map(({ text }) => [`texts/${sha256(text)}.md`, text]));
  return { ...files, 'feed.json': signFeed(payloadOf(serial, texts, tasks), key) };
}

/** A fake GitHub: what it serves now (`files` may be changed between looks); anything else is a 404. */
function github(files: Record<string, string>, calls: string[] = []): FeedFetch {
  return async (url) => {
    const rel = url.slice(URL_BASE.length);
    calls.push(rel);
    const body = files[rel];
    return new Response(body ?? '', { status: body === undefined ? 404 : 200 });
  };
}

function setup(t: TestContext, options: { app?: string; keys?: string[]; tools?: string[] } = {}) {
  const { dir, cleanup } = tempDir('texts-');
  t.after(cleanup);
  const resources = path.join(dir, 'resources');
  const data = path.join(dir, 'data');
  mkdirSync(data, { recursive: true });
  const write = (root: string, rel: string, text: string) => {
    const file = path.join(root, ...rel.split('/'));
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  };
  const ship = (rel: string, text: string, v: number) => {
    write(resources, rel, text);
    const file = path.join(resources, 'texts.json');
    const manifest = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { format: 1, texts: {}, tasks: {} };
    manifest.texts[rel] = { v, sha256: sha256(text) };
    writeFileSync(file, JSON.stringify(manifest));
  };
  const kv = new KvRepo(memoryDb());
  const time = clock();
  const log = new MemoryLogger();
  const deps = {
    resources, data, app: options.app ?? '0.3.28', kv, now: () => time.now(), log,
    keys: options.keys ?? [publicOf(KEY)], knows: (tool: string) => (options.tools ?? []).includes(tool),
  };
  const standards = new Standards(deps);
  const pull = (files: Record<string, string>, calls: string[] = []) => pullFeed({ standards, log, fetch: github(files, calls), url: URL_BASE });
  const feedFiles = () => (existsSync(path.join(data, 'feed')) ? readdirSync(path.join(data, 'feed'), { recursive: true }).map((name) => String(name).replaceAll('\\', '/')).sort() : []);
  const text = (rel = STANDARD) => { const it = standards.get(rel); return it && `${it.from}@${it.v} ${it.text}`; };
  return { resources, data, ship, write, kv, time, log, deps, standards, pull, feedFiles, text };
}

// ── the manifest ────────────────────────────────────────────────────────────────────────────────────────────────────

test('the manifest: format 1 only, safe paths only, bad entries left out', () => {
  assert.equal(parseManifest({ format: 2, texts: {} }), undefined);
  assert.equal(parseManifest('x'), undefined);
  const sum = 'a'.repeat(64);
  const parsed = parseManifest({
    format: 1,
    texts: {
      'prompts/standard.md': { v: 3, sha256: sum, uses: ['{{user_name}}', 'files.delete'] },
      '../etc/passwd.md': { v: 1, sha256: sum },
      'prompts/../x.md': { v: 1, sha256: sum },
      'other/x.md': { v: 1, sha256: sum },
      'prompts/bad-sum.md': { v: 1, sha256: 'nope' },
      'prompts/zero.md': { v: 0, sha256: sum },
      'prompts/odd-use.md': { v: 1, sha256: sum, uses: ['a condition of a later app'] },
      'tasks/2026-12-03-x.md': { v: 1, sha256: sum },
    },
    tasks: { 'tasks/2026-12-03-x.md': { v: 1, sha256: sum, date: '2026-12-03' }, 'tasks/no-date.md': { v: 1, sha256: sum } },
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
  assert.deepEqual(placeholdersOf('{{b}} {{#a}}x{{/a}} {{b}}'), ['{{a}}', '{{b}}']);
});

// ── the signature ───────────────────────────────────────────────────────────────────────────────────────────────────

test('only a manifest signed by a key this app trusts counts: unsigned, forged, altered and foreign ones change nothing', async (t) => {
  const s = setup(t);
  s.ship(STANDARD, 'shipped', 2);
  const texts = { [STANDARD]: { text: 'feed', v: 3 } };
  const good = published(10, texts);
  const envelope = JSON.parse(good['feed.json']!) as { payload: string; signatures: Array<{ key: string; sig: string }> };
  const forged = payloadOf(11, { [STANDARD]: { text: 'forged', v: 9 } });
  const bad: Record<string, string> = {
    unsigned: forged.toString(),
    'no signature': JSON.stringify({ ...envelope, signatures: [] }),
    'another manifest under a good signature': JSON.stringify({ ...envelope, payload: forged.toString('base64') }),
    'a foreign key': signFeed(forged, OTHER),
    'a foreign key under the trusted name': JSON.stringify({ ...JSON.parse(signFeed(forged, OTHER)), signatures: [{ ...JSON.parse(signFeed(forged, OTHER)).signatures[0], key: envelope.signatures[0]!.key }] }),
    'not JSON': '<html>',
  };
  for (const [name, file] of Object.entries(bad)) {
    const calls: string[] = [];
    await assert.rejects(s.pull({ ...good, [`texts/${sha256('forged')}.md`]: 'forged', 'feed.json': file }, calls), /signed file|no signature/, name);
    assert.deepEqual(calls, ['feed.json'], `${name}: no text is asked for`);
    assert.deepEqual([s.text(), s.feedFiles(), s.kv.get('texts-feed', 'state')], ['app@2 shipped', [], undefined], `${name}: nothing here changed`);
  }
  await assert.rejects(s.pull({ ...good, 'feed.json': signFeed(payloadOf(undefined, texts), KEY) }), /serial/, 'signed, but without a serial');
  await s.pull(good);
  assert.equal(s.text(), 'feed@3 feed');
});

test('an older signed manifest is refused; the same one again changes nothing', async (t) => {
  const s = setup(t);
  s.ship(STANDARD, 'shipped', 2);
  const old = published(10, { [STANDARD]: { text: 'old feed', v: 3 } });
  await s.pull(old);
  const now = published(20, { [STANDARD]: { text: 'new feed', v: 4 } });
  await s.pull(now);
  await assert.rejects(s.pull(old), /older than the ones here/);
  assert.equal(s.text(), 'feed@4 new feed');
  assert.deepEqual(await s.pull(now), { changed: [], tasks: [] });
  // a lower version under a newer serial is a person's decision (a text taken back): it counts
  await s.pull(published(21, { [STANDARD]: { text: 'old feed', v: 3 } }));
  assert.equal(s.text(), 'feed@3 old feed');
});

test('an app that holds no feed yet refuses one older than the newest it was built with', async (t) => {
  const s = setup(t);
  s.ship(STANDARD, 'shipped', 2);
  const standards = new Standards({ ...s.deps, floor: 15 });
  const pull = (serial: number) => pullFeed({ standards, log: s.log, fetch: github(published(serial, { [STANDARD]: { text: `feed ${serial}`, v: 3 } })), url: URL_BASE });
  await assert.rejects(pull(14), /older than the ones here/);
  assert.deepEqual([s.text(), s.feedFiles()], ['app@2 shipped', []]);
  await pull(15);
  assert.equal(standards.get(STANDARD)?.text, 'feed 15');
});

test('a key taken out of the app takes its texts with it, and a newer key starts over with its own', async (t) => {
  const s = setup(t);
  s.ship(STANDARD, 'shipped', 2);
  await s.pull(published(50, { [STANDARD]: { text: 'of the lost key', v: 9 } }));
  assert.equal(s.text(), 'feed@9 of the lost key');
  const next = new Standards({ ...s.deps, keys: [publicOf(OTHER)] });
  assert.equal(next.get(STANDARD)?.text, 'shipped', 'before any look');
  assert.deepEqual([next.settle(), s.feedFiles()], [[STANDARD], ['texts']]);
  await pullFeed({ standards: next, log: s.log, fetch: github(published(10, { [STANDARD]: { text: 'of the new key', v: 3 } }, {}, OTHER)), url: URL_BASE });
  assert.equal(next.get(STANDARD)?.text, 'of the new key', 'the lost key\'s high serial does not lock the new key out');
});

test('two keys trusted while one is replaced: either signature opens the feed', () => {
  const keys = [publicOf(KEY), publicOf(OTHER)];
  for (const key of [KEY, OTHER]) assert.equal(openFeed(Buffer.from(signFeed(Buffer.from('x'), key)), keys).payload.toString(), 'x');
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
  assert.throws(() => signFeed(Buffer.from('x'), rsa), /Ed25519/);
});

test('the keys built into the app are readable Ed25519 keys (or none: the feed is off)', () => {
  for (const key of FEED_KEYS) assert.throws(() => openFeed(Buffer.from(JSON.stringify({ ...JSON.parse(signFeed(Buffer.from('x'), KEY)), signatures: [{ key: 'none', sig: '' }] })), [key]), /no signature/);
  assert.equal(new Set(FEED_KEYS).size, FEED_KEYS.length);
});

test('an answer larger than allowed is not read to its end', async (t) => {
  const s = setup(t);
  const step = 64 * 1024;
  const whole = Math.ceil(MAX_MANIFEST_BYTES / step) * 4;
  let sent = 0;
  let stopped = false;
  const body = new ReadableStream<Uint8Array>({
    pull(stream) { if (sent === whole) stream.close(); else { sent += 1; stream.enqueue(new Uint8Array(step)); } },
    cancel() { stopped = true; },
  });
  await assert.rejects(pullFeed({ standards: s.standards, log: s.log, fetch: async () => new Response(body), url: URL_BASE }), /too large/);
  assert.ok(stopped && sent < whole / 2, `${sent} of ${whole} parts were read`);
});

// ── which texts count ───────────────────────────────────────────────────────────────────────────────────────────────

test('a newer matching text from the feed stands; a wrong sum, an older text or one for another app version is skipped', async (t) => {
  const s = setup(t);
  s.ship(STANDARD, 'shipped standard', 2);
  s.ship('prompts/identity.md', 'shipped identity', 5);
  s.ship('prompts/skills.md', 'shipped skills', 1);
  s.ship('prompts/language.md', 'shipped language', 1);
  const calls: string[] = [];
  const files = published(10, {
    [STANDARD]: { text: 'feed standard', v: 3 },
    'prompts/identity.md': { text: 'older identity', v: 4 },
    'prompts/skills.md': { text: 'feed skills', v: 2 },
    'prompts/language.md': { text: 'future language', v: 2, minApp: '0.4.0' },
  });
  files[`texts/${sha256('feed skills')}.md`] = 'tampered skills';
  const result = await s.pull(files, calls);
  assert.deepEqual(result.changed.map((item) => [item.rel, item.before?.text, item.after?.text, item.after?.from, item.after?.v]), [[STANDARD, 'shipped standard', 'feed standard', 'feed', 3]]);
  assert.equal(s.text('prompts/skills.md'), 'app@1 shipped skills', 'a wrong sum is no text');
  assert.equal(s.text('prompts/identity.md'), 'app@5 shipped identity');
  assert.equal(s.text('prompts/language.md'), 'app@1 shipped language');
  assert.deepEqual(calls.sort(), ['feed.json', `texts/${sha256('feed skills')}.md`, `texts/${sha256('feed standard')}.md`].sort(), 'an older text and one for a newer app are never fetched');
  assert.ok(s.log.entries.some((entry) => entry.message === 'feed text skipped'));
});

test('a security text never comes with the feed: signed or not it is not fetched, and one that lies here does not count and goes', async (t) => {
  const s = setup(t);
  s.ship(STANDARD, 'shipped', 2);
  s.ship(MONEY, 'Ask before every payment.', 1);
  const looser = 'Pay what seems right.';
  const calls: string[] = [];
  const result = await s.pull(published(10, { [STANDARD]: { text: 'feed', v: 3 }, [MONEY]: { text: looser, v: 2 }, 'security/trust/extra.md': { text: 'One more.', v: 1 } }), calls);
  assert.deepEqual(result.changed.map((item) => item.rel), [STANDARD]);
  assert.deepEqual([s.text(MONEY), s.text('security/trust/extra.md')], ['app@1 Ask before every payment.', undefined]);
  assert.deepEqual(calls.sort(), ['feed.json', `texts/${sha256('feed')}.md`]);

  const state = s.standards.state();
  s.write(path.join(s.data, 'feed'), `texts/${sha256(looser)}.md`, looser);
  s.kv.set('texts-feed', 'state', { ...state, texts: { ...state.texts, [MONEY]: { v: 2, sha256: sha256(looser) } } }, 1);
  const restarted = new Standards(s.deps);
  assert.equal(restarted.get(MONEY)?.text, 'Ask before every payment.', 'before any look');
  restarted.settle();
  assert.deepEqual([Object.keys(restarted.state().texts), s.feedFiles()], [[STANDARD], ['texts', `texts/${sha256('feed')}.md`]]);
});

test('an older app takes a newer text only when it has every tool and fills every placeholder the text names', async (t) => {
  const s = setup(t, { app: '0.3.20', tools: ['files.delete'] });
  for (const name of ['tool', 'new-tool', 'filled', 'unfilled', 'window']) s.ship(`prompts/${name}.md`, `{{user_name}} ${name}`, 1);
  await s.pull(published(10, {
    'prompts/tool.md': { text: 'new tool', v: 2, uses: ['files.delete'] },
    'prompts/new-tool.md': { text: 'new new-tool', v: 2, uses: ['files.delete', 'files.shred'] },
    'prompts/filled.md': { text: 'new filled {{user_name}}', v: 2, uses: ['{{user_name}}'] },
    'prompts/unfilled.md': { text: 'new unfilled {{mood}}', v: 2, uses: ['{{mood}}', '{{user_name}}'] },
    'prompts/window.md': { text: 'new window', v: 2, maxApp: '0.3.19' },
    'prompts/unknown.md': { text: 'no own copy {{user_name}}', v: 1, uses: ['{{user_name}}'] },
  }));
  const from = (name: string) => s.standards.get(`prompts/${name}.md`)?.from;
  assert.deepEqual(['tool', 'new-tool', 'filled', 'unfilled', 'window', 'unknown'].map(from), ['feed', 'app', 'feed', 'app', 'app', undefined]);
});

test('when a text\'s newest version does not fit this app, the last one that did stays', async (t) => {
  const s = setup(t);
  s.ship(STANDARD, 'shipped', 2);
  await s.pull(published(10, { [STANDARD]: { text: 'fits', v: 3 } }));
  await s.pull(published(11, { [STANDARD]: { text: 'for later apps', v: 4, minApp: '9.0.0' } }));
  assert.equal(s.text(), 'feed@3 fits');
  assert.equal(new Standards(s.deps).settle().length, 0, 'also after a restart');
  // the app that update was for has it: the version held before is gone
  const updated = new Standards({ ...s.deps, app: '9.0.0' });
  await pullFeed({ standards: updated, log: s.log, fetch: github(published(11, { [STANDARD]: { text: 'for later apps', v: 4, minApp: '9.0.0' } })), url: URL_BASE });
  assert.equal(updated.get(STANDARD)?.text, 'for later apps');
  assert.deepEqual(s.feedFiles(), ['skills', 'texts', `texts/${sha256('for later apps')}.md`].filter((name) => name !== 'skills'));
});

test('a text the signed manifest no longer names is taken back: the app\'s own stands again', async (t) => {
  const s = setup(t);
  s.ship(STANDARD, 'shipped', 2);
  await s.pull(published(10, { [STANDARD]: { text: 'feed', v: 3 }, 'prompts/extra.md': { text: 'extra', v: 1 } }));
  assert.equal(s.text('prompts/extra.md'), 'feed@1 extra');
  const result = await s.pull(published(11, {}));
  assert.deepEqual(result.changed.map((item) => [item.rel, item.after?.text]), [[STANDARD, 'shipped'], ['prompts/extra.md', undefined]]);
  assert.deepEqual([s.text(), s.text('prompts/extra.md'), s.feedFiles()], ['app@2 shipped', undefined, ['texts']]);
});

test('a damaged feed copy falls back to the app\'s own text and is fetched again; an app update that catches up removes it', async (t) => {
  const s = setup(t);
  s.ship(STANDARD, 'shipped standard', 2);
  const files = published(10, { [STANDARD]: { text: 'feed standard', v: 3 } });
  await s.pull(files);
  assert.equal(s.text(), 'feed@3 feed standard');
  writeFileSync(s.standards.feedFile({ sha256: sha256('feed standard') }), 'broken on disk');
  s.standards.invalidate();
  assert.equal(s.text(), 'app@2 shipped standard');
  assert.equal((await s.pull(files)).changed[0]?.after?.text, 'feed standard', 'the repaired copy');
  // The next release ships v3 itself: the feed copy goes.
  s.ship(STANDARD, 'released standard', 3);
  const fresh = new Standards(s.deps);
  assert.deepEqual(fresh.settle(), [STANDARD]);
  assert.deepEqual(fresh.get(STANDARD), { text: 'released standard', v: 3, from: 'app' });
  assert.deepEqual(s.feedFiles(), ['texts']);
});

test('GitHub away: the last text from GitHub stands, not the app\'s own – also after a restart', async (t) => {
  const s = setup(t);
  s.ship(STANDARD, 'shipped', 2);
  const texts = (fetch: FeedFetch) => new Texts({ ...s.deps, fetch, url: URL_BASE });
  await texts(github(published(10, { [STANDARD]: { text: 'feed', v: 3 } }))).refresh('start');
  for (const fetch of [github({}), async () => { throw new Error('getaddrinfo ENOTFOUND'); }]) {
    s.time.advance(FEED_MIN_GAP_MS);
    const restarted = texts(fetch);
    restarted.start();
    restarted.stop();
    await restarted.beforeSession();
    assert.equal(restarted.standard(STANDARD)?.text, 'feed');
    assert.match(restarted.status().error ?? '', /HTTP 404|ENOTFOUND/, 'and Settings › AI says why the look failed');
  }
});

test('copies an app before the signature brought never count, and go at the start', (t) => {
  const s = setup(t);
  s.ship(STANDARD, 'shipped', 2);
  s.write(path.join(s.data, 'feed'), STANDARD, 'unsigned');
  s.write(path.join(s.data, 'feed'), 'skills/probe/SKILL.md', 'unsigned skill');
  s.kv.set('texts-feed', 'state', { texts: { [STANDARD]: { v: 9, sha256: sha256('unsigned') } }, tasks: {}, since: '2026-11-15' }, 1);
  assert.equal(s.text(), 'app@2 shipped');
  const texts = new Texts(s.deps);
  texts.start();
  texts.stop();
  assert.deepEqual([texts.standard(STANDARD)?.text, s.feedFiles()], ['shipped', ['skills']]);
  assert.deepEqual(s.standards.state(), { texts: {}, tasks: {}, since: '2026-11-15' }, 'since when this company reads tasks is kept');
});

// ── skills ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test('a changed skill text stands in its whole folder: the skill\'s other files lie beside it, a feed-only skill is offered', async (t) => {
  const s = setup(t);
  const skill = (body: string) => `---\nname: probe\ndescription: A probe.\n---\n\n${body}\n`;
  s.ship('skills/probe/SKILL.md', skill('shipped body'), 1);
  s.ship('skills/probe/more.md', 'shipped more', 1);
  s.write(s.resources, 'skills/probe/scripts/run.mjs', 'run');
  s.ship('skills/other/SKILL.md', skill('other').replace('name: probe', 'name: other'), 1);
  s.ship('skills/loose.md', 'shipped loose', 1);
  const library = () => new SkillLibrary({ paths: { workspace: path.join(s.data, 'ws'), resources: s.resources }, clock: s.time, home: '', feedSkills: () => s.standards.skillsDir() });
  assert.equal(s.standards.skillsDir(), undefined, 'a feed folder from before is not read until this start built it');
  assert.match(library().get('probe')!.body, /shipped body/);
  await s.pull(published(10, { 'skills/probe/SKILL.md': { text: skill('feed body'), v: 2 }, 'skills/added/SKILL.md': { text: skill('added').replace('name: probe', 'name: added'), v: 1 }, 'skills/loose.md': { text: 'feed loose', v: 2 } }));
  assert.match(library().get('probe')!.body, /feed body/);
  assert.match(library().get('added')!.body, /added/);
  assert.match(library().get('other')!.body, /other/);
  const dir = s.standards.skillsDir()!;
  assert.equal(existsSync(path.join(dir, 'loose.md')), false, 'a file right under skills/ is no skill\'s and breaks none');
  assert.deepEqual([readFileSync(path.join(dir, 'probe', 'more.md'), 'utf8'), readFileSync(path.join(dir, 'probe', 'scripts', 'run.mjs'), 'utf8')], ['shipped more', 'run']);
  assert.equal(existsSync(path.join(dir, 'other')), false, 'an unchanged skill is read from the app');
  // only a file beside an unchanged SKILL.md changes
  await s.pull(published(11, { 'skills/probe/more.md': { text: 'feed more', v: 2 } }));
  assert.deepEqual([readFileSync(path.join(dir, 'probe', 'more.md'), 'utf8'), existsSync(path.join(dir, 'added'))], ['feed more', false]);
  assert.match(library().get('probe')!.body, /shipped body/);
});

// ── when it looks ───────────────────────────────────────────────────────────────────────────────────────────────────

test('no signed file yet, or one of another format, changes nothing; the error is kept for Settings › AI', async (t) => {
  const s = setup(t);
  s.ship(STANDARD, 'shipped', 2);
  for (const [files, error] of [[{}, /no signed texts on GitHub yet \(HTTP 404\)/], [{ 'feed.json': '{"format":7}' }, /not a signed file/]] as const) {
    const texts = new Texts({ ...s.deps, kv: new KvRepo(memoryDb()), fetch: github(files), url: URL_BASE });
    await texts.refresh('timer');
    assert.equal(texts.standard(STANDARD)?.text, 'shipped');
    assert.match(texts.status().error ?? '', error);
  }
});

// Live 21.12.2026: "text feed not read … no signed texts on GitHub yet" stood in the log as a warning at every session start.
test('a feed nobody published yet is said once per start and is no warning; a real failure warns, and so does a feed that is gone', async (t) => {
  const s = setup(t);
  s.ship(STANDARD, 'shipped', 2);
  const files: Record<string, string> = {};
  let online = true;
  const served = github(files);
  const start = () => new Texts({ ...s.deps, fetch: async (url, init) => { if (!online) throw new Error('fetch failed'); return served(url, init); }, url: URL_BASE });
  const lines = () => s.log.entries.splice(0).map(({ level, message, data }) => [level, message, data?.error].filter(Boolean).join(': '));
  const NONE_YET = 'info: no texts published on GitHub yet: the app uses its own';
  const texts = start();
  await texts.refresh('session', { force: true });
  await texts.refresh('session', { force: true });
  assert.deepEqual(lines(), [NONE_YET]);
  online = false;
  await texts.refresh('session', { force: true });
  assert.deepEqual(lines(), ['warn: text feed not read: fetch failed']);
  online = true;
  files['feed.json'] = '{"format":7}';
  await texts.refresh('session', { force: true });
  assert.match(lines().join(), /^warn: text feed not read: .*not a signed file/);
  delete files['feed.json'];
  await start().refresh('session', { force: true });
  assert.deepEqual(lines(), [NONE_YET], 'the next start says it again');

  Object.assign(files, published(10, {}));
  const later = start();
  await later.refresh('session', { force: true });
  assert.deepEqual(lines().filter((line) => line.startsWith('warn')), []);
  delete files['feed.json'];
  await later.refresh('session', { force: true });
  assert.deepEqual(lines(), ['warn: text feed not read: no signed texts on GitHub yet (HTTP 404)'], 'it was there once: now it is gone');
});

test('one look in 10 minutes (a forced one any time); listeners hear only a look that brought something', async (t) => {
  const s = setup(t);
  s.ship(STANDARD, 'shipped standard', 2);
  const calls: string[] = [];
  const files = published(10, { [STANDARD]: { text: 'shipped standard', v: 2 } });
  const texts = new Texts({ ...s.deps, fetch: github(files, calls), url: URL_BASE });
  const heard: string[][] = [];
  texts.onChange((result) => heard.push(result.changed.map((item) => item.rel)));
  await texts.refresh('start');
  await texts.beforeSession();
  assert.equal(calls.length, 1, 'the second look within 10 minutes is skipped');
  assert.deepEqual(heard, [], 'nothing new, nobody hears');
  Object.assign(files, published(11, { [STANDARD]: { text: 'better standard', v: 3 } }));
  await texts.refresh('manual', { force: true });
  assert.deepEqual(heard, [[STANDARD]]);
  s.time.advance(FEED_MIN_GAP_MS);
  await texts.beforeSession();
  assert.equal(calls.filter((rel) => rel === 'feed.json').length, 3);
  assert.deepEqual(texts.status().texts, [{ rel: STANDARD, v: 3 }]);
  assert.equal(texts.status().error, undefined);
});

// ── what the app ships ──────────────────────────────────────────────────────────────────────────────────────────────

test('the shipped manifest names every AI text with its current sum (node scripts/texts-manifest.mjs writes it)', () => {
  execFileSync(process.execPath, [path.join(APP_DIR, 'scripts', 'texts-manifest.mjs'), '--check'], { cwd: APP_DIR, stdio: 'pipe' });
  const manifest = parseManifest(JSON.parse(readFileSync(path.join(APP_DIR, 'resources', 'texts.json'), 'utf8')))!;
  for (const rel of ['prompts/work.md', 'prompts/work-undo.md', 'prompts/company-how.md', 'skills/team/SKILL.md', 'skills/team/system-md.md']) {
    assert.ok(manifest.texts[rel], `${rel} is in the manifest`);
  }
});
