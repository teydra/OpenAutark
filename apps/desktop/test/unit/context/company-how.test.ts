// Owner 07.12.2026 ("ein Feld im AI-Teil … es sollte praktisch im Prompt stehen"): the company's own lines on how agents
// work – the company's copy of the text company-how (<data>/prompts/company-how.md, Settings › AI) – stand under
// "# How I work" in every agent's prompt and add to the standard; its standard is empty, so without a copy agents read the
// standard alone. Written through the one store for company texts (texts/blocks.ts), like "How I work" and the language.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixture, route, VIDEO_MODE } from './fixture.ts';
import { Context } from '../../../src/runtime/context/service.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { agentPrompt, companyBlocks, setCompanyText } from '../../../src/runtime/texts/blocks.ts';

const LINES = 'Opus leads; parts go to Codex while its week has quota.\nEvery invoice total is checked twice for {{user_name}}.';
const SHOWN = 'Opus leads; parts go to Codex while its week has quota.\nEvery invoice total is checked twice for Alex.';

function setup() {
  const f = fixture();
  const data = mkdtempSync(path.join(os.tmpdir(), 'company-how-'));
  const templates = new PromptTemplates(() => path.join(f.services.paths.resources, 'prompts'), undefined, { data: () => data });
  f.services.prompts = templates;
  const context = new Context({ services: () => f.services, templates });
  const chat = f.chats.create({ agentIds: [f.vid.id], createdBy: 'human' });
  const stable = () => context.prompt({ agent: f.vid, conversationId: chat.id, mode: VIDEO_MODE, route: route() }).stable;
  return { f, data, templates, stable, done: () => rmSync(data, { recursive: true, force: true }) };
}

test('the company\'s own lines stand under How I work in the SYSTEM.md section, before My environment, placeholders filled', () => {
  const t = setup();
  try {
    const block = setCompanyText(t.f.services, 'company-how', `  ${LINES}  `);
    assert.equal(block.level, 'company');
    assert.equal(readFileSync(path.join(t.data, 'prompts', 'company-how.md'), 'utf8'), `${LINES}\n`, 'one file, the store for every company text');
    const stable = t.stable();
    const at = stable.indexOf(`## How we work here (Alex)\n${SHOWN}`);
    assert.ok(at > stable.indexOf('# My SYSTEM.md'), 'inside my standing text');
    assert.ok(at > stable.indexOf('## Parts of me'), 'after the standard');
    assert.ok(at < stable.indexOf('## My environment'), 'before the environment');
  } finally { t.done(); }
});

test('no own lines: no section, the standard alone; removing them brings that back', () => {
  const t = setup();
  try {
    const empty = companyBlocks(t.f.services).find((block) => block.id === 'company-how');
    assert.deepEqual([empty?.level, empty?.text, empty?.standard], ['standard', '', ''], 'the shipped standard is empty');
    assert.ok(!t.stable().includes('## How we work here'));
    setCompanyText(t.f.services, 'company-how', LINES);
    assert.ok(t.stable().includes('## How we work here'));
    setCompanyText(t.f.services, 'company-how', null);
    assert.ok(!existsSync(path.join(t.data, 'prompts', 'company-how.md')), 'removed');
    assert.ok(!t.stable().includes('## How we work here'));
    setCompanyText(t.f.services, 'company-how', '   ');
    assert.ok(!existsSync(path.join(t.data, 'prompts', 'company-how.md')), 'blank is none');
  } finally { t.done(); }
});

test('Settings › AI lists the company texts in one order: How I work, the company\'s own lines, the language', () => {
  const t = setup();
  try {
    assert.deepEqual(companyBlocks(t.f.services).map((block) => block.id), ['how', 'company-how', 'language']);
    assert.throws(() => setCompanyText(t.f.services, 'identity', 'x'), /company-how/);
  } finally { t.done(); }
});

test('an agent\'s profile lists the company\'s own lines right after How I work, as a company-wide text', () => {
  const t = setup();
  try {
    setCompanyText(t.f.services, 'company-how', LINES);
    Object.assign(t.f.services.paths, { data: t.data });
    const blocks = agentPrompt(t.f.services, t.f.vid.id).blocks;
    assert.deepEqual(blocks.slice(0, 3).map((block) => block.id), ['how', 'company-how', 'system']);
    const own = blocks[1];
    assert.deepEqual([own.level, own.levels, own.text], ['company', ['company'], LINES]);
  } finally { t.done(); }
});
