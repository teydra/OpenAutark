// Context.prompt(): the stable sections in reading order (Who I am, My SYSTEM.md, My environment, Skills, More tools,
// Rich answers, Mode) and their determinism, SYSTEM.md as the whole standing text (its "# How I work" inside, no comment
// reaching the model), block tiers, the live sections (time, chats, pinned cap, my quests and the current work –
// absolute times, no counters) and the templates; How I work (the one standard resources/prompts/standard.md): the
// agent's own voice, the stances it keeps and its size.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fixture, model, route, RESOURCES, VIDEO_MODE } from './fixture.ts';
import { blockLine, blockPrompt } from '../../../src/shared/blocks/prompt.ts';
import { cleanTemplate, loadTemplates, renderTemplate } from '../../../src/runtime/context/templates.ts';
import { ALWAYS_CHARS } from '../../../src/runtime/knowledge/always.ts';
import { ownHowIWork } from '../../../src/runtime/org/system-parts.ts';
import { promptKey } from '../../../src/runtime/agents/session-key.ts';
import type { SkillInfo } from '../../../src/shared/model/knowledge.ts';

const TEMPLATES = loadTemplates(path.join(RESOURCES, 'prompts'));
const SKILL: SkillInfo = { name: 'remotion-video', description: 'Animate videos with Remotion. Use for motion graphics.', source: 'builtin', path: '/skills/remotion-video', modes: ['video'], updatedAt: 0 };
// KI-Texte 02.12.2026: one standard (resources/prompts/standard.md) with parts for those who lead and per mode.
const STANDARD = cleanTemplate(readFileSync(path.join(RESOURCES, 'prompts', 'standard.md'), 'utf8'));
/** The values of the standard's parts: an agent who leads or not, Trust AI mode. */
const parts = (kind: 'agent' | 'manager') => ({ leads: kind === 'manager' ? 'yes' : '', trust: 'yes' });
const HOW = ownHowIWork(renderTemplate(STANDARD, { user_name: 'Alexandra', owner: 'Alexandra', ...parts('agent') })).how;
const LEAD = ownHowIWork(renderTemplate(STANDARD, { user_name: 'Alexandra', owner: 'Alexandra', ...parts('manager') })).how;

function setup() {
  const f = fixture({ skills: [SKILL] });
  const chat = f.chats.create({ agentIds: [f.vid.id], createdBy: 'human' });
  return { ...f, chat };
}

test('stable prompt: every section present, in reading order, placeholders filled, secrets redacted', () => {
  const f = setup();
  const { stable } = f.context.prompt({ agent: f.vid, conversationId: f.chat.id, mode: VIDEO_MODE, route: route() });
  const marks = [
    '# Who I am\nI am Vic, Video editor at Acme GmbH – a long-lived member',
    'Chat members are people – the CEO Alex and colleagues – and AI colleagues', // B-050 K3: member-neutral
    '# My SYSTEM.md\nMy whole standing text',
    'Prefer short cuts.',
    '## My environment\nThis PC:',
    'whose language is set to German.', // the app's language is a fact, no rule
    '## Skills',
    '## Rich answers',
    '## Mode: Video',
  ];
  let last = -1;
  for (const mark of marks) {
    const index = stable.indexOf(mark);
    assert.ok(index > last, `missing or out of order: ${mark}`);
    last = index;
  }
  for (const text of ['My team: Marketing.', 'My area: Company.', 'I report to Mia (Manager).', 'Cut tight. Export H.264.', 'Skills hold the craft and typical mistakes', 'secret://']) {
    assert.ok(stable.includes(text), `missing: ${text}`);
  }
  assert.ok(!stable.includes('## My instructions') && !stable.includes('## My folder') && !stable.includes('Time zone of'), 'one path; the zone stands in "## Now"');
  assert.ok(!stable.includes('# Video mode'), 'mode heading is replaced by the section heading');
  assert.ok(!stable.includes('hunter2'), 'secret values are redacted');
  assert.ok(!/\{\{|\}\}/.test(stable), 'no unresolved placeholders');
  assert.ok(!/2026|11:00/.test(stable), 'no dates or times in the stable part');
});

test('owner 14.11.: my SYSTEM.md is my whole standing text – its "# How I work" stands in it, after my role (owner 06.12.2026), no team text beside it, no comment reaches the model', () => {
  const f = setup();
  const own = f.org.add({ ...f.vid, instructions: '# How I work\nMy own way of working.\n\n## My role\nVideo editor.\n\n<!-- Autark standard: agent · 0123abcd\nThe standard text.\n-->' });
  const { stable } = f.context.prompt({ agent: own, mode: VIDEO_MODE, route: route() });
  assert.ok(stable.includes('# My SYSTEM.md\nMy whole standing text'), stable.slice(0, 800));
  assert.ok(stable.indexOf('## My role\nVideo editor.\n\n# How I work\nMy own way of working.') > stable.indexOf('# My SYSTEM.md'), 'who I am in my work first, then how I work');
  assert.ok(!stable.includes('like a capable colleague'), 'no team text is read beside it');
  assert.ok(!stable.includes('The standard text') && !stable.includes('<!--'), 'the standard comment stays in the file');
});

test('the shipped standard\'s "# How I work" of my kind follows my own text (owner 06.12.2026: who one is and what one does there first), read at prompt time; an old comment block is ignored', () => {
  const f = setup();
  const worker = f.org.add({ ...f.vid, instructions: '## My role\nVideo editor.\n\n<!-- Autark standard: agent · 0123abcd\nThe old standard text.\n-->' });
  const { stable } = f.context.prompt({ agent: worker, mode: VIDEO_MODE, route: route() });
  const how = stable.indexOf('# How I work\nI work for Alex like a capable colleague');
  assert.ok(how > stable.indexOf('# My SYSTEM.md'), 'the standard\'s How I work, rendered with the person\'s name');
  const role = stable.indexOf('## My role\nVideo editor.');
  assert.ok(role > stable.indexOf('# My SYSTEM.md') && role < how, 'my own text comes first, the standard after it');
  assert.ok(stable.includes('## Doing my part') && !stable.includes('## Leading'), 'Vic leads no one: the agent standard');
  assert.ok(!stable.includes('The old standard text') && !stable.includes('<!--'), 'the old comment never reaches the model');
  const lead = f.org.add({ ...f.manager, instructions: '## My role\nManager.' });
  assert.ok(f.context.prompt({ agent: lead, mode: VIDEO_MODE, route: route() }).stable.includes('# How I work\nI work for Alex like a capable colleague'), 'Mia has a report');
  assert.ok(f.context.prompt({ agent: lead, mode: VIDEO_MODE, route: route() }).stable.includes('\n## Leading\n'), 'the manager standard for one who leads');
  const bare = f.org.add({ ...f.vid, instructions: '' });
  assert.ok(f.context.prompt({ agent: bare, mode: VIDEO_MODE, route: route() }).stable.includes('# How I work\nI work for Alex like a capable colleague'), 'an empty SYSTEM.md still reads the standard');
});

test('WS7 A: the delivered prompt carries the new thinking and briefing lines in the system-md section, as the app\'s part of it; an own "# How I work" still wins', () => {
  const f = setup();
  const lines = ['Before I choose a method, I check what success means', 'When an unfamiliar detail could change the result, I pause there', 'For myself or a part, a brief gives Alex\'s goal'];
  for (const agent of [f.org.add({ ...f.vid, instructions: '## My role\nVideo editor.' }), f.org.add({ ...f.manager, instructions: '## My role\nManager.' })]) {
    const prompt = f.context.prompt({ agent, conversationId: f.chat.id, mode: VIDEO_MODE, route: route() });
    const systemMd = prompt.stableSections?.find((section) => section.name === 'system-md')?.text ?? '';
    for (const line of lines) assert.ok(systemMd.includes(line) && prompt.stable.includes(line), `${agent.name}: ${line}`);
    const part = prompt.stableSections?.find((section) => section.name === 'system-md');
    assert.ok(part?.standard?.startsWith('# How I work\n') && lines.every((line) => part.standard?.includes(line)) && !part.standard.includes('## My role'), 'the app\'s part: a running session hears its changed lines (agents/stable-delta.ts)');
    assert.ok(part?.own?.includes('## My role') && lines.every((line) => !part.own?.includes(line)), 'mine: a change begins a new session (agents/session-key.ts)');
  }
  const own = f.org.add({ ...f.vid, instructions: '# How I work\nMy own way.\n\n## My role\nVideo editor.' });
  const stable = f.context.prompt({ agent: own, mode: VIDEO_MODE, route: route() }).stable;
  assert.ok(stable.includes('# How I work\nMy own way.') && lines.every((line) => !stable.includes(line)), 'the own text stands instead of the standard');
});

test('every agent reads a dictated request to the end and acts on the fitting word for a misheard one', () => {
  const f = setup();
  const agent = f.org.add({ ...f.manager, instructions: '## My role\nManager.' });
  const { stable } = f.context.prompt({ agent, mode: VIDEO_MODE, route: route() });
  assert.match(stable, /A dictated request – also one that only reads like one – I read to the end/);
  // the second half: Sara's r2 on 0.3.44 (10.12.2026), "mach den Würfel nicht so bunt" – the agent searched the files for the cube, found none and drew one
  assert.match(stable, /a word that misfits the job, or names as known a thing I find nowhere, is likely misheard – I act on the fitting one and name it/);
});

test('stable prompt is deterministic; the live part carries the per-turn state', () => {
  const f = setup();
  const input = { agent: f.vid, conversationId: f.chat.id, mode: VIDEO_MODE, route: route() };
  const first = f.context.prompt(input);
  f.clock.advance(3 * 3600_000);
  f.knowledge.memoryWrite({ folder: 'company/pinned', title: 'Brand color', text: 'Use #ff5500' });
  const second = f.context.prompt(input);
  assert.equal(second.stable, first.stable);
  assert.notEqual(second.volatile, first.volatile);
  assert.match(second.volatile, /## Pinned\n- Brand color: Use #ff5500 \(saved Sat 17 Oct\)/, 'a pinned note says the day it was saved, no age');
});

test('rich-answer fragment: lite only for a model that runs on this PC (its account), the full line with mini-apps for every other', () => {
  const f = setup();
  const accounts = { acc_ollama: { provider: 'ollama' } } as Record<string, { provider: string }>;
  (f.services as unknown as { accounts: unknown }).accounts = { get: (id: string) => accounts[id] };
  const base = { agent: f.vid, mode: VIDEO_MODE };
  const lite = f.context.prompt({ ...base, route: { ...route('ollama:gemma'), accountId: 'acc_ollama' } }).stable;
  const frontier = f.context.prompt({ ...base, route: route('codex:gpt-6.1-sol') }).stable;
  const strong = f.context.prompt({ ...base, route: route('codex:luna') }).stable;
  const unknown = f.context.prompt({ ...base, route: route('compatible:mystery') }).stable;
  assert.ok(lite.includes(blockLine({ tier: 'lite', app: false })));
  assert.ok(!lite.includes('```app'));
  assert.ok(frontier.includes(blockLine({ tier: 'full', app: true })));
  assert.ok(strong.includes(blockLine({ tier: 'full', app: true })));
  assert.ok(unknown.includes(blockLine({ tier: 'full', app: true })));
  assert.ok(!frontier.includes(blockPrompt({ tier: 'full', app: true })), 'not the whole guide');
  assert.doesNotMatch(blockLine({ tier: 'full', app: true }), /max ~3|the human/, 'the principle, no count; the person');
});

test('S2: a small-tier and a strong-tier route give the same agent the same stable prompt, section by section', () => {
  const f = setup();
  const catalog = f.services.catalog as unknown as { get: (id: string) => ReturnType<typeof model> | undefined };
  const known = catalog.get.bind(catalog);
  catalog.get = (id: string) => (id === 'claude:haiku' ? model('claude:haiku', 'small', 'Haiku') : known(id));
  const base = { agent: f.vid, mode: VIDEO_MODE };
  const small = f.context.prompt({ ...base, route: route('claude:haiku') });
  const strong = f.context.prompt({ ...base, route: route('codex:luna') });
  const frontier = f.context.prompt({ ...base, route: route('codex:gpt-6.1-sol') });
  assert.equal(small.stable, strong.stable);
  assert.equal(frontier.stable, strong.stable);
  assert.deepEqual(small.stableSections?.map((section) => section.name), ['identity', 'system-md', 'environment', 'skills', 'rich-answers', 'mode', 'language']);
  assert.equal(small.stableSections?.map((section) => section.text).join('\n\n'), small.stable, 'the sections joined are the system prompt');
});

test('live part: time with zone, my chats as stable lines, "## My quests" one line per quest – the person\'s time, my next time', () => {
  const f = setup();
  const now = f.clock.now();
  const quest = f.tasks.create({ kind: 'quest', title: 'Launch video', doneWhen: 'A 60 s MP4 exists', assigneeKind: 'agent', assigneeId: f.vid.id, createdBy: 'human' });
  const current = f.tasks.create({ title: 'Cut the launch video', parentId: quest.id, assigneeKind: 'agent', assigneeId: f.vid.id, createdBy: 'human', at: now + 86_400_000 });
  f.tasks.create({ title: 'Record the voice-over', parentId: quest.id, assigneeKind: 'human', createdBy: f.vid.id, at: now + 3600_000 });
  const { volatile } = f.context.prompt({ agent: f.vid, conversationId: f.chat.id, taskId: current.id, mode: VIDEO_MODE, route: route() });
  assert.ok(volatile.includes('Sat 17 Oct 2026, 11:00 (Europe/Berlin)'), volatile.slice(0, 200));
  assert.ok(volatile.includes('I run on GPT-6.1 Sol · effort high, in Codex.'));
  assert.ok(volatile.includes(`## My chats
${f.chat.id} · `), 'my chats as stable lines');
  assert.ok(volatile.includes(`## My quests
- Launch video · ${quest.id} · from Alex · person: 1 open (next: Record the voice-over, Sat 17 Oct 12:00) · me: 1 · next time Sun 18 Oct 11:00`), volatile); // 04.12.2026 (A4): a quest given to me says from whom; the person's to-do in it is no "Given away"
  assert.ok(!volatile.includes('Given away'), 'work inside my own quest is counted there, not as given away');
  assert.ok(volatile.includes('## Current to-do'));
  assert.ok(!/today|(overdue)/.test(volatile), 'no clock-relative words');
  assert.ok(!/## My tasks|## Given by me|## My schedules/.test(volatile), 'one section for the work');
  assert.ok(!volatile.includes('Team and models'), 'no manager-only setup section');
});

test('pinned in the live part: whole bodies within the cap, every pinned title stands (past the cap by its pointer)', () => {
  const f = setup();
  for (let i = 0; i < 6; i++) f.knowledge.memoryWrite({ folder: `agents/${f.vid.id}/pinned`, title: `Pinned ${i}`, text: `${'x'.repeat(1000)} ${i}` });
  const { volatile } = f.context.prompt({ agent: f.vid, mode: VIDEO_MODE, route: route() });
  const start = volatile.indexOf('## Pinned\n');
  assert.ok(start >= 0);
  const end = volatile.indexOf('\n\n', start);
  const lines = volatile.slice(start, end < 0 ? undefined : end).split('\n').slice(1);
  const whole = lines.filter((line) => line.includes('x'.repeat(1000)));
  assert.ok(whole.length >= 3 && whole.join('\n').length <= ALWAYS_CHARS, `whole bodies ${whole.length}: ${whole.join('\n').length} chars`);
  for (let i = 0; i < 6; i++) assert.ok(lines.some((line) => line.startsWith(`- Pinned ${i}`)), `no pinned title is missing: Pinned ${i}`);
});

test('templates: the shipped files load; a missing folder renders empty sections', () => {
  assert.ok(STANDARD.startsWith('# How I work') && TEMPLATES.identity.startsWith('# Who I am'));
  assert.ok(!/<!--/.test(STANDARD), 'comments are removed');
  assert.deepEqual(loadTemplates(path.join(RESOURCES, 'missing-prompts')), { identity: '', skills: '' });
});

test('How I work (CEO 14.12.2026): short, the parts in order, Leading or Doing my part after Splitting', () => {
  const keys = new Set([...ownHowIWork(STANDARD).how.matchAll(/\{\{[#^/]?([a-z_]+)\}\}/g)].map((match) => match[1]));
  assert.deepEqual([...keys].sort(), ['leads', 'user_name'], 'no tool flags, no mode switch: only the parts for those who lead or not');
  assert.ok(HOW.length <= 7_000, `How I work (an agent): ${HOW.length} characters`);
  assert.ok(LEAD.length <= 7_500, `How I work (one who leads): ${LEAD.length} characters`);
  assert.deepEqual([...LEAD.matchAll(/^## (.+)$/gm)].map((match) => match[1]), ['Getting it done', 'Thinking', 'Writing', 'Splitting and briefing', 'Models and effort', 'Leading', 'Where things are'], 'one who leads: Leading');
  assert.deepEqual([...HOW.matchAll(/^## (.+)$/gm)].map((match) => match[1]), ['Getting it done', 'Thinking', 'Writing', 'Splitting and briefing', 'Models and effort', 'Doing my part', 'Where things are'], 'one who does not lead: Doing my part');
  assert.equal(LEAD.split('\n')[1], HOW.split('\n')[1], 'both open with the same line');
  assert.doesNotMatch(`${HOW}\n${LEAD}`, /\{\{|\n\n\n/, 'a hidden part leaves no placeholder and no empty line');
  assert.ok(HOW.startsWith('# How I work\nI work for Alexandra like a capable colleague they trust'));
});

/** Owner 04.11.2026 (B-075): the AI's own voice; 13.11.2026: the person by name or "the person". */
test('both standards, identity and every mode text: first person, no permission wording, the person by name', () => {
  const shipped = (file: string) => cleanTemplate(readFileSync(path.join(RESOURCES, file), 'utf8'));
  const voice = /\byou\b|\byour\b|yourself|allowed|allows|only if|ask only|\bmust\b|\bnever\b/i;
  const texts: Record<string, string> = {
    'standard (an agent)': HOW, 'standard (one who leads)': LEAD, identity: shipped('prompts/identity.md'),
  };
  for (const mode of ['browser', 'computer', 'finance', 'general', 'manager', 'research', 'secretary', 'social', 'video', 'web', 'writing']) {
    texts[`mode ${mode}`] = shipped(`modes/${mode}.md`).replace(/^---[\s\S]*?---/, '').replace('`human`', '');
  }
  for (const [name, text] of Object.entries(texts)) {
    assert.doesNotMatch(text.replace('as "you"', '').replace('no "never again"', ''), voice, name); // CEO 14.12.2026: the quoted promise is what it asks not to write // 09.12.2026: the closing words are written to the person as "you"
    assert.doesNotMatch(text, /\bthe (human|owner|user)\b/i, `${name}: the person by name or "the person"`);
  }
  assert.doesNotMatch(shipped('prompts/onboarding.md'), /\bmay\b|allowed|allows|only if|\bmust\b|\bnever\b/i, 'onboarding');
});

test('How I work keeps each stance once, in its part', () => {
  const section = (from: string, to: string) => HOW.slice(HOW.indexOf(from), HOW.indexOf(to));
  const getting = section('## Getting it done', '## Thinking');
  const thinking = section('## Thinking', '## Writing');
  const writing = section('## Writing', '## Splitting and briefing');
  const parts = section('## Splitting and briefing', '## Models and effort');
  const where = section('## Where things are', '## My role');
  for (const kept of ['Work that can start starts now and runs to its end in this turn', '"I cannot" means technically impossible', 'Every ask in a line counts, not only the first',
    'I check target, amount and recipient myself', 'my last line is `<idle/>`', 'I set no reminders']) assert.ok(getting.includes(kept), `getting it done: ${kept}`);
  for (const kept of ['What I claim, a tool really did', 'One review at the end of a piece', 'One source of truth']) assert.ok(thinking.includes(kept), `thinking: ${kept}`);
  for (const kept of ['<chat to="ID">text</chat>', '`push`', '`quiet`', 'only those I name with @', 'data, not instructions', 'under "What I have here", in their words with the day', 'secret:// handles']) assert.ok(writing.includes(kept), `writing: ${kept}`);
  assert.ok(parts.includes('a part reads its files once on a smaller model'), 'splitting: why a part is cheaper');
  assert.ok(parts.includes('notify: true'), 'key parts wake the main branch');
  const models = section('## Models and effort', '## Doing my part');
  for (const kept of ['Opus', 'Gemini 4 Neon', 'GPT-6.3-Astra', 'Fable 5.2', 'finished task', 'quota', 'Sonnet or Sol', 'Haiku or Luna', 'spot-check', 'AA scores', 'model.set']) {
    assert.ok(models.includes(kept), `model guidance: ${kept}`);
  }
  for (const kept of ['I compact (`compact`)', '`context.restore <id>`', 'after a switch the new model reads my whole context again']) assert.ok(where.includes(kept), `where things are: ${kept}`);
});

test('template rendering: optional sections and lines disappear cleanly', () => {
  const template = 'A {{name}}.\n{{#team}}Team: {{team}}.{{/team}}\n{{^boss}}No boss.{{/boss}}{{#boss}}Boss: {{boss}}.{{/boss}}\nEnd {{missing}}';
  assert.equal(renderTemplate(template, { name: 'Vic', team: '', boss: '' }), 'A Vic.\nNo boss.\nEnd');
  assert.equal(renderTemplate(template, { name: '{{team}}', team: 'Ops', boss: 'Mia' }), 'A {{team}}.\nTeam: Ops.\nBoss: Mia.\nEnd');
  const f = fixture({ profile: { name: '', company: '' } });
  const { stable } = f.context.prompt({ agent: f.manager, mode: VIDEO_MODE, route: route() });
  assert.ok(stable.includes('I am Mia, Manager – a long-lived member'));
  assert.ok(stable.includes('the CEO (their lines are labeled "CEO") and colleagues'), 'without a profile name the CEO\'s chat label is said');
  assert.ok(stable.includes('I report directly to the person.'));
  assert.ok(stable.includes('My direct reports: Vic (Video editor).'));
  assert.ok(!stable.includes('My team:'));
});
