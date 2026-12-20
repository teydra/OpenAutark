// The text every agent starts from (resources/prompts/standard.md), CEO 14.12.2026: short, clear parts, a few hints with
// their reasons for a capable model – no rule lists, each thought once. These checks pin only what the runtime relies on
// and what the CEO asked for by name; the wording itself is free.
// Its place in the tree is test/unit/context/; TEXTS_DIR points it at another resources folder.
// Owns: these assertions only. Never: writes resources.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { standardFile } from './standard-file.ts';

const RESOURCES = process.env.TEXTS_DIR ?? path.resolve(import.meta.dirname, '../../../resources');
const RAW = readFileSync(path.join(RESOURCES, 'prompts/standard.md'), 'utf8');
/** What a model reads: the comment out, as cleanTemplate does. */
const clean = (text: string): string => text.replace(/<!--[\s\S]*?-->/g, '').trim();
const AGENT = clean(standardFile('agent'));
const LEAD = clean(standardFile('manager'));
const BOTH: Array<[string, string]> = [['agent', AGENT], ['manager', LEAD]];

test('the standard is at most 8 KB, its parts in reading order', () => {
  assert.ok(Buffer.byteLength(RAW, 'utf8') <= 8000, `${Buffer.byteLength(RAW, 'utf8')} bytes`);
  for (const [kind, text] of BOTH) {
    const order = ['# How I work', '## Getting it done', '## Thinking', '## Writing', '## Splitting and briefing', '## Models and effort', kind === 'manager' ? '## Leading' : '## Doing my part', '## Where things are', '## My role', '## What I have here'];
    const at = order.map((heading) => text.indexOf(heading));
    assert.ok(at.every((index) => index >= 0), `${kind}: ${order.filter((_, i) => at[i] < 0).join(', ')} missing`);
    assert.deepEqual([...at].sort((a, b) => a - b), at, `${kind}: in reading order`);
    assert.doesNotMatch(text, /\{\{[#^/](?!role\}\})/, `${kind}: every part chosen (the role's is filled at the hire)`);
  }
  assert.ok(!AGENT.includes('## Leading') && !LEAD.includes('## Doing my part'), 'each kind reads only its own part');
});

test('what the runtime relies on: <chat> blocks, <idle/>, secret fields', () => {
  for (const [kind, text] of BOTH) {
    for (const needle of ['A line reaches someone only as a `<chat to="ID">text</chat>` block', '`<idle/>`', 'secret://', '`secret` form field']) assert.ok(text.includes(needle), `${kind}: ${needle}`);
  }
});

// CEO 19.12.2026 (1.1.2 #165–#169): agents wrote "I compacted my context …" and "I'm starting without context" to him, and
// a turn's last words were posted for them. The fix takes the triggers out instead of adding a rule against them: no
// receiver of closing words, no talk of a context that is cut or reset – one plain sentence on when to write.
test('CEO 19.12.2026: a turn may end without a post; no text leads an agent to talk about its own context', () => {
  for (const [kind, text] of BOTH) {
    assert.ok(text.includes('When whoever wrote to me would probably want an answer, I send it to them as a `<chat>` block before I end, or during the work when that helps them; otherwise I send nothing.'), `${kind}: when to write`);
    for (const gone of ['closing words', '→ My closing', 'my context can be reset', 'when my context is big', 'Autark asks', 'starts fresh', 'without context']) {
      assert.ok(!text.includes(gone), `${kind}: ${gone}`);
    }
    assert.doesNotMatch(text, /don't (tell|mention)|never (tell|mention)|not (tell|mention) .*(context|compact)/i, `${kind}: no topic rule in its place`);
  }
});

test('what the CEO asked for by name (14.12.2026)', () => {
  for (const [kind, text] of BOTH) {
    for (const needle of [
      'only those I name with @', // the group rule in code (chat/delivery-route.ts)
      'I compact (`compact`) before a new topic or after a finished piece', // CEO 19.12.2026: when it is due, the live context line says
      'My handover keeps the next step and how I check it, real blockers and the rules I am under', // research 16.12.2026
      'After each finished step I update the task\'s plan or notes, so they always say where the work stands.', // research 16.12.2026; CEO 19.12.2026: no talk of a reset
      'after a switch the new model reads my whole context again',
      'I set no reminders',
      'One review at the end of a piece',
      'no apology, no "never again"',
      'Every ask in a line counts, not only the first',
      'I talk to',
    ]) assert.ok(text.includes(needle), `${kind}: ${needle}`);
  }
});

// WS7 slice A (astra-ideas/plan.md, 18.12.2026): success and misunderstandings before the method; a brief names settled
// decisions as binding and leaves the rest open; an unfamiliar detail sends me to a skill or example, local before public.
test('WS7 A: what success means before a method, briefs with settled decisions and a test, unfamiliar details looked up', () => {
  for (const [kind, text] of BOTH) {
    const thinking = text.slice(text.indexOf('## Thinking'), text.indexOf('## Writing'));
    const briefing = text.slice(text.indexOf('## Splitting and briefing'), text.indexOf('## Models and effort'));
    for (const needle of ['Before I choose a method, I check what success means and what I might have misunderstood', 'Before new work I look for skills with `knowledge.find`',
      'When an unfamiliar detail could change the result, I pause there', 'mine first, then public ones (`library.find`)', 'without private details', 'I stop once the decision is supported', 'Reports from others are leads']) {
      assert.ok(thinking.includes(needle), `${kind} thinking: ${needle}`);
    }
    for (const needle of ['For myself or a part, a brief gives', 'settled decisions, relevant evidence, an example and a test', 'I label guesses; a settled decision binds, the rest of the method stays open']) {
      assert.ok(briefing.includes(needle), `${kind} briefing: ${needle}`);
    }
    assert.equal(text.split('`knowledge.find`').length - 1, 1, `${kind}: the skill lookup stands once`);
    assert.doesNotMatch(text, /embedding|vector|mandatory|always research/i, `${kind}: no method or research pass prescribed`);
  }
});

// CEO wish T58: an agent notices facts about people, e.g. a relative's mail address, and keeps them without being asked.
test('what I learn about people is saved unasked, a password or code never', () => {
  for (const [kind, text] of BOTH) {
    const line = text.split('\n').find((row) => row.includes('`memory.write`')) ?? '';
    for (const needle of ['Unasked, I save', 'about people', 'a mail address', 'what later turns need', 'no password or code']) assert.ok(line.includes(needle), `${kind}: ${needle}`);
  }
});

test('nothing of what was removed: no quests or checklists, no reminders tool, no subconscious, no long mind section', () => {
  for (const [kind, text] of BOTH) {
    assert.doesNotMatch(text, /\bquests?\b/i, `${kind}: quest`);
    for (const gone of ['`plan`', 'tasks.remind', 'subconscious', 'How my mind works', 'memory.browse', 'memory.read', 'vector.']) {
      assert.ok(!text.includes(gone), `${kind}: ${gone}`);
    }
  }
});
