// B-080 (owner 07.11.2026 22:17: "Ihr sollt jetzt autonom versenden"; live 07.11.: bot checks put on his day): no mode,
// agent template, standing text or skill holds a show-first send gate, and no passage about a captcha hands it
// to the person's day.
// Owns: these assertions only. Never: writes resources.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { RESOURCES } from '../store/helpers.ts';

const SKILLS = readdirSync(path.join(RESOURCES, 'skills'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

/** Every page of every shipped skill, as "<skill>/<page>". */
const PAGES = SKILLS.flatMap((name) => readdirSync(path.join(RESOURCES, 'skills', name)).filter((file) => file.endsWith('.md') && file !== 'SKILL.md').map((file) => `${name}/${file.replace(/\.md$/, '')}`));

test('B-080: no shipped text holds a send gate, and no passage about a captcha puts it on the person\'s day', () => {
  const md = (dir: string) => readdirSync(path.join(RESOURCES, dir)).filter((name) => name.endsWith('.md')).map((name) => path.join(RESOURCES, dir, name));
  const files = [...md('modes'), ...md('agents'), ...md('prompts'), ...SKILLS.map((name) => path.join(RESOURCES, 'skills', name, 'SKILL.md')), ...PAGES.map((id) => path.join(RESOURCES, 'skills', `${id}.md`))];
  assert.ok(files.length > 40, String(files.length));
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /send as a draft for review|human reviewed a draft|approved version|like to see before it goes out|stays a draft/i, file);
    // A passage: a paragraph or one list item with its wrapped lines.
    for (const passage of text.split(/\n\s*\n|\n(?=\s*(?:[-*]|\d+\.)\s)/)) {
      if (!/captcha|not a robot|human check|bot check/i.test(passage)) continue;
      assert.doesNotMatch(passage, /person's day|their day|My day|human\.ask/i, `${path.relative(RESOURCES, file)}: ${passage}`);
      // B-080 review: nothing tells the AI to solve or try a check itself, nor hands one over as a task (27.11.2026: the word is task)
      assert.doesNotMatch(passage, /\bI try (it|them)\b|\bsolv|to-do|task for (them|the person)|\bconfirm\b/i, `${path.relative(RESOURCES, file)}: ${passage}`);
    }
  }
});
