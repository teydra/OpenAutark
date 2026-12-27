// A standard text that changed while a session runs (owner 19.12.2026; agents/stable-delta.ts): the next turn brings its changed
// lines, once; after a fold the whole new text stands and the old one is gone; a session that begins asks GitHub first. Unit
// cases on the wording, the key and the kept starts, then the real turn path: TurnExecutor, the real context service, the
// shipped prompts, a feed signed with a throwaway key and a recording engine with sessions.
// Owns: these assertions only. Never: a real engine, network or key.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fixture, model, RESOURCES } from '../context/fixture.ts';
import { account } from '../models/harness.ts';
import { tempDir } from '../store/helpers.ts';
import { applyFold } from '../../../src/runtime/agents/compact.ts';
import { promptKey } from '../../../src/runtime/agents/session-key.ts';
import { recordStart, STANDING_BACK, STANDING_CHANGED, stableDelta, standingHash, standingNews, standingOf, startOf } from '../../../src/runtime/agents/stable-delta.ts';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { Context } from '../../../src/runtime/context/service.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { sha256 } from '../../../src/runtime/texts/manifest.ts';
import { FEED_MIN_GAP_MS, Texts } from '../../../src/runtime/texts/service.ts';
import { publicOf, signFeed } from '../../../src/runtime/texts/signature.ts';
import type { Engine, EngineCaps, EngineTurnInput, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { RouteDecision } from '../../../src/shared/model/providers.ts';

const KEY = generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
/** The first of the "How I work" files (context/templates.ts HOW_FILES); a change in it reads like any of them. */
const STANDARD = 'prompts/work.md';
const SHIPPED = readFileSync(path.join(RESOURCES, 'prompts', 'work.md'), 'utf8').replace(/\r\n?/g, '\n');
const LEAD = 'I am trusted here as a very capable colleague.';
const WAS = 'Below are the few thoughts that make the difference; each case is mine to judge.';
const ROUTE: RouteDecision = { modelId: 'codex:sol', engine: 'codex', accountId: 'acc_codex', effort: 'medium', category: 'chat', reason: 'test', by: 'rules', alternatives: [] };

// ── the wording, the key, the kept starts ───────────────────────────────────────────────────────────────────────────

test('only the parts that come from GitHub count, and of "How I work" only Autark\'s text', () => {
  assert.deepEqual(standingOf([
    { name: 'identity', text: '# Who I am' }, { name: 'me', text: '# My SYSTEM.md\nMine.' }, { name: 'how', text: '# How I work\nA', own: 'agent trust', standard: '# How I work\nA' },
    { name: 'company-page', text: '# How we work here\nOurs.' }, { name: 'more-tools', text: 'tools' },
  ]), { identity: '# Who I am', how: '# How I work\nA' });
  assert.deepEqual(standingOf([{ name: 'how', text: 'all mine', own: 'all mine', standard: '' }]), {}, 'my own How I work is no standard');
});

test('news: the whole difference to the start, once per version; a long change as the whole part; taken back, said so', () => {
  const start = { how: '# How I work\nOne.\nTwo.\nThree.', identity: '# Who I am\nManager.' };
  const second = { ...start, how: '# How I work\nOne.\nTwo, better.\nThree.' };
  const said = `${STANDING_CHANGED}\n\n## How I work\nwas: Two.\nnow: Two, better.`;
  assert.equal(standingNews(start, start, undefined), '', 'nothing changed');
  assert.equal(standingNews(second, start, undefined), said);
  assert.equal(standingNews(second, start, standingHash(second)), '', 'told already');
  const third = { how: '# How I work\nOne.\nTwo, better.\nThree.\nFour.' };
  assert.equal(standingNews(third, start, standingHash(second)), `${said}\nnow: Four.\n\n## Who I am\nThis part is not in my standing text any more.`, 'against the start, not against what was told');
  assert.equal(standingNews(start, start, standingHash(second)), STANDING_BACK);
  assert.equal(standingNews(start, start, standingHash(start)), '', 'said once');
  assert.equal(standingNews(second, undefined, undefined), '', 'a start nobody kept: no guess');
  const long = { how: `# How I work\n${'A whole new line of text.\n'.repeat(400)}` };
  assert.ok(stableDelta(long, { how: start.how }).endsWith(`reads now:\n${long.how}`));
  assert.ok(!stableDelta(long, { how: start.how }).includes('was:'));
});

test('a start belongs to one session and is written once; a text stands once, and one no start names goes', () => {
  const f = fixture();
  const a = { agentId: 'ag_1', conversationId: 'c_1', engine: 'claude' as const };
  const b = { ...a, conversationId: 'c_2' };
  const texts = () => new KvRepo(f.db).list<string>('standing-text').map((row) => row.value).sort();
  recordStart(f.db, a, 's1', { identity: 'old', how: 'same' }, 1);
  recordStart(f.db, a, 's1', { identity: 'new', how: 'same' }, 2);
  assert.deepEqual(startOf(f.db, a, 's1'), { identity: 'old', how: 'same' }, 'a session begins once');
  assert.equal(startOf(f.db, a, 's2'), undefined);
  assert.equal(startOf(f.db, b, 's1'), undefined);
  recordStart(f.db, b, 's9', { identity: 'old', how: 'same' }, 3);
  assert.deepEqual(texts(), ['old', 'same'], 'two sessions, each text once');
  recordStart(f.db, a, 's2', { identity: 'new', how: 'same' }, 4);
  assert.deepEqual(texts(), ['new', 'old', 'same'], 'c_2 still began with the old one');
  recordStart(f.db, b, 's10', { identity: 'newest', how: 'same' }, 5);
  assert.deepEqual(texts(), ['new', 'newest', 'same']);
  assert.deepEqual(startOf(f.db, a, 's2'), { identity: 'new', how: 'same' });
});

test('the session\'s key: a changed Autark text keeps it; my SYSTEM.md, an own How I work, the company page, my kind and the mode change it', () => {
  const prompt = (own: string, standard: string, me = 'Mine.', page = 'Ours.') => ({ stable: '', stableSections: [
    { name: 'me', text: me }, { name: 'how', text: standard || own, own, standard }, { name: 'company-page', text: page },
  ] });
  const base = promptKey(prompt('agent trust', 'A'));
  assert.equal(base, promptKey(prompt('agent trust', 'B')), 'Autark\'s text changed: it comes as lines');
  assert.notEqual(base, promptKey(prompt('manager trust', 'A')), 'my kind');
  assert.notEqual(base, promptKey(prompt('agent secure', 'A')), 'the mode');
  assert.notEqual(base, promptKey(prompt('agent trust', 'A', 'Mine, newer.')), 'my SYSTEM.md');
  assert.notEqual(base, promptKey(prompt('agent trust', 'A', 'Mine.', 'Ours, newer.')), 'the company page');
  assert.notEqual(promptKey(prompt('My way.', '')), promptKey(prompt('My way, newer.', '')), 'an own How I work');
});

// ── the turn path ───────────────────────────────────────────────────────────────────────────────────────────────────

function setup(t: TestContext) {
  const { dir, cleanup } = tempDir('standing-');
  t.after(cleanup);
  mkdirSync(path.join(dir, 'prompts'), { recursive: true });
  const f = fixture();
  const version = (JSON.parse(readFileSync(path.join(RESOURCES, 'texts.json'), 'utf8')) as { texts: Record<string, { v: number }> }).texts[STANDARD].v;
  const feed: { files: Record<string, string>; looks: number; away?: boolean } = { files: {}, looks: 0 };
  let serial = 0;
  /** GitHub has this standard now, signed; undefined: it names none (a text taken back). */
  const publish = (text?: string) => {
    serial += 1;
    const texts = text === undefined ? {} : { [STANDARD]: { v: version + serial, sha256: sha256(text) } };
    feed.files = { ...(text === undefined ? {} : { [`texts/${sha256(text)}.md`]: text }), 'feed.json': signFeed(Buffer.from(JSON.stringify({ format: 1, serial, texts, tasks: {} })), KEY) };
  };
  publish();
  const texts = new Texts({
    resources: RESOURCES, data: dir, app: '0.3.69', kv: new KvRepo(f.db), now: () => f.clock.now(), log: f.services.log, keys: [publicOf(KEY)], knows: () => true, url: 'https://feed.test/',
    fetch: async (url) => {
      const rel = url.slice('https://feed.test/'.length);
      if (rel === 'feed.json') feed.looks += 1;
      if (feed.away) throw new Error('getaddrinfo ENOTFOUND');
      const body = feed.files[rel];
      return new Response(body ?? '', { status: body === undefined ? 404 : 200 });
    },
  });
  const templates = new PromptTemplates(() => path.join(RESOURCES, 'prompts'), () => undefined, { data: () => dir, standard: (rel) => texts.standard(rel)?.text });
  texts.onChange(() => templates.invalidateStandards());
  const chat = f.chats.create({ title: 'Desk', agentIds: [f.vid.id], createdBy: 'human' });
  const calls: EngineTurnInput[] = [];
  const state: { fail?: boolean; compact?: boolean; hook?: boolean; sessions: number } = { sessions: 0 };
  const caps: EngineCaps = { sessions: true, dynamicTools: true, mcp: false, images: false, rebase: true, structured: false, ownTools: true };
  const engine = {
    id: 'codex', caps,
    canPromoteLive: () => !!state.hook,
    async run(input: EngineTurnInput): Promise<EngineTurnResult> {
      calls.push(input);
      const session = input.session ?? { ref: `codex-s${++state.sessions}`, generation: 1 };
      if (state.fail) return { text: '', stop: 'error', session, error: { code: 'internal', message: 'model error' } };
      const fallback = state.hook === false && (input.system.live?.own || input.system.standing);
      return { text: `answer ${calls.length}`, stop: 'done', session, ...(fallback ? { liveFallback: true } : {}), ...(state.compact ? { compacted: true } : {}) };
    },
  } as unknown as Engine;
  const sol = model('codex:sol', 'frontier', 'GPT Sol');
  const acc = account('acc_codex', 'codex', { limits: { windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 10 }], readAt: f.clock.now() } });
  Object.assign(f.services, {
    texts, context: new Context({ services: () => f.services, templates }),
    modes: { get: () => GENERAL_MODE, list: () => [GENERAL_MODE] },
    router: { route: async () => ROUTE },
    engines: { get: () => engine },
    accounts: { get: (id: string) => (id === acc.id ? acc : undefined), markLimited: () => {}, updateLimits: () => {} },
    catalog: { get: (id: string) => (id === sol.id ? sol : undefined), list: () => [sol] },
    tools: { get: () => undefined, specsFor: () => [], call: async () => ({ content: [{ type: 'text', text: 'ok' }] }) },
  });
  let runs = 0;
  const turn = async () => {
    f.chats.send({ conversationId: chat.id, body: `Line ${++runs}`, authorId: 'human' });
    await new TurnExecutor(() => f.services).execute({
      runId: `run_${runs}`, agentId: f.vid.id, conversationId: chat.id, reason: 'message', notes: [],
      signal: new AbortController().signal, control: { lastSeq: 0, steeredSeq: 0 },
    });
    const call = calls.at(-1)!;
    // The news travels apart from the live block (owner 20.12.2026): the engine sends it as the system's own message.
    assert.ok(!call.system.volatile.includes(STANDING_CHANGED) && !call.system.volatile.includes(STANDING_BACK), 'never inside the live block');
    return { session: call.session?.ref, stable: call.system.stable, live: call.system.volatile, news: call.system.standing ?? '' };
  };
  return {
    ...f, dir, state, feed, publish, turn, texts,
    /** GitHub has news and the timer's look brings it. */
    arrives: async (text?: string) => { publish(text); await texts.refresh('timer', { force: true }); },
    fold: () => { f.clock.advance(1000); applyFold(f.db, f.vid.id, 'main', { handover: 'I cut the launch video; next is the sound. '.repeat(6) }, [], f.clock.now()); },
  };
}

const NEWS = `## How I work\nwas: ${LEAD} ${WAS}\nnow: ${LEAD} Newer hints.`;

test('a running session hears a changed standard as changed lines in its next turn, once; a turn that failed hears it again', async (t) => {
  const h = setup(t);
  const first = await h.turn();
  assert.equal(first.session, undefined);
  assert.ok(first.stable.includes(WAS) && first.news === '');
  assert.equal((await h.turn()).news, '', 'nothing new');

  await h.arrives(SHIPPED.replace(WAS, 'Newer hints.'));
  h.state.fail = true;
  const failed = await h.turn();
  assert.ok(failed.news.startsWith(`${STANDING_CHANGED}\n\n${NEWS}`));
  assert.ok(!failed.live.includes('Newer hints.'), 'apart from the live block');
  h.state.fail = false;
  const told = await h.turn();
  assert.equal(told.session, 'codex-s1', 'the session goes on');
  assert.ok(told.news.startsWith(`${STANDING_CHANGED}\n\n${NEWS}`), 'the failed turn may not have read it');
  const after = await h.turn();
  assert.ok(after.news === '' && !after.live.includes('Newer hints.'), 'once');

  h.state.compact = true;
  await h.turn();
  h.state.compact = false;
  assert.ok((await h.turn()).news.startsWith(STANDING_CHANGED), 'the engine compacted: the lines are gone from its history, the first prompt is not');

  await h.arrives();
  assert.ok((await h.turn()).news.startsWith(STANDING_BACK), 'GitHub took the text back');
  assert.equal((await h.turn()).news, '');
});

test('a newly available hook repeats both standing news and its reversal after input fallback, once', async (t) => {
  const h = setup(t);
  await h.turn();
  for (const [text, expected] of [[SHIPPED.replace(WAS, 'Newer hints.'), STANDING_CHANGED], [undefined, STANDING_BACK]] as const) {
    await h.arrives(text);
    h.state.hook = false;
    assert.ok((await h.turn()).news.startsWith(expected));
    assert.equal((await h.turn()).news, '');
    h.state.hook = true;
    const promoted = await h.turn();
    assert.equal(promoted.session, 'codex-s1');
    assert.ok(promoted.news.startsWith(expected));
    assert.equal((await h.turn()).news, '');
  }
});

test('after a fold the whole new text stands and the old one is gone, with nothing said about a change', async (t) => {
  const h = setup(t);
  await h.turn();
  await h.arrives(SHIPPED.replace(WAS, 'Newer hints.'));
  await h.turn();
  h.fold();
  const fresh = await h.turn();
  assert.equal(fresh.session, undefined, 'a new session');
  assert.ok(fresh.stable.includes('Newer hints.') && !fresh.stable.includes(WAS));
  assert.ok(fresh.news === '' && !fresh.live.includes('was: '));
  const next = await h.turn();
  assert.equal(next.session, 'codex-s2');
  assert.equal(next.news, '', 'the new session began with the new text');
});

test('GitHub is asked before a session begins, new or after a fold, and that very session reads the new text; a running one does not wait for it', async (t) => {
  const h = setup(t);
  h.publish(SHIPPED.replace(WAS, 'Newer hints.'));
  assert.ok((await h.turn()).stable.includes('Newer hints.'), 'a new session');
  assert.equal(h.feed.looks, 1);

  h.publish(SHIPPED.replace(WAS, 'Newest hints.'));
  h.clock.advance(FEED_MIN_GAP_MS + 1);
  const going = await h.turn();
  assert.ok(!going.live.includes('Newest hints.') && !going.news.includes('Newest hints.'));
  assert.equal(h.feed.looks, 1, 'a session that goes on: the timer looks for it');
  h.fold();
  const fresh = await h.turn();
  assert.equal(h.feed.looks, 2);
  assert.ok(fresh.stable.includes('Newest hints.') && !fresh.stable.includes('Newer hints.'));
});

test('GitHub away: a session that begins reads the last version from GitHub, not the app\'s own', async (t) => {
  const h = setup(t);
  await h.arrives(SHIPPED.replace(WAS, 'Newer hints.'));
  h.feed.away = true;
  h.clock.advance(FEED_MIN_GAP_MS + 1);
  const first = await h.turn();
  assert.equal(h.feed.looks, 2, 'it was asked');
  assert.ok(first.stable.includes('Newer hints.') && !first.stable.includes(WAS));
});

test('my own text and the company\'s copy of the standard still begin a new session; the changed lines are the app\'s alone', async (t) => {
  const h = setup(t);
  await h.turn();
  h.org.add({ ...h.vid, instructions: 'Prefer long cuts.' });
  const own = await h.turn();
  assert.equal(own.session, undefined, 'my SYSTEM.md changed');
  assert.ok(own.stable.includes('Prefer long cuts.'));
  assert.equal((await h.turn()).session, 'codex-s2');
  writeFileSync(path.join(h.dir, 'prompts', 'standard.md'), '# How I work\nAs our company says.\n');
  (h.services.context as unknown as { templates: PromptTemplates }).templates.invalidate();
  const company = await h.turn();
  assert.equal(company.session, undefined);
  assert.ok(company.stable.includes('As our company says.') && !company.stable.includes(WAS));
  await h.arrives(SHIPPED.replace(WAS, 'Newer hints.'));
  assert.equal((await h.turn()).news, '', 'the company\'s copy stands: no news from a text it replaces');
});
