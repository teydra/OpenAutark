// Owner 07.12.2026 ("ein Feld im AI-Teil … es sollte praktisch im Prompt stehen"): the company's own lines on how agents
// work – the company's copy of the text company-how (<data>/prompts/company-how.md, Settings › AI) – stand under
// "# What we settled here", after "# How I work", in every agent's prompt and add to the standard; its standard is empty, so
// without a copy agents read the standard alone. Written through the one store for company texts (texts/blocks.ts).
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fixture, route, VIDEO_MODE } from './fixture.ts';
import { Context } from '../../../src/runtime/context/service.ts';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { agentPrompt, companyBlocks, setAgentText, setCompanyText } from '../../../src/runtime/texts/blocks.ts';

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

test('the company\'s own lines stand on their own page after How I work, placeholders filled', () => {
  const t = setup();
  try {
    const block = setCompanyText(t.f.services, 'company-how', `  ${LINES}  `);
    assert.equal(block.level, 'company');
    assert.equal(readFileSync(path.join(t.data, 'prompts', 'company-how.md'), 'utf8'), `${LINES}\n`, 'one file, the store for every company text');
    const stable = t.stable();
    const at = stable.indexOf(`# What we settled here\n${SHOWN}`);
    const last = stable.indexOf('## What cannot be undone');
    assert.ok(last > 0 && at > last, 'after the last area of How I work');
    assert.equal(stable.split(SHOWN).length, 2, 'once');
  } finally { t.done(); }
});

test('no own lines: no section, the standard alone; removing them brings that back', () => {
  const t = setup();
  try {
    const empty = companyBlocks(t.f.services).find((block) => block.id === 'company-how');
    assert.deepEqual([empty?.level, empty?.text, empty?.standard], ['standard', '', ''], 'the shipped standard is empty');
    assert.ok(!t.stable().includes('# What we settled here'));
    setCompanyText(t.f.services, 'company-how', LINES);
    assert.ok(t.stable().includes('# What we settled here'));
    setCompanyText(t.f.services, 'company-how', null);
    assert.ok(!existsSync(path.join(t.data, 'prompts', 'company-how.md')), 'removed');
    assert.ok(!t.stable().includes('# What we settled here'));
    setCompanyText(t.f.services, 'company-how', '   ');
    assert.ok(!existsSync(path.join(t.data, 'prompts', 'company-how.md')), 'blank is none');
  } finally { t.done(); }
});

test('Settings › AI lists the company texts in one order: the company\'s own lines, then the standard they add to', () => {
  const t = setup();
  try {
    assert.deepEqual(companyBlocks(t.f.services).map((block) => block.id), ['company-how', 'how']);
    assert.throws(() => setCompanyText(t.f.services, 'identity', 'x'), /company-how/);
  } finally { t.done(); }
});

test('an agent gets no new copy of language or a Trust AI text; one from before stays in force and editable, and removable', () => {
  const t = setup();
  try {
    Object.assign(t.f.services.paths, { data: t.data });
    t.f.services.settings = { get: () => ({ profile: t.f.profile, security: { mode: 'trust' } }) } as never;
    const id = t.f.vid.id;
    assert.throws(() => setAgentText(t.f.services, id, 'language', 'We write Danish.'), /no new copy/);
    assert.throws(() => setAgentText(t.f.services, id, 'security/trust/money', 'I pay up to 20 euros.'), /no new copy/);
    const language = path.join(t.data, 'agents', id, 'prompts', 'language.md');
    const money = path.join(t.data, 'agents', id, 'security', 'trust', 'money.md');
    assert.ok(!existsSync(language) && !existsSync(money), 'nothing written');
    for (const file of [language, money]) { mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, 'From before.\n'); }
    assert.equal(setAgentText(t.f.services, id, 'language', 'We write Danish.').level, 'agent');
    assert.equal(readFileSync(language, 'utf8'), 'We write Danish.\n');
    assert.equal(setAgentText(t.f.services, id, 'security/trust/money', 'I pay up to 20 euros.').text, 'I pay up to 20 euros.');
    setAgentText(t.f.services, id, 'language', null); setAgentText(t.f.services, id, 'security/trust/money', null);
    assert.ok(!existsSync(language) && !existsSync(money), 'removed');
  } finally { t.done(); }
});

test('an agent\'s profile lists its own text, the standard, then the company\'s lines as a company-wide text', () => {
  const t = setup();
  try {
    setCompanyText(t.f.services, 'company-how', LINES);
    Object.assign(t.f.services.paths, { data: t.data });
    const blocks = agentPrompt(t.f.services, t.f.vid.id).blocks;
    assert.deepEqual(blocks.slice(0, 3).map((block) => block.id), ['system', 'how', 'company-how']);
    const own = blocks[2];
    assert.deepEqual([own.level, own.levels, own.text], ['company', ['company'], LINES]);
  } finally { t.done(); }
});
