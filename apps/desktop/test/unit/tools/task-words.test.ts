// One word for one thing (Felix 02.12.2026, #275): an agent reads "task" for a single piece of work and "topic" for the
// goal that holds tasks – in the standard texts, the skills and the words of the task tools – never "quest" or "to-do",
// which the interface leaves behind. The parameter `quest` stays the tools' API name until the interface drops it.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';

const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
const OLD_WORDS = /(?<![`\w.])(quests?|to-dos?)(?![\w:`])/gi;
const HAS_OLD_WORD = new RegExp(OLD_WORDS.source, 'i'); // without the g flag: no lastIndex between lines

/** Standard prompts, skills, modes and agent templates – not updates.md, which tells the story of released builds. */
function textFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name);
    return statSync(file).isDirectory() ? textFiles(file) : file.endsWith('.md') && !file.endsWith('updates.md') ? [file] : [];
  });
}

test('the standard texts, skills, modes and agent templates say task and topic, not quest or to-do', () => {
  const files = ['prompts', 'skills', 'modes', 'agents'].flatMap((dir) => textFiles(path.join(RESOURCES, dir)));
  assert.ok(files.length > 20, 'the folders are found');
  const found: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
    for (const line of text.split(/\r?\n/)) if (HAS_OLD_WORD.test(line)) found.push(`${path.relative(RESOURCES, file)}: ${line.trim().slice(0, 100)}`);
  }
  assert.deepEqual(found, []);
});

const RUNTIME = path.resolve(import.meta.dirname, '../../../src/runtime');
/** Runtime texts a person or an agent reads: the context sections, the task errors and notes, the wake and fold notes. */
const RUNTIME_TEXTS = [
  'context/quest-text.ts', 'context/task-text.ts', 'context/ledger/fold.ts', 'agents/restart-note.ts', 'day/assistant.ts',
  'tools/builtin/tasks-list.ts', 'tools/builtin/tasks-remind.ts', 'tools/core-sets.ts', 'rpc/handlers/calendar.ts', 'tools/builtin/calendar.ts',
  'rpc/handlers/blocks.ts', 'rpc/handlers/providers.ts', '../shared/blocks/prompt.ts', '../shared/blocks/catalog.ts',
  'tasks/human.ts', 'tasks/decline.ts', 'tasks/quests.ts', 'tasks/create.ts', 'tasks/lifecycle.ts', 'tasks/morning.ts', 'tasks/cards.ts',
  'tasks/changes.ts', 'tasks/service.ts', 'tasks/timers.ts', 'tasks/transitions.ts', 'tasks/verification.ts', 'tasks/quick.ts',
  'tasks/app-files.ts', 'tasks/answer-receipt.ts', 'tasks/stuck-escalation.ts', 'people/rpc-tasks.ts', 'rpc/handlers/tasks.ts',
  'rpc/handlers/task-center.ts', 'accounts/relogin.ts', 'accounts/credits-setup.ts', 'calendar/add.ts', 'security/rpc-guard.ts',
  'security/service.ts', 'settings/schema.ts', 'schedules/scheduler.ts', 'wf-cli/commands.ts', 'wf-cli/format.ts',
];
/** Developer log tags and the names of released tools keep the old words; nothing reads them as instructions. */
const LOG_TAG = /\b(failed|listener|rings|bridge:)|\bnot (made|closed|dropped|restored|repaired|set|written|read|woken|converted)\b|\bstayed (open|closed)\b|\bQuests round\b|hand-over got no/;

/** The text inside the string and template literals of a source file: no comments, no code. */
function literalTexts(src: string): string[] {
  const out: string[] = []; let i = 0; let last = ''; const braces: number[] = [];
  const template = (): void => { const from = i; while (i < src.length && src[i] !== '`' && !(src[i] === '$' && src[i + 1] === '{')) i += src[i] === '\\' ? 2 : 1; out.push(src.slice(from, i)); if (src[i] === '`') i++; else { i += 2; braces.push(1); } };
  while (i < src.length) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { i = src.indexOf('*/', i + 2) + 2; continue; }
    if (c === '\'' || c === '"') { const from = ++i; while (i < src.length && src[i] !== c && src[i] !== '\n') i += src[i] === '\\' ? 2 : 1; out.push(src.slice(from, i)); i++; last = c; continue; }
    if (c === '`') { i++; template(); last = '`'; continue; }
    if (c === '{' && braces.length) braces[braces.length - 1]++;
    if (c === '}' && braces.length && --braces[braces.length - 1] === 0) { braces.pop(); i++; template(); continue; }
    if (c === '/' && /[(,=:[!&|?{};]/.test(last)) { i++; let cls = false; while (i < src.length && src[i] !== '\n' && (src[i] !== '/' || cls)) { if (src[i] === '\\') i++; else if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; i++; } i++; last = ')'; continue; }
    if (!/\s/.test(c)) last = c;
    i++;
  }
  return out;
}

test('the runtime texts an agent or a person reads say task and topic, not quest or to-do', () => {
  const found: string[] = [];
  for (const rel of RUNTIME_TEXTS) {
    for (const text of literalTexts(readFileSync(path.join(RUNTIME, rel), 'utf8'))) {
      if (!/\s/.test(text.trim()) || /\b(SELECT|UPDATE|INSERT|CREATE)\b|'todo'/.test(text) || LOG_TAG.test(text)) continue; // a name or a kind value, SQL, a log tag
      for (const hit of text.match(OLD_WORDS) ?? []) found.push(`${rel}: ${hit} in "${text.trim().slice(0, 80)}"`);
    }
  }
  assert.deepEqual(found, []);
});

test('the runtime text scan sees an old word in a literal and ignores comments and names', () => {
  assert.deepEqual(literalTexts("// a quest\nconst quest = 'A quest closed'; const x = `to-do ${quest} done`;"), ['A quest closed', 'to-do ', ' done']);
});

test('the task tools describe their work with task and topic', () => {
  const words: string[] = [];
  const walk = (value: unknown): void => {
    if (typeof value === 'string') words.push(value);
    else if (value && typeof value === 'object') for (const entry of Object.values(value)) walk(entry);
  };
  for (const tool of taskTools) { words.push(tool.description); walk(tool.inputSchema); }
  const bad = words.flatMap((text) => text.match(OLD_WORDS) ?? []);
  assert.deepEqual(bad, []);
  assert.ok(taskTools.some((tool) => /\btopic\b/.test(tool.description)), 'tasks.* name the topic');
});