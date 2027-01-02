// Context.prompt(): the stable sections in reading order (Autark, Me, How I work, What we settled here) and
// their determinism, SYSTEM.md as the agent's own part (its "# How I work" in place of Autark's, no comment reaching the
// model), the live sections (time, chats, my notes within their cap, my quests – absolute times, no counters), the templates,
// and the shipped texts: the agent's own voice, each area once, their size.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fixture, model, route, RESOURCES, VIDEO_MODE } from './fixture.ts';
import { cleanTemplate, HOW_FILES, loadTemplates, renderTemplate } from '../../../src/runtime/context/templates.ts';
import { ALWAYS_CHARS } from '../../../src/runtime/knowledge/always.ts';
import { promptKey } from '../../../src/runtime/agents/session-key.ts';
import type { SkillInfo } from '../../../src/shared/model/knowledge.ts';

const SKILL: SkillInfo = { name: 'remotion-video', description: 'Animate videos with Remotion. Use for motion graphics.', source: 'builtin', path: '/skills/remotion-video', modes: ['video'], updatedAt: 0 };
const shipped = (name: string): string => cleanTemplate(readFileSync(path.join(RESOURCES, 'prompts', `${name}.md`), 'utf8'));
const HOW = '# How I work\nI am trusted here as a very capable colleague.';
const WORKER = 'I act on my own initiative within my role.';
const LEAD = 'I lead: I turn a goal into work that has an owner and an agreed end';

function setup() {
  const f = fixture({ skills: [SKILL] });
  const chat = f.chats.create({ agentIds: [f.vid.id], createdBy: 'human' });
  return { ...f, chat };
}

test('stable prompt: the sections in reading order, placeholders filled, secrets redacted, nothing of the moment in it', () => {
  const f = setup();
  const prompt = f.context.prompt({ agent: f.vid, conversationId: f.chat.id, mode: VIDEO_MODE, route: route() });
  const { stable } = prompt;
  let last = -1;
  for (const mark of ['# Autark\nI work in Autark.', '# Me\nI am Vic, Video editor.', WORKER, 'Prefer short cuts.', HOW, '## Getting it done', '## What cannot be undone']) {
    const index = stable.indexOf(mark);
    assert.ok(index > last, `missing or out of order: ${mark}`);
    last = index;
  }
  assert.deepEqual(prompt.stableSections?.map((section) => section.name), ['identity', 'me', 'how'], 'nobody settled anything and the fixture has no tools: those sections are left out');
  assert.equal(prompt.stableSections?.map((section) => section.text).join('\n\n'), stable, 'the sections joined are the system prompt');
  assert.ok(stable.includes('secret://') && !stable.includes('hunter2'), 'secret values are redacted');
  assert.ok(!/\{\{|\}\}|<!--/.test(stable), 'no placeholder and no comment');
  assert.ok(!/2026|11:00/.test(stable), 'no dates or times in the stable part');
  assert.equal(stable.match(/\bVic\b/g)?.length, 1, 'the name is said once');
  assert.doesNotMatch(stable, /German|English|GPT|Claude/, 'no language and no model is prescribed');
});

/** CEO 19./20.12.2026: "Die App soll keine Sprache vorgeben" – no language setting; agents follow the language the person writes in. */
test('the prompt prescribes no language and has no "first line" wording', () => {
  const f = setup();
  const { stable, volatile } = f.context.prompt({ agent: f.vid, conversationId: f.chat.id, mode: VIDEO_MODE, route: route() });
  assert.doesNotMatch(`${stable}\n${volatile}`, /\bEnglish\b|\bGerman\b|language is set/, 'no language named for anyone');
  assert.ok(stable.includes('A person hears from me in the language they write in; before they have written to me'));
  assert.doesNotMatch(stable, /first lines? (on|used)/i);
});

test('"# Me" says whether I lead; Autark\'s "# How I work" is the same text for everyone, with "## Leading" after it for one who leads', () => {
  const f = setup();
  const of = (agent: typeof f.vid) => f.context.prompt({ agent, mode: VIDEO_MODE, route: route() }).stableSections!;
  const [mia, vic] = [of(f.manager), of(f.vid)];
  const text = (sections: typeof mia, name: string) => sections.find((section) => section.name === name)!.text;
  assert.ok(text(mia, 'me').startsWith(`# Me\nI am Mia, Manager.\n${LEAD}`), text(mia, 'me'));
  assert.ok(!text(mia, 'me').includes(WORKER) && !text(vic, 'me').includes(LEAD));
  assert.equal(text(mia, 'how'), `${text(vic, 'how')}\n\n${shipped('work-leading').trim()}`, 'CEO 8-S5: one text for workers, one for managers');
  assert.ok(!text(vic, 'how').includes('## Leading'));
  assert.equal(text(mia, 'identity'), text(vic, 'identity'));
});

test('an own "# How I work" in SYSTEM.md stands in place of Autark\'s, after who I am; an old standard comment stays in the file', () => {
  const f = setup();
  const own = f.org.add({ ...f.vid, instructions: '# How I work\nMy own way of working.\n\n## My role\nVideo editor.\n\n<!-- Autark standard: agent · 0123abcd\nThe standard text.\n-->' });
  const { stable } = f.context.prompt({ agent: own, mode: VIDEO_MODE, route: route() });
  assert.ok(stable.indexOf('# How I work\nMy own way of working.') > stable.indexOf('Video editor.'), 'who I am first, then how I work');
  assert.ok(!stable.includes(HOW) && !stable.includes('## Getting it done'), 'not both');
  assert.ok(!stable.includes('The standard text') && !stable.includes('<!--'));
  const bare = f.org.add({ ...f.vid, instructions: '' });
  const empty = f.context.prompt({ agent: bare, mode: VIDEO_MODE, route: route() }).stable;
  assert.ok(empty.includes('# Me\nI am Vic, Video editor.') && empty.includes(HOW), 'an empty SYSTEM.md still says who I am and how I work');
});

test('Autark\'s "How I work" is the how section\'s standard, which a running session hears as changed lines; an own one is the agent\'s', () => {
  const f = setup();
  for (const agent of [f.org.add({ ...f.vid, instructions: '## My role\nVideo editor.' }), f.org.add({ ...f.manager, instructions: '## My role\nManager.' })]) {
    const part = f.context.prompt({ agent, conversationId: f.chat.id, mode: VIDEO_MODE, route: route() }).stableSections?.find((section) => section.name === 'how');
    assert.ok(part?.standard && part.standard === part.text && part.text.startsWith(HOW), `${agent.name}: the app's text (agents/stable-delta.ts)`);
    assert.ok(part.own && !part.own.includes(HOW), `${agent.name}: the session's key holds only the kind and the mode (agents/session-key.ts)`);
  }
  const own = f.org.add({ ...f.vid, instructions: '# How I work\nMy own way.\n\n## My role\nVideo editor.' });
  const mine = f.context.prompt({ agent: own, mode: VIDEO_MODE, route: route() }).stableSections?.find((section) => section.name === 'how');
  assert.equal(mine?.standard, '', 'my own How I work is no standard');
  assert.ok(mine?.own?.includes('My own way.') && mine.text.includes('My own way.'));
});

test('a resumed session starts fresh when who I am, an own "How I work" or the company page changed – not for Autark\'s texts', () => {
  const f = setup();
  const prompt = f.context.prompt({ agent: f.vid, conversationId: f.chat.id, mode: VIDEO_MODE, route: route() });
  const changed = (name: string, field: 'text' | 'own' = 'text') => ({ ...prompt, stableSections: prompt.stableSections!.map((section) => (section.name === name ? { ...section, [field]: `${section[field] ?? section.text} More.` } : section)) });
  assert.notEqual(promptKey(prompt), promptKey(changed('me')), 'me');
  assert.notEqual(promptKey(prompt), promptKey(changed('how', 'own')), 'an own How I work, my kind or the mode');
  assert.notEqual(promptKey(prompt), promptKey({ ...prompt, stableSections: [...prompt.stableSections!, { name: 'company-page', text: '# What we settled here\nWe invoice on Fridays.' }] }));
  assert.equal(promptKey(prompt), promptKey(changed('identity')));
  assert.equal(promptKey(prompt), promptKey(changed('how')), 'Autark\'s How I work changed: it comes as lines');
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
  assert.match(second.volatile, /# My notes\n[\s\S]*- Brand color: Use #ff5500 \(saved Sat 17 Oct\)/, 'a pinned note says the day it was saved, no age');
});

test('S2: a small, a strong and a frontier route give the same agent the same stable prompt', () => {
  const f = setup();
  const catalog = f.services.catalog as unknown as { get: (id: string) => ReturnType<typeof model> | undefined };
  const known = catalog.get.bind(catalog);
  catalog.get = (id: string) => (id === 'claude:haiku' ? model('claude:haiku', 'small', 'Haiku') : known(id));
  const base = { agent: f.vid, mode: VIDEO_MODE };
  const [small, strong, frontier] = ['claude:haiku', 'codex:luna', 'codex:gpt-6.1-sol'].map((id) => f.context.prompt({ ...base, route: route(id) }).stable);
  assert.equal(small, strong);
  assert.equal(frontier, strong);
});

test('live part: time with zone, the model that runs, my chats as stable lines, "## My quests" one line per quest', () => {
  const f = setup();
  const now = f.clock.now();
  const quest = f.tasks.create({ kind: 'quest', title: 'Launch video', doneWhen: 'A 60 s MP4 exists', assigneeKind: 'agent', assigneeId: f.vid.id, createdBy: 'human' });
  const current = f.tasks.create({ title: 'Cut the launch video', parentId: quest.id, assigneeKind: 'agent', assigneeId: f.vid.id, createdBy: 'human', at: now + 86_400_000 });
  f.tasks.create({ title: 'Record the voice-over', parentId: quest.id, assigneeKind: 'human', createdBy: f.vid.id, at: now + 3600_000 });
  const { volatile } = f.context.prompt({ agent: f.vid, conversationId: f.chat.id, taskId: current.id, mode: VIDEO_MODE, route: route() });
  assert.ok(volatile.includes('Now: Sat 17 Oct 2026, 11:00 (Europe/Berlin). I run on GPT-6.1 Sol at effort high.'), volatile);
  assert.doesNotMatch(volatile, /start model|main PC/, 'the model that runs, and no PC above the others');
  assert.ok(volatile.includes(`## My chats
${f.chat.id} · `), 'my chats as stable lines');
  assert.ok(volatile.includes(`## My quests
- Launch video · ${quest.id} · from Alex · person: 1 open (next: Record the voice-over, Sat 17 Oct 12:00) · me: 1 · next time Sun 18 Oct 11:00`), volatile); // 04.12.2026 (A4): a quest given to me says from whom; the person's to-do in it is no "Given away"
  assert.ok(!volatile.includes('Given away'), 'work inside my own quest is counted there, not as given away');
  assert.ok(volatile.includes('## Current to-do'));
  assert.ok(!/today|(overdue)/.test(volatile), 'no clock-relative words');
  assert.ok(!/## My tasks|## Given by me|## My schedules/.test(volatile), 'one section for the work');
});

test('my notes in the live part: whole bodies within the cap, every pinned title stands (past the cap by its pointer)', () => {
  const f = setup();
  for (let i = 0; i < 6; i++) f.knowledge.memoryWrite({ folder: `agents/${f.vid.id}/pinned`, title: `Pinned ${i}`, text: `${'x'.repeat(1000)} ${i}` });
  const { volatile } = f.context.prompt({ agent: f.vid, mode: VIDEO_MODE, route: route() });
  const start = volatile.indexOf('# My notes\n');
  assert.equal(start, 0, 'they stand first');
  const lines = volatile.slice(start, volatile.indexOf('\n# Where I am')).split('\n').slice(1);
  const whole = lines.filter((line) => line.includes('x'.repeat(1000)));
  assert.ok(whole.length >= 3 && whole.join('\n').length <= ALWAYS_CHARS, `whole bodies ${whole.length}: ${whole.join('\n').length} chars`);
  for (let i = 0; i < 6; i++) assert.ok(lines.some((line) => line.startsWith(`- Pinned ${i}`)), `no pinned title is missing: Pinned ${i}`);
});

test('templates: the shipped files load; a missing folder renders an empty opening', () => {
  assert.ok(loadTemplates(path.join(RESOURCES, 'prompts')).identity.startsWith('# Autark\n'));
  assert.deepEqual(loadTemplates(path.join(RESOURCES, 'missing-prompts')), { identity: '' });
});

test('the shipped texts: one area per file, no placeholder in the opening or the areas, and small', () => {
  const areas = HOW_FILES.map(shipped);
  assert.deepEqual(areas.flatMap((text) => [...text.matchAll(/^##? (.+)$/gm)].map((match) => match[1])),
    ['How I work', 'Getting it done', 'Thinking', 'Handing work over', 'Talking to people and agents', 'What I keep', 'What cannot be undone']);
  for (const name of ['identity', ...HOW_FILES]) assert.doesNotMatch(shipped(name), /\{\{|<!--/, name);
  const how = areas.join('\n\n');
  // CEO 20.12.2026 (build list, package P): ten of his asks joined the areas (trust, small costs, jargon, unknowns, one voice …).
  // CEO 26.12.2026: clarified context, a neutral why-question and the deciding fact of a refusal joined Thinking (+ about 800);
  // the same evening his text on trusting the person's judgment and making no prohibitions of one's own (+ about 800).
  // CEO 27.12.2026: the text shows its own style with a weak and a strong example, and says when a lesson or a wise passage is written down (+ about 1,000).
  // CEO 30.12.2026: from published thinking of open models, solved against failed runs: a guess is said, a warning followed to its cause (+ about 600).
  // CEO 02.01.2027: waiting for X is set before the answer, and in Full Autark sleep is a decision (+ about 200).
  assert.ok(how.length <= 11_250, `How I work: ${how.length} characters`);
  assert.ok(shipped('work-leading').length <= 1_200, `Leading: ${shipped('work-leading').length} characters`);
  assert.doesNotMatch(shipped('work-leading'), /\{\{|<!--/);
  assert.ok(shipped('identity').length <= 900, `the opening: ${shipped('identity').length} characters`);
});

/** Owner 04.11.2026 (B-075): the AI's own voice; CEO 19.12.2026: thoughts with their reason, no commands, no name of ours. */
test('every shipped text speaks in the first person, gives no orders and names nobody', () => {
  for (const name of ['identity', ...HOW_FILES, 'work-leading', 'chat-tool', 'system', 'models']) {
    const text = shipped(name);
    assert.doesNotMatch(text.replace('"you"', ''), /\byou\b|\byour\b|yourself|\bmust\b|not allowed|\bNEVER\b/, name);
    assert.doesNotMatch(text, /\bthe (human|user)\b/i, `${name}: a person or the CEO`);
    assert.doesNotMatch(text, /Stanislaus|[Tt]eydra|Builder/, name);
  }
  assert.doesNotMatch(shipped('onboarding'), /\bmay\b|allowed|allows|only if|\bmust\b|\bnever\b/i, 'onboarding');
});

test('How I work keeps each thought once, in its area', () => {
  const kept: Record<string, string[]> = {
    'work-done': ['I own the result, not the attempt', 'A goal I take on whole, or I say plainly that I won\'t and why', 'Every ask counts', 'becomes a task in the asker\'s words', '`<idle/>`'],
    'work-thinking': ['What should exist at the end', 'what do I only assume', 'One real check; once it holds, it ships', 'I trust the judgment of the person I work for', 'My natural response is curiosity', 'weighs more than my unsupported assumptions', 'I create no prohibitions of my own', 'I express a concern as a possibility', 'within the constraints that actually apply', 'I hear a question, not a correction', 'the one deciding fact and where I have it from', 'or someone over them, lifts it'],
    'work-handing-over': ['an owner for the whole outcome', 'The result stays mine', 'so I split often', 'A brief passes on my understanding'],
    'work-talking': ['<chat to="ID">text</chat>', '`push`', '`quiet`', 'A person hears from me in the language they write in; before they have written to me'],
    'work-keeping': ['open work as tasks, knowledge as notes and skills, results as files', 'I learned something that really matters', 'It becomes a skill', 'word for word', 'may be stale'],
    'work-undo': ['I check target, amount (also what repeats), recipient', 'On a device a person also uses', 'I look for no way around it', 'Passwords and codes stay out of chats, files and logs; they travel as handles I need not see'],
  };
  const all = HOW_FILES.map(shipped).join('\n').toLowerCase();
  // Owner 22.12.2026 (1.1.2 #371): a bot check differs by mode, so only the security text of the mode says it (topic captcha).
  assert.doesNotMatch(all, /whether i am human|not a robot|captcha|bot check/, 'no human check in How I work');
  // Review of PR 920, finding 2: what every mode's security texts say stands there alone (security/full-autark.test.ts counts it);
  // passwords out of chats stays here as a floor too (review of PR 925, finding 2: an own accounts text may drop it).
  assert.doesNotMatch(all, /last click|one-off amount|i spend/, 'spending, a guess: the security texts');
  for (const [name, thoughts] of Object.entries(kept)) for (const thought of thoughts) {
    assert.ok(shipped(name).toLowerCase().includes(thought.toLowerCase()), `${name}: ${thought}`);
    assert.equal(all.split(thought.toLowerCase()).length - 1, 1, `once: ${thought}`);
  }
});

test('template rendering: optional sections and lines disappear cleanly', () => {
  const template = 'A {{name}}.\n{{#team}}Team: {{team}}.{{/team}}\n{{^boss}}No boss.{{/boss}}{{#boss}}Boss: {{boss}}.{{/boss}}\nEnd {{missing}}';
  assert.equal(renderTemplate(template, { name: 'Vic', team: '', boss: '' }), 'A Vic.\nNo boss.\nEnd');
  assert.equal(renderTemplate(template, { name: '{{team}}', team: 'Ops', boss: 'Mia' }), 'A {{team}}.\nTeam: Ops.\nBoss: Mia.\nEnd');
  const f = fixture({ profile: { name: '', company: '' } });
  const { stable, volatile } = f.context.prompt({ agent: f.manager, mode: VIDEO_MODE, route: route() });
  assert.ok(stable.includes('# Me\nI am Mia, Manager.'));
  assert.doesNotMatch(`${stable}\n${volatile}`, /undefined|null|\{\{/, 'a company without a name leaves no hole');
});
