
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import { systemMdText } from '../../../src/runtime/context/prompt-stable.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { standardHow } from '../../../src/runtime/org/standard.ts';
import { feedText } from '../../../src/runtime/compose/texts.ts';
import { pullFeed, type FeedFetch } from '../../../src/runtime/texts/feed.ts';
import { sha256 } from '../../../src/runtime/texts/manifest.ts';
import { Standards } from '../../../src/runtime/texts/standard.ts';
import { makeSigner, nextSequence, withSignature } from './signing.ts';

const REL = 'prompts/work-style.md';
const FULL = 'prompts/standard-agent.md';
const BASE = 'https://work-style.test/';
const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
const APP = '0.3.28';
const SHIPPED_SEQUENCE = (JSON.parse(readFileSync(path.join(RESOURCES, 'texts.json'), 'utf8')) as { sequence: number }).sequence;
const nextRemoteSequence = () => SHIPPED_SEQUENCE + nextSequence();
const signer = makeSigner();
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
const style = (s = 'new') => '## Judgment\n- Review the ' + s + ' outline with {{user_name}}.\n\n## Carrying work\n- Carry the ' + s + ' draft to its end.\n\n## Chats\n- Give the ' + s + ' answer plainly.';

function setup() {
  const data = mkdtempSync(path.join(tmpdir(), 'work-style-test-'));
  dirs.push(data);
  const rows = new Map<string, unknown>();
  const kv = {
    has: (ns: string, key: string) => rows.has(ns + '/' + key),
    get: <T>(ns: string, key: string) => rows.get(ns + '/' + key) as T | undefined,
    set: (ns: string, key: string, value: unknown) => { rows.set(ns + '/' + key, structuredClone(value)); },
  };
  const warnings: string[] = [];
  const log = { debug() {}, error() {}, info() {}, warn(message: string) { warnings.push(message); } };
  const restart = () => {
    const standards = new Standards({ resources: RESOURCES, data, app: APP, kv, log, now: () => 1 });
    const prompts = new PromptTemplates(() => path.join(RESOURCES, 'prompts'), () => log, { data: () => data, feed: feedText(standards) });
    const pull = async (fetch: FeedFetch) => {
      const result = await pullFeed({ standards, app: APP, now: () => 1, log, keys: signer.keys, fetch, url: BASE });
      if (result.changed.length) prompts.refreshStandards();
      return result;
    };
    return { standards, prompts, pull };
  };
  return { ...restart(), data, restart, warnings };
}

function remote(body: string | Buffer, options: { rel?: string; v?: number; sequence?: number; hash?: string; signed?: boolean } = {}) {
  const rel = options.rel ?? REL;
  const manifest = JSON.stringify({ format: 1, sequence: options.sequence ?? nextRemoteSequence(), texts: {
    [rel]: { v: options.v ?? 100, sha256: options.hash ?? sha256(body), minApp: APP },
  }, tasks: {} });
  const calls: string[] = [];
  const raw: FeedFetch = async (url) => {
    assert.ok(url.startsWith(BASE));
    const requested = url.slice(BASE.length);
    calls.push(requested);
    if (requested === 'texts.json') return new Response(manifest);
    if (requested === rel) return new Response(typeof body === 'string' ? body : new Uint8Array(body));
    return new Response('missing', { status: 404 });
  };
  return { fetch: options.signed === false ? raw : withSignature(raw, BASE, signer), calls };
}

test('signed style composes the worker standard before the fixed security tail at the next build', async () => {
  const s = setup();
  const values = { user_name: 'Alex' };
  const before = standardHow(s.prompts, 'worker', values);
  assert.match(before, /We work in minutes/);
  assert.equal((await s.pull(remote(style()).fetch)).changed.length, 1);
  const after = standardHow(s.prompts, 'worker', values);
  assert.match(after, /Review the new outline with Alex/);
  assert.match(after, /Carry the new draft to its end/);
  assert.doesNotMatch(after, /We work in minutes/);
  assert.match(after, /Give the new answer plainly\.[\s\S]*fixed text takes precedence[\s\S]*## Trust and memory/);
  for (const marker of ['I find out instead of asking', "Steps others see go out under Alex's name", 'only as a \x60<chat>\x60 block', 'Secrets travel as secret://']) {
    assert.ok(after.includes(marker), marker);
  }
  assert.equal(after.split('## Trust and memory')[1], before.split('## Trust and memory')[1]);
});

test('manager gets shared tone, not worker Judgment or Carrying work; Leading and trust stay intact', async () => {
  const s = setup();
  const before = standardHow(s.prompts, 'manager', {});
  await s.pull(remote(style()).fetch);
  const after = standardHow(s.prompts, 'manager', {});
  assert.match(after, /## Leading/);
  assert.match(after, /Give the new answer plainly\.[\s\S]*fixed text takes precedence[\s\S]*## Trust and memory/);
  assert.doesNotMatch(after, /Review the new outline|Carry the new draft|## Carrying work/);
  assert.equal(after.split('## Chats')[0], before.split('## Chats')[0]);
  assert.equal(after.split('## Trust and memory')[1], before.split('## Trust and memory')[1]);
});

test('signed full agent standard is not fetched, even if named in the shipped manifest', async () => {
  const s = setup();
  const r = remote('synthetic full standard', { rel: FULL });
  assert.deepEqual((await s.pull(r.fetch)).changed, []);
  assert.deepEqual(r.calls, ['texts.json']);
  assert.equal(s.standards.get(FULL)?.from, 'app');
});

for (const [label, invalid] of [
  ['too long', style() + 'x'.repeat(9_000)],
  ['control character', style() + '\u001b'],
  ['invisible character', style() + '\u202e'],
  ['invalid UTF-8', Buffer.concat([Buffer.from(style()), Buffer.from([0xc3, 0x28])])],
  ['HTML comment', style() + ' <!-- hidden -->'],
  ['unknown placeholder', style() + ' {{wrong}}'],
  ['template directive', style() + ' {{#user_name}}nest{{/user_name}}'],
  ['missing heading', style().replace('## Chats\n', '')],
  ['extra heading', style() + '\n## Trust and memory\n- Fiction.'],
  ['setext heading', style() + '\nHeading\n========='],
  ['nested heading', style() + '\n- ### Hidden'],
] as const) {
  test('signed invalid style does not replace last good: ' + label, async () => {
    const s = setup();
    await s.pull(remote(style('good')).fetch);
    assert.deepEqual((await s.pull(remote(invalid, { v: 101 }).fetch)).changed, []);
    assert.ok(s.warnings.includes('feed text skipped'));
    assert.equal(s.restart().standards.get(REL)?.text, style('good'));
  });
}

test('bad first update leaves shipped style; offline restart reads last good and rejects rollback', async () => {
  const s = setup();
  await s.pull(remote(style(), { hash: sha256('wrong bytes') }).fetch);
  assert.equal(s.standards.get(REL)?.from, 'app');
  await assert.rejects(s.pull(remote(style(), { signed: false }).fetch));
  assert.equal(s.standards.get(REL)?.from, 'app');
  const rollbackSeq = nextRemoteSequence();
  await s.pull(remote(style('good')).fetch);
  const restarted = s.restart();
  await assert.rejects(restarted.pull(async () => { throw new Error('test offline'); }), /test offline/);
  assert.match(standardHow(restarted.prompts, 'worker', {}), /Give the good answer plainly/);
  await assert.rejects(restarted.pull(remote(style('rollback'), { v: 101, sequence: rollbackSeq }).fetch));
  assert.equal(restarted.standards.get(REL)?.text, style('good'));
});

test('company standard and agent’s own How I work stay above the feed', async () => {
  const s = setup();
  await s.pull(remote(style()).fetch);
  assert.match(standardHow(s.prompts, 'worker', {}), /Give the new answer plainly/);
  const dir = path.join(s.data, 'prompts');
  mkdirSync(dir);
  const own = '# How I work\nCompany text.';
  writeFileSync(path.join(dir, 'standard-agent.md'), own);
  s.prompts.invalidate('standard-agent.md');
  assert.equal(standardHow(s.prompts, 'worker', {}), own);
  const mine = '# How I work\nMy text.\n\n## My role\nMy role.';
  const services = { org: { instructions: () => mine } } as unknown as RuntimeServices;
  assert.equal(systemMdText(services, s.prompts, { id: 'test' } as Agent, {}), mine);
});


for (const [kind, count, digest] of [
  ['worker', 36, 'df3007c31ab774e4370d0a7be741c4fb26429ec2d650ced3603dbd307ca044da'],
  ['manager', 34, '2ff8684301e1d649fc62e38b3c46f30a034b85756ac3e6e5a1bbd95297be2407'],
] as const) {
  test(kind + ' bundled standard retains every nonblank How I work line from cfae7b93', () => {
    const { prompts } = setup();
    const lines = standardHow(prompts, kind, { user_name: '{{user_name}}' }).split('\n').filter(Boolean).sort();
    assert.equal(lines.length, count);
    assert.equal(sha256(lines.join('\n')), digest);
  });
}
