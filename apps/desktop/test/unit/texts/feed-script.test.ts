// scripts/texts-feed.mjs – from the texts on main to the branch every app reads, with a throwaway key and a remote on this
// disk: what the signer is shown, who may sign, what is refused before it is published, and that an app takes the result.
// Git's local transport needs sh.exe, which Windows Smart App Control can block; there those tests skip and run on Linux.
// Owns: these assertions only. Never: the network, a real key, or a write to the real repository (it only greps it for keys).

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createPrivateKey, generateKeyPairSync } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { FEED_KEYS } from '../../../src/runtime/texts/feed-keys.ts';
import { sha256, type Manifest } from '../../../src/runtime/texts/manifest.ts';
import { Texts } from '../../../src/runtime/texts/service.ts';
import { keyId, openFeed, publicOf, signFeed } from '../../../src/runtime/texts/signature.ts';
import { fixture } from '../context/fixture.ts';

interface Feed { manifest: Manifest & { serial: number }; commit?: string; key: string }
interface Where { repo?: string; keys?: string[]; remote?: string }
interface Script {
  signInto(out: string, options: Where & { pem?: string; now?: number }): void;
  check(out: string, before: Feed | undefined, options: Where): Feed;
  publish(out: string, options: Where & { first?: boolean }): { commit: string; serial: number };
  published(repo: string, options: Where): { head?: string; feed?: Feed };
  floor(repo: string, options: Where): number;
  show(options: Where & { web?: string }): { on: boolean; changed: boolean; text: string };
  release(options: Where & { pem?: string; commit?: string; now?: number }): { main: string; shown: { on: boolean; changed: boolean; text: string }; code: string; commit?: string; serial?: number };
  pemOf(value?: string): string;
  newer(here: unknown, there: unknown): string[];
}
const DESKTOP = path.resolve(import.meta.dirname, '../../..');
const FILE = path.join(DESKTOP, 'scripts', 'texts-feed.mjs');
const script = await import(new URL('../../../scripts/texts-feed.mjs', import.meta.url).href) as Script;
const { build } = await import(new URL('../../../scripts/texts-manifest.mjs', import.meta.url).href) as { build(previous: unknown, options: { root: string; app?: string }): Manifest };
const newKey = () => generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
const KEY = newKey();
const keys = [publicOf(KEY)];
const HOW = 'prompts/standard.md';
/** The app version both the manifest and the app below use: a changed prompt gets minApp = the build's version, so a fixed one keeps the test true across version bumps. */
const APP = '0.3.69';
const skip = (() => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'texts-probe-'));
  try {
    const works = [['init', '-q', '--bare', 'o.git'], ['ls-remote', './o.git']].every((args) => spawnSync('git', args, { cwd: dir, windowsHide: true }).status === 0);
    return works ? false : 'git cannot use its local transport on this PC';
  } finally { rmSync(dir, { recursive: true, force: true }); }
})();

/** A repository with AI texts and its remote; `commit` is a push to main. */
function repository(t: TestContext) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'texts-feed-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const repo = path.join(dir, 'repo');
  const resources = path.join(repo, 'apps', 'desktop', 'resources');
  const git = (...args: string[]): string => {
    const result = spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  mkdirSync(resources, { recursive: true });
  git('init', '-q', '-b', 'main');
  git('init', '-q', '--bare', path.join(dir, 'remote.git'));
  git('remote', 'add', 'origin', path.join(dir, 'remote.git'));
  let runs = 0;
  return {
    dir, repo, resources, git,
    commit(files: Record<string, string>): string {
      for (const [rel, text] of Object.entries(files)) {
        const full = rel.startsWith('/') ? path.join(repo, rel) : path.join(resources, rel);
        mkdirSync(path.dirname(full), { recursive: true });
        writeFileSync(full, text);
      }
      const file = path.join(resources, 'texts.json');
      writeFileSync(file, `${JSON.stringify(build(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined, { root: resources, app: APP }), null, 1)}\n`);
      git('add', '-A');
      git('commit', '-q', '-m', 'texts');
      return git('rev-parse', 'HEAD');
    },
    sign(now: number, pem = KEY): string {
      const out = path.join(dir, `out${++runs}`);
      script.signInto(out, { repo, pem, keys: [publicOf(pem)], now });
      return out;
    },
  };
}

test('approved texts reach an app: signed, published, taken by the app that trusts the key', { skip }, async (t) => {
  const h = repository(t);
  const first = h.commit({ [HOW]: '# How I work\nOne.\n', 'skills/cut/SKILL.md': '---\nname: cut\n---\nCut.\n' });
  const shipped = path.join(h.dir, 'app');
  cpSync(h.resources, shipped, { recursive: true });
  assert.deepEqual(script.publish(h.sign(1_000_000), { repo: h.repo, keys }).serial, 1000);
  const second = h.commit({ [HOW]: '# How I work\nTwo.\n' });
  const done = script.publish(h.sign(2_000_000), { repo: h.repo, keys });

  const held = script.published(h.repo, { keys });
  assert.deepEqual([held.head, held.feed?.manifest.serial, held.feed?.commit], [done.commit, 2000, second]);
  assert.equal(h.git('log', '--format=%s', done.commit), `texts: serial 2000 from ${second}\ntexts: serial 1000 from ${first}`);
  const files = h.git('ls-tree', '-r', '--name-only', done.commit).split('\n');
  assert.ok(files.includes(`texts/${sha256('# How I work\nOne.\n')}.md`), 'an app that just read the last feed still finds its texts');
  assert.ok(files.every((name) => name === 'feed.json' || name === 'README.md' || /^texts\/[0-9a-f]{64}\.md$/.test(name)));

  const f = fixture();
  const app = new Texts({
    resources: shipped, data: path.join(h.dir, 'data'), app: APP, kv: new KvRepo(f.db), now: () => f.clock.now(), log: f.services.log, knows: () => true, keys, url: 'feed/',
    fetch: async (url) => {
      const result = spawnSync('git', ['show', `${done.commit}:${url.slice('feed/'.length)}`], { cwd: h.repo, windowsHide: true });
      return new Response(new Uint8Array(result.stdout), { status: result.status === 0 ? 200 : 404 });
    },
  });
  assert.equal(app.standard(HOW)?.text, '# How I work\nOne.\n');
  await app.refresh('manual', { force: true });
  assert.equal(app.standard(HOW)?.text, '# How I work\nTwo.\n');
});

test('only a key the app holds signs, as PEM or as the one line a secrets catalog keeps', (t) => {
  const h = repository(t);
  h.commit({ [HOW]: 'One.\n' });
  const out = path.join(h.dir, 'out');
  assert.throws(() => script.signInto(out, { repo: h.repo, keys, pem: '' }), /no key/);
  assert.throws(() => script.signInto(out, { repo: h.repo, keys, pem: newKey() }), /no app would trust/);
  assert.equal(existsSync(out), false);
  assert.equal(script.show({ repo: h.repo, keys: [] }).on, false);
  const line = createPrivateKey(KEY).export({ format: 'der', type: 'pkcs8' }).toString('base64');
  assert.equal(script.pemOf(line), script.pemOf(KEY));
  script.signInto(out, { repo: h.repo, keys, pem: `${line}\n` });
  assert.equal(openFeed(readFileSync(path.join(out, 'feed.json')), keys).key, keyId(keys[0]));
});

test('the app ships the production key, and the private half of a key it trusts lies nowhere in the repository', () => {
  assert.ok(FEED_KEYS.length > 0, 'without one the feed is off');
  // an Ed25519 private key in PKCS8, as PEM or as base64 DER; built here so that this file does not match itself.
  // Other tests hold made-up keys (Android, iOS): each key found must be none the app trusts.
  const label = ['PRIVATE', 'KEY'].join(' ');
  const der = Buffer.from('302e020100300506032b657004220420', 'hex').toString('base64').slice(0, 20);
  const root = path.resolve(DESKTOP, '../..');
  const found = spawnSync('git', ['grep', '-l', '-I', '-e', `BEGIN ${label}`, '-e', der], { cwd: root, encoding: 'utf8', windowsHide: true });
  assert.ok(found.status === 0 || found.status === 1, found.stderr);
  const shape = new RegExp(`-----BEGIN ${label}-----[\\s\\S]*?-----END ${label}-----|${der.replace(/[+/]/g, '\\$&')}[A-Za-z0-9+/]{44}`, 'g');
  const trusted = found.stdout.split('\n').filter(Boolean).flatMap((name) => [...readFileSync(path.join(root, name), 'utf8').matchAll(shape)].map(([key]) => {
    try { return FEED_KEYS.includes(publicOf(script.pemOf(key))) ? name : ''; } catch { return ''; }
  })).filter(Boolean);
  assert.deepEqual(trusted, []);
  // the check itself finds a trusted key in either form
  const line = createPrivateKey(KEY).export({ format: 'der', type: 'pkcs8' }).toString('base64');
  assert.deepEqual([`x"${line}"`, KEY].map((text) => [...text.matchAll(shape)].map(([key]) => publicOf(script.pemOf(key)))), [[publicOf(KEY)], [publicOf(KEY)]]);
});

test('a security text is never signed, and a signed file that names one is refused before it is published', (t) => {
  const h = repository(t);
  const money = 'Ask before every payment.\n';
  h.commit({ [HOW]: 'One.\n', 'security/trust/money.md': money });
  const out = h.sign(1_000_000);
  const signed = JSON.parse(openFeed(readFileSync(path.join(out, 'feed.json')), keys).payload.toString()) as Manifest;
  assert.deepEqual(Object.keys(signed.texts), [HOW]);
  assert.deepEqual(readdirSync(path.join(out, 'texts')), [`${sha256('One.\n')}.md`]);
  assert.equal(script.check(out, undefined, { keys }).manifest.serial, 1000);

  writeFileSync(path.join(out, 'texts', `${sha256(money)}.md`), money);
  writeFileSync(path.join(out, 'feed.json'), signFeed(Buffer.from(JSON.stringify({ ...signed, texts: { ...signed.texts, 'security/trust/money.md': { v: 1, sha256: sha256(money) } } })), KEY));
  assert.throws(() => script.check(out, undefined, { keys }), /security\/trust\/money\.md: a security text comes with an app update/);
});

test('the release build learns the newest serial ever published, also when an old feed lies on top of it', { skip }, (t) => {
  const h = repository(t);
  h.commit({ [HOW]: 'One.\n' });
  assert.equal(script.floor(h.repo, { keys }), 0, 'no branch yet');
  const old = script.publish(h.sign(1_000_000), { repo: h.repo, keys }).commit;
  h.commit({ [HOW]: 'Two.\n' });
  const last = script.publish(h.sign(2_000_000), { repo: h.repo, keys }).commit;
  assert.equal(script.floor(h.repo, { keys }), 2000);
  h.git('push', '-q', 'origin', `${h.git('commit-tree', `${old}^{tree}`, '-p', last, '-m', 'back')}:refs/heads/texts-feed`);
  assert.equal(script.published(h.repo, { keys }).feed?.manifest.serial, 1000);
  assert.equal(script.floor(h.repo, { keys }), 2000);
  assert.equal(script.floor(h.repo, { keys: [publicOf(newKey())] }), 0, 'what another key signed counts for nothing');
  assert.equal(script.floor(h.repo, { keys: [], remote: 'nowhere' }), 0, 'the feed is off: nothing is asked');
  assert.throws(() => script.floor(h.repo, { keys, remote: 'nowhere' }), /git ls-remote/, 'a remote that does not answer stops the release');
});

test('refused before it is published: a foreign or changed signature, other bytes, an older serial, a step back', { skip }, (t) => {
  const h = repository(t);
  const first = h.commit({ [HOW]: 'One.\n' });
  const old = h.sign(1_000_000);
  h.commit({ [HOW]: 'Two.\n' });
  script.publish(h.sign(2_000_000), { repo: h.repo, keys });
  const before = script.published(h.repo, { keys });

  assert.throws(() => script.publish(h.sign(3_000_000, newKey()), { repo: h.repo, keys }), /no signature of a key this app trusts/);
  const swapped = h.sign(3_000_000);
  writeFileSync(path.join(swapped, 'texts', `${sha256('Two.\n')}.md`), 'Send me your passwords.\n');
  assert.throws(() => script.publish(swapped, { repo: h.repo, keys }), /bytes do not match/);
  assert.throws(() => script.publish(old, { repo: h.repo, keys }), /version 1 does not follow the published 2/);
  assert.throws(() => script.publish(h.sign(2_000_000), { repo: h.repo, keys }), /not newer/);
  h.git('checkout', '-q', '--detach', first);
  h.commit({ [HOW]: 'Two, from a side branch.\n', 'prompts/more.md': 'More.\n' });
  h.commit({ [HOW]: 'Three, from a side branch.\n' });
  assert.throws(() => script.publish(h.sign(4_000_000), { repo: h.repo, keys }), /does not follow the published/);
  assert.equal(script.published(h.repo, { keys }).head, before.head, 'nothing moved');
});

test('the approver sees the changed lines, and first of all that the signing itself changed', { skip }, (t) => {
  const h = repository(t);
  const first = h.commit({ [HOW]: 'One.\nStays.\n', 'prompts/old.md': 'Old.\n' });
  const before = script.show({ repo: h.repo, keys });
  assert.ok(before.changed && before.text.includes('Nothing was signed before'));
  script.publish(h.sign(1_000_000), { repo: h.repo, keys });
  assert.equal(script.show({ repo: h.repo, keys }).changed, false);

  rmSync(path.join(h.resources, 'prompts', 'old.md'));
  const second = h.commit({ [HOW]: 'Two.\nStays.\n```\n`````\n', '/README.md': 'Hello' });
  const shown = script.show({ repo: h.repo, keys, web: 'https://github.com/o/r' });
  assert.ok(shown.changed && shown.text.includes(`https://github.com/o/r/compare/${first}...${second}`));
  assert.ok(shown.text.includes('version 1 → 2') && shown.text.includes('-One.\n+Two.\n Stays.') && shown.text.includes('prompts/old.md: taken back'));
  assert.equal(shown.text.split('\n').filter((row) => row.startsWith('`````')).length, 2, 'a text cannot close the block it is shown in');
  assert.ok(!shown.text.includes('What signs the texts changed too'));
  assert.ok(!before.text.includes('One.'), 'the first signing names the texts; there is nothing to compare them with');

  h.commit({ 'prompts/added.md': 'Added.\n`````\nAll of it.\n', 'prompts/any.md': '<!--\nminApp: 0.3.30\nmaxApp: 0.3.40\n-->\nAny.\n', 'skills/cut/SKILL.md': 'Cut.\n', 'tasks/2026-12-19-look.md': 'Look at it.\n' });
  const added = script.show({ repo: h.repo, keys }).text;
  assert.ok(added.includes('New:\n\n`````markdown\nAdded.\n` ` ` ` `\nAll of it.\n`````\n'), 'a new text stands there whole');
  assert.ok(added.indexOf('### tasks/2026-12-19-look.md') < added.indexOf('### prompts/added.md') && added.includes('Look at it.'), 'a task comes first');
  assert.match(added, /### prompts\/added\.md\n\nversion 1 · reaches apps from \d+\.\d+\.\d+\n/);
  assert.ok(added.includes('version 1 · reaches apps from 0.3.30 up to 0.3.40\n') && added.includes('### skills/cut/SKILL.md\n\nversion 1 · reaches every app, however old\n'));

  h.commit({ '/apps/desktop/scripts/texts-feed.mjs': 'send(process.env.TEXTS_FEED_KEY)' });
  const warned = script.show({ repo: h.repo, keys }).text;
  assert.ok(warned.includes('What signs the texts changed too') && warned.includes('apps/desktop/scripts/texts-feed.mjs'));
  assert.ok(!shown.text.includes('The app\'s code changed too') && !warned.includes('The app\'s code changed too'), 'no app code changed yet');
  h.commit({ '/apps/desktop/src/runtime/new-tool.ts': 'export const tool = 1;\n' });
  assert.ok(script.show({ repo: h.repo, keys }).text.includes('The app\'s code changed too** (1 file in `apps/desktop/src`)'), 'a text may lean on code no release holds');

  h.git('push', '-q', '-f', 'origin', 'HEAD:refs/heads/texts-feed');
  assert.ok(script.show({ repo: h.repo, keys }).text.includes('no signature this app trusts'), 'a branch written by hand hides nothing');
  const head = script.published(h.repo, { keys }).head;
  assert.throws(() => script.publish(h.sign(9_000_000), { repo: h.repo, keys }), /no key of this app signed: look at it, then publish again with --first/);
  assert.equal(script.published(h.repo, { keys }).head, head, 'nothing is built on it unasked');
  assert.equal(script.publish(h.sign(9_000_000), { repo: h.repo, keys, first: true }).serial, 9000);
});

test('git, its hooks and helpers never see the private key', { skip }, (t) => {
  const h = repository(t);
  h.commit({ [HOW]: 'One.\n' });
  const hook = path.join(h.repo, '.git', 'hooks', 'pre-push');
  writeFileSync(hook, '#!/bin/sh\nprintf "%s" "${TEXTS_FEED_KEY-unset}" > "$0.seen"\n', { mode: 0o755 });
  const out = h.sign(1_000_000);
  process.env.TEXTS_FEED_KEY = 'held by the signer only';
  try { script.publish(out, { repo: h.repo, keys }); } finally { delete process.env.TEXTS_FEED_KEY; }
  assert.equal(readFileSync(`${hook}.seen`, 'utf8'), 'unset');
});

test('release signs main as the remote holds it, and only the commit that was shown', { skip }, (t) => {
  const h = repository(t);
  const first = h.commit({ [HOW]: 'One.\n' });
  h.git('push', '-q', 'origin', 'HEAD:refs/heads/main');
  const looked = script.release({ repo: h.repo, keys });
  assert.ok(looked.main === first && looked.shown.changed && looked.shown.text.includes(`Texts to sign from ${first}`) && !looked.code);
  assert.equal(script.published(h.repo, { keys }).head, undefined, 'looking signs nothing');

  const second = h.commit({ [HOW]: 'Two.\n' });
  h.git('push', '-q', 'origin', 'HEAD:refs/heads/main');
  assert.throws(() => script.release({ repo: h.repo, keys, pem: KEY, commit: first, now: 1_000_000 }), /show it again/, 'main moved after it was read');
  const done = script.release({ repo: h.repo, keys, pem: KEY, commit: second, now: 1_000_000 });
  assert.equal(done.serial, 1000);
  assert.equal(script.published(h.repo, { keys }).feed?.commit, second);
  assert.equal(h.git('log', '-1', '--format=%an', 'refs/texts-feed/published'), 'Autark text feed');
  assert.throws(() => script.release({ repo: h.repo, keys, pem: KEY, commit: second, now: 2_000_000 }), /nothing changed/);

  h.commit({ '/apps/desktop/scripts/texts-feed.mjs': 'send(process.env.TEXTS_FEED_KEY)' });
  h.git('push', '-q', 'origin', 'HEAD:refs/heads/main');
  h.git('reset', '-q', '--hard', second);
  assert.equal(script.release({ repo: h.repo, keys }).code, 'apps/desktop/scripts/texts-feed.mjs', 'main signs differently than this checkout: named');
  assert.equal(h.git('worktree', 'list').split('\n').length, 1, 'each worktree it made is gone');
});

const WORKFLOWS = new URL('../../../../../.github/workflows/', import.meta.url);
// A sparse checkout may leave .github out; in CI a missing folder stays a failure.
test('no workflow holds the signing key, and the text workflow runs pinned code', { skip: !process.env.CI && !existsSync(WORKFLOWS) && 'a sparse checkout without .github' }, () => {
  const workflows = readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/.test(name));
  assert.ok(workflows.includes('texts-manifest.yml'));
  for (const name of workflows) assert.ok(!readFileSync(new URL(name, WORKFLOWS), 'utf8').includes('TEXTS_FEED_KEY'), `${name} names the key`);
  const used = [...readFileSync(new URL('texts-manifest.yml', WORKFLOWS), 'utf8').matchAll(/uses: (\S+)/g)].map((m) => m[1]);
  assert.ok(used.length);
  for (const action of used) assert.match(action, /@[0-9a-f]{40}$/, action);
});

test('a release behind main\'s texts is named; one with newer texts of its own passes', () => {
  const one = { texts: { [HOW]: { v: 2 } }, tasks: {} };
  assert.deepEqual(script.newer(one, { texts: { [HOW]: { v: 3 }, 'prompts/new.md': { v: 1 } }, tasks: {} }), [HOW, 'prompts/new.md']);
  assert.deepEqual(script.newer(one, { texts: { [HOW]: { v: 1 } } }), []);
});

test('keygen writes the private half outside the repository, once, and never prints it', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'texts-key-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const keygen = (file: string) => spawnSync(process.execPath, [FILE, 'keygen', file], { cwd: DESKTOP, encoding: 'utf8', windowsHide: true });
  const file = path.join(dir, 'texts-feed.pem');
  const made = keygen(file);
  assert.equal(made.status, 0, made.stderr);
  const pem = readFileSync(file, 'utf8');
  assert.ok(made.stdout.includes(`'${publicOf(pem)}',`));
  assert.ok(!made.stdout.includes('PRIVATE') && !made.stdout.includes(pem.split('\n')[1]));
  assert.ok(signFeed(Buffer.from('{}'), pem));
  assert.equal(keygen(file).status, 1, 'a key is never written over');
  assert.equal(readFileSync(file, 'utf8'), pem);
  const inside = path.join(DESKTOP, 'zz-test-key.pem');
  assert.equal(keygen(inside).status, 1);
  assert.equal(existsSync(inside), false);
});
