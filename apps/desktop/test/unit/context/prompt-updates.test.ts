// Owns: following each text's standard and one review per edited copy (context/prompt-updates.ts, KI-Texte 02.12.2026) –
// untouched copies follow, an edited company copy goes to the reviewer once with the changed lines, an agent's own copy
// and its own "# How I work" reach that agent once, a security copy is the person's and kept before anything happens to it, a reviewer on another PC keeps the change waiting, and the first
// look only records.
// Never: calls live models or changes real user data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { reviewTexts, promptUpdateReference } from '../../../src/runtime/context/prompt-updates.ts';
import { OVERRIDABLE, PromptTemplates, type PromptName } from '../../../src/runtime/context/templates.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { WakeQueueImpl } from '../../../src/runtime/wakes/queue.ts';
import { clock, tempDir } from '../store/helpers.ts';

type Services = Parameters<typeof reviewTexts>[0];
const DEFAULT = '# Team rules\nWork toward the result.';
const NEXT = '# Team rules\nWork toward the result and report evidence.';

function setup() {
  const temp = tempDir('wf-prompt-updates-');
  const data = path.join(temp.dir, 'data');
  const resources = path.join(temp.dir, 'resources');
  mkdirSync(path.join(resources, 'prompts'), { recursive: true });
  mkdirSync(path.join(data, 'prompts'), { recursive: true });
  const database = path.join(data, 'test.db');
  let db = new Db(database);
  migrate(db);
  const time = clock();
  let queue = new WakeQueueImpl({ db, clock: time });
  const warnings: unknown[] = [];
  let agents = [{ id: 'manager', template: 'manager' }, { id: 'other' }] as Agent[];
  const texts: Record<string, string> = {};
  const s = {
    db, clock: time, paths: { data, resources },
    wakes: queue, org: { list: () => agents, instructions: (id: string) => texts[id] ?? '' },
    settings: { get: () => ({ security: { mode: 'trust' } }) },
    log: { warn: (...args: unknown[]) => warnings.push(args) },
  } as unknown as Services;
  const file = (name: PromptName) => path.join(data, 'prompts', `${name}.md`);
  const ship = (text: string, name: PromptName = 'standard') => writeFileSync(path.join(resources, 'prompts', `${name}.md`), text);
  const own = (text: string, name: PromptName = 'standard') => writeFileSync(file(name), text);
  const templates = () => new PromptTemplates(() => path.join(resources, 'prompts'), () => undefined, { data: () => data });
  return {
    s, get db() { return db; }, get queue() { return queue; }, warnings, file, ship, own, templates, texts, data,
    agents: (next: Agent[]) => { agents = next; },
    restart: () => {
      db.close();
      db = new Db(database);
      queue = new WakeQueueImpl({ db, clock: time });
      Object.assign(s, { db, wakes: queue });
    },
    done: () => { db.close(); temp.cleanup(); },
  };
}

test('plain defaults use the newest standard without writing a copy or waking an agent', (t) => {
  const f = setup(); t.after(f.done);
  f.ship(DEFAULT); reviewTexts(f.s);
  f.ship(NEXT); reviewTexts(f.s);
  assert.equal(f.templates().text('standard'), NEXT);
  assert.equal(existsSync(f.file('standard')), false);
  assert.equal(f.queue.pending(), 0);
});

test('an unchanged copied default follows an update, including cleaned comments and CRLF', (t) => {
  const f = setup(); t.after(f.done);
  f.ship(DEFAULT); f.own(`<!-- own copy -->\r\n${DEFAULT.replaceAll('\n', '\r\n')}\r\n`);
  reviewTexts(f.s);
  f.ship(NEXT); reviewTexts(f.s);
  assert.equal(readFileSync(f.file('standard'), 'utf8'), `${NEXT}\n`);
  assert.equal(f.queue.pending(), 0);
});

test('the first look only records; an edited copy stays byte for byte and the reviewer hears the next standard once, with the changed lines, also across a reopen', (t) => {
  const f = setup(); t.after(f.done);
  const custom = '<!-- local agreement -->\r\nUse our agreed invoice wording.\r\n';
  f.ship(DEFAULT); f.own(custom); reviewTexts(f.s);
  assert.equal(f.queue.pending(), 0, 'what is here at the first look is intentional');
  f.ship(NEXT); reviewTexts(f.s);
  const wake = f.queue.list('manager')[0];
  assert.equal(wake.reason, 'review');
  assert.equal(wake.origin?.source, 'system-prompt:standard');
  assert.ok(wake.note!.includes(f.file('standard')));
  assert.ok(wake.note!.includes('was: Work toward the result.') && wake.note!.includes('now: Work toward the result and report evidence.'), 'the changed lines');
  assert.match(wake.note!, /take the new standard.*keep it/s);
  assert.equal(readFileSync(f.file('standard'), 'utf8'), custom);
  f.queue.done([wake.id]);
  f.restart();
  reviewTexts(f.s);
  assert.equal(f.queue.pending(), 0);
  assert.equal(readFileSync(f.file('standard'), 'utf8'), custom);
});

test('a long change names both whole texts instead of its lines; each new standard brings exactly one new review', (t) => {
  const f = setup(); t.after(f.done);
  f.ship(DEFAULT); reviewTexts(f.s); f.own('Custom team instructions.');
  f.ship(NEXT); reviewTexts(f.s);
  f.queue.done(f.queue.list('manager').map((wake) => wake.id));
  const long = `${NEXT}\n${'New instructions.\n'.repeat(600)}`.trim();
  f.ship(long); reviewTexts(f.s); reviewTexts(f.s);
  const wakes = f.queue.list('manager');
  assert.equal(wakes.length, 1);
  const reference = promptUpdateReference(f.s.paths, 'standard', long);
  assert.ok(wakes[0].note!.includes(reference));
  assert.equal(readFileSync(reference, 'utf8'), `${long}\n`);
  assert.ok(wakes[0].note!.includes('More changed than reads as lines.'));
  assert.ok(wakes[0].note!.length < 4000);
});

test('a current default copied into the company copy needs no review', (t) => {
  const f = setup(); t.after(f.done);
  f.ship(DEFAULT); reviewTexts(f.s);
  f.ship(NEXT); f.own(NEXT); reviewTexts(f.s);
  assert.equal(f.queue.pending(), 0);
});

test('a reviewer away keeps the change waiting; then a manager is chosen before the first agent', (t) => {
  const f = setup(); t.after(f.done);
  f.ship(DEFAULT); reviewTexts(f.s); f.own('Custom instructions.');
  f.agents([{ id: 'archived', template: 'manager', archivedAt: 1 }] as Agent[]);
  f.ship(NEXT); reviewTexts(f.s);
  assert.equal(new KvRepo(f.db).get<{ pendingFrom?: string }>('prompt-defaults', 'prompts/standard.md')?.pendingFrom, DEFAULT);
  f.agents([{ id: 'first' }, { id: 'manager', template: 'manager' }] as Agent[]);
  reviewTexts(f.s);
  assert.equal(f.queue.list('manager').length, 1);
  assert.ok(f.queue.list('manager')[0].note!.includes('was: Work toward the result.'), 'the change from where it started');
  assert.equal(f.queue.list('first').length, 0);
  reviewTexts(f.s);
  assert.equal(f.queue.list('manager').length, 1, 'offered once');
});

test('a wake failure rolls back its row and marker, so the next start retries', (t) => {
  const f = setup(); t.after(f.done);
  f.ship(DEFAULT); reviewTexts(f.s); f.own('Custom instructions.'); f.ship(NEXT);
  const wakes = { wake: (request: Parameters<RuntimeServices['wakes']['wake']>[0]) => { f.queue.wake(request); throw new Error('wake failed'); } } as unknown as RuntimeServices['wakes'];
  reviewTexts({ ...f.s, wakes });
  assert.equal(f.queue.pending(), 0);
  assert.equal(new KvRepo(f.db).get<{ text: string }>('prompt-defaults', 'prompts/standard.md')?.text, DEFAULT, 'the marker stays at the old standard');
  assert.equal(f.warnings.length, 1);
  reviewTexts(f.s);
  assert.equal(f.queue.pending(), 1);
});

test('a changed standard reaches each agent with its own "# How I work" once, with the changed lines; the others follow by themselves', (t) => {
  const f = setup(); t.after(f.done);
  Object.assign(f.texts, { mine: '# How I work\nMy own way.\n\n## My role\nWriter.', plain: '## My role\nEditor.' });
  f.agents([{ id: 'manager', template: 'manager' }, { id: 'mine' }, { id: 'plain' }] as Agent[]);
  f.ship(DEFAULT); reviewTexts(f.s);
  assert.equal(f.queue.pending(), 0, 'the first look only records the default');
  f.ship(NEXT); reviewTexts(f.s); reviewTexts(f.s);
  assert.equal(f.queue.list('plain').length, 0, 'the standard reaches an agent without its own part by itself');
  assert.equal(f.queue.list('manager').length, 0);
  const [wake] = f.queue.list('mine');
  assert.equal(f.queue.list('mine').length, 1, 'once');
  assert.ok(wake.note!.includes('my own "# How I work"') && wake.note!.includes('now: Work toward the result and report evidence.'));
  assert.equal(existsSync(f.file('standard')), false, 'no copy is written');
});

test('an agent\'s own copy of a text (agents/<id>/prompts/language.md) hears a changed standard once', (t) => {
  const f = setup(); t.after(f.done);
  f.agents([{ id: 'manager', template: 'manager' }, { id: 'lena' }] as Agent[]);
  f.ship('I speak with them in {{language}}.', 'language'); reviewTexts(f.s);
  mkdirSync(path.join(f.data, 'agents', 'lena', 'prompts'), { recursive: true });
  writeFileSync(path.join(f.data, 'agents', 'lena', 'prompts', 'language.md'), 'Maria reads German best.');
  f.ship('I speak with them in {{language}}; the team too.', 'language'); reviewTexts(f.s); reviewTexts(f.s);
  assert.equal(f.queue.list('lena').length, 1);
  assert.equal(f.queue.list('manager').length, 0, 'no company copy, no reviewer');
});

/** The Trust AI money text: shipped, and as the company's or an agent's copy. */
function money(f: ReturnType<typeof setup>) {
  const write = (file: string, text: string) => { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); return file; };
  const rel = ['security', 'trust', 'money.md'];
  return {
    ship: (text: string) => write(path.join(f.s.paths.resources, ...rel), text),
    own: (text: string, ...owner: string[]) => write(path.join(f.data, ...owner, ...rel), text),
  };
}

test('an edited Trust AI security text is the person\'s: the note asks for their word, the copy stays and is kept whole', (t) => {
  const f = setup(); t.after(f.done);
  const m = money(f);
  f.agents([{ id: 'manager', template: 'manager' }, { id: 'lena' }] as Agent[]);
  m.ship('Ask before each payment.'); reviewTexts(f.s);
  const texts = { manager: '<!-- agreed on 3 December -->\nAsk above 50 euros.\n', lena: 'Never pay.\n' };
  const files = { manager: m.own(texts.manager), lena: m.own(texts.lena, 'agents', 'lena') };
  m.ship('Ask before each payment, small ones too.'); reviewTexts(f.s);
  for (const id of ['manager', 'lena'] as const) {
    const [wake, more] = f.queue.list(id);
    assert.equal(more, undefined);
    assert.match(wake.note!, /the person's to change.*they decide in Settings › Security/);
    assert.doesNotMatch(wake.note!, /I decide|I remove/);
    assert.equal(readFileSync(/also kept at (.+)$/m.exec(wake.note!)![1]!, 'utf8'), texts[id], 'comments too');
    assert.equal(readFileSync(files[id], 'utf8'), texts[id]);
  }
});

test('an untouched security copy is kept before it makes way for the new standard; one that cannot be kept stays', (t) => {
  for (const blocked of [false, true]) {
    const f = setup(); t.after(f.done);
    const m = money(f);
    m.ship('Ask before each payment.');
    const copy = '<!-- as delivered, read by me -->\nAsk before each payment.\n';
    const file = m.own(copy);
    reviewTexts(f.s);
    const updates = path.join(f.data, 'prompts', 'updates');
    if (blocked) writeFileSync(updates, 'a file where the folder would be');
    m.ship('Ask before each payment, small ones too.'); reviewTexts(f.s);
    assert.equal(existsSync(file), blocked);
    assert.equal(f.warnings.length, blocked ? 1 : 0);
    if (!blocked) assert.deepEqual(readdirSync(updates).map((name) => readFileSync(path.join(updates, name), 'utf8')), [copy]);
    assert.equal(f.queue.pending(), 0);
  }
});

test('every overridable prompt has its own reference and review source', (t) => {
  const f = setup(); t.after(f.done);
  for (const name of OVERRIDABLE) f.ship(`${DEFAULT} ${name}`, name);
  reviewTexts(f.s);
  for (const name of OVERRIDABLE) { f.ship(`${NEXT} ${name}`, name); f.own(`Custom ${name}`, name); }
  reviewTexts(f.s);
  const wakes = f.queue.list('manager');
  assert.equal(wakes.length, OVERRIDABLE.size);
  assert.equal(new Set(wakes.map((wake) => wake.origin?.source)).size, OVERRIDABLE.size);
  for (const name of OVERRIDABLE) assert.ok(wakes.some((wake) => wake.note!.includes(`prompts/${name}.md`)));
});
