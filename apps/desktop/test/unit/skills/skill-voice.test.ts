// B-075 (owner 04.11.2026, "the AI acts"): shipped skills
// speak in the reading AI's own voice. Each description says when I read it ("I read this …"), and no description
// addresses the reader as "you" or hands out a rule ("Use when", "must", "may"). Covers every shipped skill and each of its pages
// (a top-level .md beside its SKILL.md that knowledge.open <skill>/<page> loads; its description says when I open it).
// B-080 (owner 07.11.2026 22:17: "Ihr sollt jetzt autonom versenden"; live 07.11.: bot checks put on his day): no mode,
// agent template, standing text or skill holds a show-first send gate, and no passage about a captcha hands it
// to the person's day.
// Owns: these assertions only. Never: writes resources.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseFrontMatter } from '../../../src/runtime/skills/frontmatter.ts';
import { RESOURCES } from '../store/helpers.ts';

const SKILLS = readdirSync(path.join(RESOURCES, 'skills'), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name);

const read = (name: string) => parseFrontMatter(readFileSync(path.join(RESOURCES, 'skills', name, 'SKILL.md'), 'utf8'));
/** Every page of every shipped skill, as "<skill>/<page>". */
const PAGES = SKILLS.flatMap((name) => readdirSync(path.join(RESOURCES, 'skills', name)).filter((file) => file.endsWith('.md') && file !== 'SKILL.md').map((file) => `${name}/${file.replace(/\.md$/, '')}`));
const page = (id: string) => parseFrontMatter(readFileSync(path.join(RESOURCES, 'skills', `${id}.md`), 'utf8'));
/** A skill's SKILL.md and its pages, as one text. */
const whole = (name: string) => [read(name).body, ...PAGES.filter((id) => id.startsWith(`${name}/`)).map((id) => page(id).body)].join('\n');

test('each description says when I read the skill, in my own voice', () => {
  for (const name of SKILLS) {
    const { data } = read(name);
    assert.equal(data.name, name, `${name}: the name stays`);
    const description = String(data.description);
    assert.match(description, /^I read this /, `${name}: starts with "I read this"`);
    assert.doesNotMatch(description, /\b(you|your|yourself|Use when|Use it when|must|may|allowed|never|only if|ask only)\b/i, `${name}: ${description}`);
  }
  assert.ok(PAGES.length > 20, PAGES.join(', '));
  for (const id of PAGES) {
    const description = String(page(id).data.description);
    assert.match(description, /^I (open|read) this /, `${id}: starts with "I open this"`);
    assert.doesNotMatch(description, /\b(you|your|yourself|Use when|Use it when|must|may|allowed|never|only if|ask only)\b/i, `${id}: ${description}`);
  }
});

test('the bodies speak as I, not to a "you", outside quoted examples for the person', () => {
  for (const name of [...SKILLS, ...PAGES]) {
    const prose = (name.includes('/') ? page(name) : read(name)).body
      .replace(/```[\s\S]*?```/g, '') // ui blocks and code: texts for the person or the machine
      .replace(/`[^`]*`/g, '') // paths, placeholders and app strings stay exact
      .replace(/"[^"]*"/g, ''); // quoted lines the person or the app sees
    assert.doesNotMatch(prose, /\b(you|your|yours|yourself)\b/i, name);
    assert.doesNotMatch(prose, /\b(must|allowed|only if|ask only)\b/i, name);
  }
});

test('lines the app and other tests rely on stay in the skills', () => {
  const body = (name: string) => read(name).body;
  assert.match(page('autark/models-and-providers').body, /Every signed-in plan of a provider takes turns/);
  assert.match(body('browser-accounts'), /`•••• \(2FA setup key – save it with browser\.save_totp\)`/);
  assert.match(body('browser-accounts'), /"The person has taken over my browser"/);
  assert.match(body('computer-use-windows'), /"Stopped by the person"/);
  assert.match(page('team/import').body, /from "# Me" on \(older files: "## My role" or "## Your role"\) is its own/);
  assert.match(body('money'), /`spend\.note` books what was bought/);
  // identity-sync P5: every phone joins with a code (Company ID or My ID) and Accept; the browser way over a tailnet went
  // the button's name in each app: Android pair/PairScreens.java, iPhone App/Views.swift
  assert.match(page('devices/phone-app').body, /\*\*Enter\s+ID\*\*/);
  assert.match(page('devices/phone-app').body, /\*\*Enter\s+a\s+code\s+instead\*\*/);
  // where the two codes stand (ui/shell/my-id/menu.tsx, ui/team/TeamNav.tsx)
  assert.match(page('devices/phone-app').body, /the profile menu shows the person's \*\*My ID\*\*/);
  assert.match(page('devices/phone-app').body, /Team, \*\*\+\*\* the \*\*Company ID\*\*/);
  assert.doesNotMatch(whole('devices'), /Remote ID|roster|tailscale serve/);
  // Owner 04.11. (Nachricht 3): no "ask back only when two candidates remain" rule. Like rules.md, I list, then I do it,
  // and one line names what reaches further than the person likely sees.
  assert.doesNotMatch(page('autark/guide').body, /two real candidates|goes past the request/);
  assert.match(page('autark/guide').body, /by listing them, then I do it; when what I find reaches further than the person likely sees/);
});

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
