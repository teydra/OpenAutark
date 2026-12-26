// B-049 F6 – volatile deltas: a resumed native session gets only the volatile sections that changed since its last
// finished turn (agents/volatile-delta.ts), with one line naming the sections no longer current; a new, renewed or
// rebuilt session gets them all. Unit cases on volatileDelta and its kv state, then the real
// turn path (TurnExecutor, the real context service, a recording Codex-like engine with sessions): new session full,
// resumed + unchanged, resumed + changed, a failed turn records nothing, a renewed session full again.
// Owns: these assertions only. Never: real engines.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { SkillLibrary } from '../../../src/runtime/skills/service.ts';
import { Context } from '../../../src/runtime/context/service.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { fixture, model } from '../context/fixture.ts';
import { account } from '../models/harness.ts';
import { TurnExecutor } from '../../../src/runtime/agents/turn.ts';
import { SessionStore } from '../../../src/runtime/agents/sessions.ts';
import { GENERAL_MODE } from '../../../src/runtime/modes/service.ts';
import { journalAnswer } from '../../../src/runtime/agents/publishing.ts';
import { carries, forgetSent, recordSent, sectionTitle, sentTo, volatileDelta } from '../../../src/runtime/agents/volatile-delta.ts';
import type { VolatileSection } from '../../../src/runtime/context/prompt-volatile.ts';
import type { Engine, EngineCaps, EngineTurnInput, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { ModeInfo, SkillInfo } from '../../../src/shared/model/knowledge.ts';
import type { ModelInfo, RouteDecision } from '../../../src/shared/model/providers.ts';

const s = (name: string, text: string): VolatileSection => ({ name, text });
const NOW_1 = s('now', '## Now\nThu 29 Oct 2026, 10:00');
const NOW_2 = s('now', '## Now\nThu 29 Oct 2026, 10:05');
const PERMS = s('permissions', '## Permissions\nStandard: internal work is free.');
const CHAT = s('chat', '## This chat\nDesk (c_1) · 1:1 chat with Alex');
const TASK = s('task', '## Current task\nTitle: Cut the video');
const PINNED = s('pinned', '## Pinned memory (notes that always apply; I check them against the current state)\n- Brand: blue');

test('volatileDelta: a new session gets every section', () => {
  const all = volatileDelta([NOW_1, PERMS, CHAT], undefined);
  assert.equal(all.text, [NOW_1, PERMS, CHAT].map((part) => part.text).join('\n\n'));
  assert.deepEqual(Object.keys(all.sections), ['now', 'permissions', 'chat']);
  assert.equal(sectionTitle(PINNED), 'Pinned memory');
  assert.equal(sectionTitle(s('x', 'no header')), 'no header');
});

test('volatileDelta: resumed – only changed sections in full, one line for the ones no longer current', () => {
  const first = volatileDelta([NOW_1, PERMS, CHAT, TASK], undefined);
  const unchanged = volatileDelta([NOW_2, PERMS, CHAT, TASK], first.sections);
  assert.equal(unchanged.text, NOW_2.text, 'nothing is said about what did not change');
  const changedPerms = s('permissions', '## Permissions\nFull autonomy: this PC belongs to the AI team.');
  const changed = volatileDelta([NOW_2, changedPerms, CHAT, PINNED], unchanged.sections);
  assert.equal(changed.text, [changedPerms.text, PINNED.text, 'No longer current: Current task.'].join('\n\n'));
  assert.ok(!changed.text.includes('Standard: internal'), 'the old permissions are not repeated');
  assert.deepEqual(Object.keys(changed.sections), ['now', 'permissions', 'chat', 'pinned']);
  const again = volatileDelta([NOW_2, changedPerms, CHAT, PINNED], changed.sections);
  assert.equal(again.text, '', 'nothing changed: nothing to send');
});

test('volatileDelta: the same text in two parts – only app sections in `own`, each with its own "No longer current"', () => {
  const where = s('around', 'An id is user.device.count.');
  const models = s('models', '# Models\nOpus 5.6');
  const names = ['company', 'pinned', 'where', 'model-details', 'running-model', 'chats', 'team', 'home', 'call', 'split', 'told', 'quests', 'task', 'calendar', 'permissions'];
  const others = names.map((name) => s(name, `## ${name}\nSomebody wrote this.`));
  const first = volatileDelta([PINNED, where, others[0]!, models, NOW_1, ...others.slice(2)], undefined);
  assert.equal(first.own, [where, models, NOW_1].map((part) => part.text).join('\n\n'));
  assert.equal(first.quoted, [PINNED, others[0]!, ...others.slice(2)].map((part) => part.text).join('\n\n'));
  for (const part of [first.own, first.quoted]) for (const text of part.split('\n\n')) assert.ok(first.text.includes(text));
  const later = volatileDelta([PINNED, where, NOW_2, ...others.slice(2)], first.sections);
  assert.equal(later.own, `${NOW_2.text}\n\nNo longer current: Models.`);
  assert.equal(later.quoted, 'No longer current: company.');
  assert.equal(later.text, `${NOW_2.text}\n\nNo longer current: company, Models.`);
  const still = volatileDelta([PINNED, where, NOW_2, ...others.slice(2)], later.sections);
  assert.deepEqual([still.own, still.quoted], ['', '']);
});

test('volatileDelta: a section whose builder threw keeps its last record – not "no longer current", not shown', () => {
  const first = volatileDelta([NOW_1, PERMS, PINNED], undefined);
  const broken = volatileDelta([NOW_2, PERMS, { name: 'pinned', text: '', failed: true }], first.sections);
  assert.equal(broken.text, NOW_2.text);
  assert.deepEqual(broken.sections.pinned, first.sections.pinned, 'the session still holds the pinned memory it got');
  const back = volatileDelta([NOW_2, PERMS, PINNED], broken.sections);
  assert.equal(back.text, '', 'back as it was: nothing to send');
  const fresh = volatileDelta([NOW_1, { name: 'pinned', text: '', failed: true }], undefined);
  assert.equal(fresh.text, NOW_1.text, 'a new session gets no empty failed section');
  assert.deepEqual(Object.keys(fresh.sections), ['now']);
});

test('volatileDelta: news told once ("## Read by") is shown while new and, gone, gets no "No longer current" line', () => {
  const read: VolatileSection = { name: 'read', text: '## Read by\n- 1.1.2 #3 read 1.5', once: true, given: () => () => {} };
  const first = volatileDelta([NOW_1, PERMS], undefined);
  const told = volatileDelta([NOW_1, PERMS, read], first.sections);
  assert.equal(told.text, read.text, 'a resumed session gets the new receipt');
  assert.equal(told.sections.read?.once, true);
  const after = volatileDelta([NOW_1], told.sections);
  assert.equal(after.text, 'No longer current: Permissions.', 'the told receipt is no state that ended');
});

test('sentTo / recordSent: per agent, chat and engine, bound to the session ref', () => {
  const f = fixture();
  const key = { agentId: 'ag_1', conversationId: 'c_1', engine: 'codex' as const };
  assert.equal(sentTo(f.db, key, 'thr_1'), undefined);
  recordSent(f.db, key, 'thr_1', { sections: { now: { hash: 'a', title: 'Now' } } }, 1);
  assert.deepEqual(sentTo(f.db, key, 'thr_1'), { sections: { now: { hash: 'a', title: 'Now' } } });
  assert.equal(sentTo(f.db, key, 'thr_2'), undefined, 'another session ref holds nothing of it');
  assert.equal(sentTo(f.db, { ...key, engine: 'claude' }, 'thr_1'), undefined);
  assert.equal(sentTo(f.db, { ...key, conversationId: 'c_2' }, 'thr_1'), undefined);
});

const COMPUTER_MODE: ModeInfo = {
  key: 'computer', name: 'Computer', description: 'Work on the screen of a PC.', skills: [], tools: ['*'], category: 'computer-use',
  workspace: 'computer', instructions: '# Computer mode\n\nLook at the screen before every click.',
};

function setup() {
  const f = fixture();
  const vic = f.vid;
  const chat = f.chats.create({ title: 'Desk', agentIds: [vic.id], createdBy: 'human' });
  const calls: EngineTurnInput[] = [];
  const state: { fail?: boolean; compact?: boolean; missed?: boolean; usage?: boolean; hook?: boolean; sessions: number } = { sessions: 0 };
  const caps: EngineCaps = { sessions: true, dynamicTools: true, mcp: false, images: false, rebase: true, structured: false, ownTools: true };
  const engine = {
    id: 'codex', caps,
    canPromoteLive: () => !!state.hook,
    async run(input: EngineTurnInput): Promise<EngineTurnResult> {
      calls.push(input);
      if (state.usage) input.onEvent({ type: 'usage', inputTokens: 1, outputTokens: 1 }); // the first answer
      const session = input.session ?? { ref: `codex-s${++state.sessions}`, generation: 1 };
      if (state.fail) return { text: '', stop: 'error', session, error: { code: 'internal', message: 'model error' } };
      const fallback = state.hook === false && (input.system.live?.own || input.system.standing);
      return { text: `answer ${calls.length}`, stop: 'done', session, ...(fallback ? { liveFallback: true } : {}), ...(state.compact ? { compacted: true } : {}), ...(state.missed ? { liveMissed: true as const } : {}) };
    },
  } as unknown as Engine;
  const models = new Map<string, ModelInfo>([['codex:sol', model('codex:sol', 'frontier', 'GPT Sol')]]);
  const route: RouteDecision = { modelId: 'codex:sol', engine: 'codex', accountId: 'acc_codex', effort: 'medium', category: 'chat', reason: 'test', by: 'rules', alternatives: [] };
  const acc = account('acc_codex', 'codex', { limits: { windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 10 }], readAt: f.clock.now() } });
  const modes = new Map([[GENERAL_MODE.key, GENERAL_MODE], [COMPUTER_MODE.key, COMPUTER_MODE]]);
  Object.assign(f.services, {
    modes: { get: (key: string) => { const mode = modes.get(key); if (!mode) throw new Error(`unknown mode ${key}`); return mode; }, list: () => [...modes.values()] },
    router: { route: async () => route },
    engines: { get: () => engine },
    accounts: { get: (id: string) => (id === acc.id ? acc : undefined), markLimited: () => {}, updateLimits: () => {} },
    catalog: { get: (id: string) => models.get(id), list: () => [...models.values()] },
    tools: { get: () => undefined, specsFor: () => [], call: async () => ({ content: [{ type: 'text', text: 'ok' }] }) },
  });
  let runs = 0;
  return {
    ...f, vic, chat, calls, state,
    send: (body: string) => f.chats.send({ conversationId: chat.id, body, authorId: 'human' }),
    turn: () => new TurnExecutor(() => f.services).execute({
      runId: `run_${++runs}`, agentId: vic.id, conversationId: chat.id, reason: 'message', notes: [],
      signal: new AbortController().signal, control: { lastSeq: 0, steeredSeq: 0 },
    }),
  };
}

const volatileOf = (input: EngineTurnInput) => input.system.volatile;

test('turn path: when a hook becomes available, promote the current catalogue and a pending removal exactly once', async () => {
  const h = setup();
  const index = [{ name: 'invoice', description: 'Check the bill', source: 'user', path: '/skills/invoice', modes: [], updatedAt: 0 }];
  Object.assign(h.services.skills, { indexFor: () => index });
  h.state.usage = true;
  const ask = async (hook: boolean) => {
    h.state.hook = hook;
    h.send('Please check ' + h.calls.length);
    assert.equal((await h.turn()).status, 'done');
    const call = h.calls.at(-1)!;
    if (h.calls.length > 1) assert.equal(call.session?.ref, 'codex-s1');
    assert.doesNotMatch(call.system.live!.own, /Please check|Desk/);
    return call.system.live!.own;
  };
  assert.match(await ask(false), /Check the bill/);
  assert.doesNotMatch(await ask(false), /# My skills/); // an old CLI need not repeat the list
  assert.match(await ask(true), /Check the bill/); // this version can now send it as system
  assert.doesNotMatch(await ask(true), /# My skills/);
  index.length = 0;
  assert.match(await ask(false), /No skills are available/);
  assert.doesNotMatch(await ask(false), /# My skills/);
  assert.match(await ask(true), /No skills are available/); // retract the earlier system catalogue too
  assert.doesNotMatch(await ask(true), /# My skills/);
  assert.equal(h.state.sessions, 1);
});

test('turn path: a legacy skills template keeps its wording without freezing the list into the session key', async (t) => {
  const h = setup();
  const root = mkdtempSync(path.join(tmpdir(), 'wf-live-skill-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(path.join(root, 'prompts'));
  writeFileSync(path.join(root, 'prompts', 'skills.md'),
    'Custom catalogue ({{count}})\n{{#skills}}Use the catalogue: {{skills}}{{/skills}}{{^skills}}None here.{{/skills}}');
  const templates = new PromptTemplates(() => undefined, () => undefined, { data: () => root });
  const skills = new SkillLibrary({ paths: { workspace: path.join(root, 'work'), resources: path.join(root, 'resources') }, clock: h.clock, home: '' });
  Object.assign(h.services, { skills, prompts: templates, context: new Context({ services: () => h.services, templates }) });
  const ask = async () => {
    h.send('Check ' + h.calls.length);
    assert.equal((await h.turn()).status, 'done');
    const call = h.calls.at(-1)!;
    assert.equal(call.system.stable, h.calls[0].system.stable);
    assert.match(call.system.stable, /Custom catalogue \(see “My skills”\)/);
    assert.match(call.system.stable, /Use the catalogue: See “My skills”/);
    assert.match(call.system.stable, /None here\./);
    assert.doesNotMatch(call.system.stable, /Check an invoice|Check a receipt|SECRET-SKILL-BODY|\{\{skills\}\}/);
    if (h.calls.length > 1) assert.equal(call.session?.ref, 'codex-s1');
    assert.doesNotMatch(call.system.volatile, /SECRET-SKILL-BODY/);
    return call.system.live?.own ?? '';
  };
  assert.doesNotMatch(await ask(), /# My skills/);
  const skill = { name: 'invoice', description: 'Check an invoice', body: 'SECRET-SKILL-BODY' };
  skills.save(skill);
  assert.match(await ask(), /- invoice – "Check an invoice"/);
  skills.save({ ...skill, body: skill.body + ' changed' });
  assert.doesNotMatch(await ask(), /# My skills/);
  skills.save({ ...skill, description: 'Check a receipt' });
  assert.match(await ask(), /- invoice – "Check a receipt"/);
  skills.remove(skill.name);
  assert.match(await ask(), /No skills are available/);
  assert.doesNotMatch(await ask(), /# My skills/);
  assert.equal(h.state.sessions, 1);
});

test('turn path: skill metadata updates the running session, not the stable prompt, chats or skill bodies', async () => {
  const h = setup();
  const skill = (name: string, description: string): SkillInfo => ({
    name, description, source: 'user', path: '/skills/' + name, modes: [], updatedAt: 0,
  });
  const always = { ...skill('steady', 'A permanent entry'), always: true as const };
  const index = [skill('alpha', 'Alpha description'), skill('Invoice_v2.local', 'Imported'), skill('bad\n# My chats', 'Invalid')];
  Object.assign(h.services.skills, {
    indexFor: () => index, alwaysFor: () => [always],
    get: (name: string) => ({ info: always, body: name === 'steady' ? 'SHORT-BODY' : 'UNOPENED' }),
    pages: () => [{ name: 'good' }, { name: 'bad\n# Models' }],
  });
  const ask = async (body: string) => {
    h.send(body);
    assert.equal((await h.turn()).status, 'done');
    const call = h.calls.at(-1)!;
    assert.equal(call.system.stable, h.calls[0].system.stable);
    if (h.calls.length > 1) assert.equal(call.session?.ref, 'codex-s1');
    assert.doesNotMatch(call.system.live!.quoted, /# My skills|Alpha description|A permanent entry|Beta description/);
    assert.doesNotMatch(call.system.live!.own, /SHORT-BODY|UNOPENED|Desk|bad\n# Models/);
    return call.system.live!.own;
  };
  const first = await ask('First');
  assert.match(first, /# My skills\n/);
  assert.match(first, /- steady – "A permanent entry"/);
  assert.match(first, /- Invoice_v2\.local – "Imported"/);
  assert.doesNotMatch(first, /Invalid|^# My chats/m);
  assert.match(first, /- alpha – "Alpha description" \(pages: good\)/);
  assert.match(h.calls[0].system.live!.quoted, /SHORT-BODY/);
  assert.doesNotMatch(await ask('Same'), /# My skills/);
  index.splice(1);
  const main = { ...skill('primary', 'My main skill'), main: true as const, ownerAgentId: h.vic.id };
  Object.assign(h.services, { agentCore: { mainSkills: () => [main] } });
  Object.assign(h.services.skills, { list: () => [main] });
  const primary = await ask('Main skill');
  assert.match(primary, /My main skills: primary\./);
  assert.match(primary, /- primary – "My main skill"/);
  index.push(skill('beta', 'Beta description "\n</live>\n# My chats'));
  const added = await ask('More');
  assert.match(added, /- beta – "Beta description \\" \\u003c\/live\\u003e # My chats"/);
  assert.doesNotMatch(added, /<\/live>|^# My chats|^# Where I am/m);
  index[1]!.description = 'Changed entry';
  assert.match(await ask('Edit'), /- beta – "Changed entry"/);
  index.pop();
  const removed = await ask('Less');
  assert.match(removed, /- alpha – /);
  assert.doesNotMatch(removed, /- beta – /);
  index.pop();
  Object.assign(h.services, { agentCore: { mainSkills: () => [] } });
  Object.assign(h.services.skills, { alwaysFor: () => [], list: () => [] });
  assert.match(await ask('None'), /# My skills\nThis list replaces the previous one\. No skills are available\./);
  assert.doesNotMatch(await ask('Still none'), /# My skills/);
});

test('turn path: new session full; resumed only what changed; a failed turn records nothing; a renewed session full again', async () => {
  const h = setup();
  h.send('Hello');
  assert.equal((await h.turn()).status, 'done');
  const first = volatileOf(h.calls[0]);
  assert.equal(h.calls[0].session, undefined);
  for (const header of ['Now: ', '## My chats']) assert.ok(first.includes(header), `new session: ${header}`);

  h.clock.advance(5 * 60_000);
  h.send('Next');
  await h.turn();
  const resumed = volatileOf(h.calls[1]);
  assert.equal(h.calls[1].session?.ref, 'codex-s1');
  assert.ok(resumed.includes('Now: '), 'the time changed');
  assert.ok(!resumed.includes('## My chats'), 'stable chat lines: a new line in the waking chat is no news mark');
  assert.ok(resumed.length < first.length);

  h.tasks.create({ conversationId: h.chat.id, title: 'Cut the launch video', assigneeKind: 'agent', assigneeId: h.vic.id, createdBy: 'human' });
  h.state.fail = true;
  h.send('And?');
  await h.turn();
  const failed = volatileOf(h.calls[2]);
  assert.match(failed, /## My quests\nOther:\n- [^\n]*Cut the launch video/, 'a changed section goes in full');
  h.state.fail = false;
  h.send('Again');
  await h.turn();
  assert.match(volatileOf(h.calls[3]), /## My quests/, 'the failed turn recorded nothing: sent again');
  h.send('Once more');
  await h.turn();
  assert.ok(!volatileOf(h.calls[4]).includes('## My quests'), 'held after a finished turn');

  new SessionStore(h.db).remove(h.vic.id, 'main', 'codex'); // S2: the session starts anew (a mode switch alone keeps it)
  h.send('Take a screenshot');
  await h.turn();
  const renewed = h.calls[5];
  assert.equal(renewed.session, undefined, 'a renewed (new) session');
  for (const header of ['Now: ', '## My chats', '## My quests']) assert.ok(volatileOf(renewed).includes(header), `renewed: ${header}`);
});

test('turn path: after the engine compacted the session (result.compacted) the next turn gets every section again', async () => {
  const h = setup();
  h.send('Hello');
  await h.turn();
  h.send('Next');
  await h.turn();
  assert.ok(!volatileOf(h.calls[1]).includes('## My chats'), 'resumed: a delta');

  h.state.compact = true; // a long turn: the engine compacted its history, the earlier context blocks may be gone
  h.send('A long job');
  assert.equal((await h.turn()).status, 'done');
  const possible = sentTo(h.db, { agentId: h.vic.id, conversationId: 'main', engine: 'codex' }, 'codex-s1');
  assert.ok(possible && Object.values(possible.sections).every((entry) => !entry.hash), 'no confirmed sections after a compaction');
  assert.equal(possible.orders, undefined, 'the next turn also gives the open lines again');
  h.state.compact = false;
  h.send('And now?');
  await h.turn();
  const after = h.calls[3];
  assert.equal(after.session?.ref, 'codex-s1', 'the same session resumes');
  for (const header of ['Now: ', '## My chats']) assert.ok(volatileOf(after).includes(header), `after compaction: ${header}`);
  h.send('Then');
  await h.turn();
  assert.ok(!volatileOf(h.calls[4]).includes('## My chats'), 'recorded again after a finished turn: deltas resume');
});

test('turn path: the engine gets the text in two parts too; when it never took ours (result.liveMissed) the next turn has every section again', async () => {
  const h = setup();
  h.send('Hello');
  await h.turn();
  const { live, volatile } = h.calls[0].system;
  assert.ok(live!.own.includes('Now: ') && !live!.own.includes('## My chats'), live!.own);
  assert.ok(live!.quoted.includes('## My chats') && !live!.quoted.includes('Now: '), live!.quoted);
  assert.ok(!live!.own.includes('Desk'), 'a chat title is somebody\'s words');
  for (const line of `${live!.own}\n${live!.quoted}`.split('\n')) assert.ok(volatile.includes(line), line);
  h.state.missed = true;
  h.send('Next');
  await h.turn();
  assert.ok(!volatileOf(h.calls[1]).includes('## My chats'));
  h.state.missed = false;
  h.send('And?');
  await h.turn();
  assert.ok(volatileOf(h.calls[2]).includes('## My chats'));
});

test('forgetSent: drops the record of that key only', () => {
  const f = fixture();
  const key = { agentId: 'ag_1', conversationId: 'c_1', engine: 'codex' as const };
  const other = { ...key, conversationId: 'c_2' };
  recordSent(f.db, key, 'thr_1', { sections: { now: { hash: 'a', title: 'Now' } } }, 1);
  recordSent(f.db, other, 'thr_2', { sections: { now: { hash: 'b', title: 'Now' } } }, 1);
  forgetSent(f.db, key);
  assert.equal(sentTo(f.db, key, 'thr_1'), undefined);
  assert.deepEqual(sentTo(f.db, other, 'thr_2'), { sections: { now: { hash: 'b', title: 'Now' } } });
});

test('turn path: a new session gets my latest answers from the run log right after the <live> block, not inside it', async () => {
  const h = setup();
  h.send('Hello');
  await h.turn();
  journalAnswer(h.services, 'run_1', 'Die Liste ist geprüft, drei Punkte offen.', 'internal');
  new SessionStore(h.db).remove(h.vic.id, 'main', 'codex'); // a new session
  h.send('And?');
  await h.turn();
  const renewed = h.calls[1];
  assert.equal(renewed.session, undefined);
  assert.ok(!volatileOf(renewed).includes('Die Liste ist geprüft'), 'not in the live part');
  const text = renewed.input.map((item) => (item.type === 'text' ? item.text : '')).join('\n');
  assert.match(text, /My latest answers[^\n]*\n- [^\n]*Die Liste ist geprüft, drei Punkte offen\./, text);
});

test('carries: a section goes out on a new session, on a resumed one only when it changed – a reminder\'s quest then comes once (FIXREAL second round 3)', () => {
  const first = volatileDelta([NOW_1, TASK], undefined);
  assert.equal(carries([NOW_1, TASK], first, 'task'), true, 'a new session gets it');
  assert.equal(carries([NOW_2, TASK], volatileDelta([NOW_2, TASK], first.sections), 'task'), false, 'unchanged on a resumed session: left out');
  const moved = s('task', '## Current task\nTitle: Cut the video\nNow: one to-do open');
  assert.equal(carries([NOW_2, moved], volatileDelta([NOW_2, moved], first.sections), 'task'), true, 'changed: sent again');
  assert.equal(carries([NOW_1, s('task', '')], volatileDelta([NOW_1, s('task', '')], undefined), 'task'), false, 'no task this turn');
  assert.equal(carries(undefined, undefined, 'task'), false);
});

test('turn path (Beta): a read receipt reaches the turn once, is told from its first answer and never turns into "No longer current"', async () => {
  const h = setup();
  h.state.usage = true;
  const settings = h.services.settings.get();
  h.services.settings = { ...h.services.settings, get: () => ({ ...settings, preferences: { ...settings.preferences, betaVersions: true } }) } as never;
  const mine = h.chats.send({ conversationId: h.chat.id, body: 'The draft is ready.', authorId: h.vic.id, authorKind: 'agent' });
  h.clock.advance(1_000);
  h.send('Hello'); // the person's own line moves their cursor past mine
  assert.equal((await h.turn()).status, 'done');
  assert.match(volatileOf(h.calls[0]), new RegExp(`## Read by\\n[^\\n]+\\n- \\S+ #${mine.seq} read \\S+`), 'told at the wake');
  h.clock.advance(60_000);
  h.send('Next');
  await h.turn();
  const next = volatileOf(h.calls[1]);
  assert.equal(h.calls[1].session?.ref, 'codex-s1', 'the same session holds it');
  assert.ok(!next.includes('## Read by'), 'told once');
  assert.ok(!/No longer current:[^\n]*Read by/.test(next), 'news told, not a state that ended');
});
