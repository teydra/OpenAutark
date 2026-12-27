// The editable AI texts as one list (KI-Texte 02.12.2026, owner: "pro Agent … die Vorschau vom Systemprompt … öffnen …
// da ist der volle Systemprompt … diese Zusatzfelder … pro Agent speziell einstellen"): for Settings › AI the company page
// and Autark's "How I work", for an agent's page its whole system prompt part by part, the company page and its SYSTEM.md.
// Since 19.12.2026 Autark's own texts are read here, not copied: what a company wants differently stands on its page. A
// copy written before – "How I work", the language agreement, a Trust AI agreement of one agent – still stands and shows
// here while it exists, to change it or take it back. Each with its level (standard, company, agent), the text as stored
// (placeholders unfilled) and the standard a "back to the standard" brings. Writes go to the same files
// the agents edit (context/templates.ts, security/topics.ts, SYSTEM.md); a changed Autark text reaches a running agent as
// changed lines (agents/stable-delta.ts), a changed text of the agent's own or the company's starts its sessions fresh
// (agents/session-key.ts).
// Owns: these lists and the writes behind them. Never: decides who may call (rpc/handlers/texts.ts) or renders the prompt.

import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { RouteDecision } from '../../shared/model/providers.ts';
import type { PromptView, TextBlock, TextLevel } from '../../shared/api/methods-texts.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { securityOf } from '../../shared/model/system.ts';
import { SECURITY_LABELS, TRUST_TOPICS, type SecurityTopic } from '../../shared/model/security-settings.ts';
import { kindOf } from '../../shared/model/agent-kind.ts';
import { writeAtomic } from '../root/text-doc.ts';
import { chooseParts, type PromptName } from '../context/templates.ts';
import { DEFAULT_INSTRUCTIONS, instructions, saveInstructions } from '../context/instructions.ts';
import { identityValues, stableSections } from '../context/prompt-stable.ts';
import { ownHowIWork, WORK_HEADING } from '../org/system-parts.ts';
import { STANDARD, standardValues } from '../org/standard.ts';
import { securityTopics } from '../security/topics.ts';
import { agentFolder } from '../agent-core/layout.ts';
import '../contracts/texts.ts';
import '../contracts/open-fs.ts';
import '../contracts/agent-core.ts';

/** A text is never longer than this when written here. */
export const MAX_BLOCK_TEXT = 64 * 1024;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;

function prompts(s: RuntimeServices) {
  if (!s.prompts) throw new WorkforceError('unavailable', 'The prompt texts are not available in this runtime.');
  return s.prompts;
}

function cleanText(text: string | null, label: string): string | null {
  if (text === null) return null;
  if (text.length > MAX_BLOCK_TEXT || CONTROL.test(text)) throw new WorkforceError('bad_request', `${label} is plain text of at most ${MAX_BLOCK_TEXT} characters.`);
  const clean = text.replace(/\r\n?/g, '\n').trim();
  return clean || null;
}

function standardInfo(s: RuntimeServices, rel: string): Pick<TextBlock, 'from' | 'v'> {
  const standard = s.texts?.standard(rel);
  return standard ? { from: standard.from, v: standard.v } : {};
}

function writeOrRemove(file: string, text: string | null): void {
  if (text === null) { rmSync(file, { force: true }); return; }
  mkdirSync(path.dirname(file), { recursive: true });
  writeAtomic(file, `${text}\n`);
}

// ── the company's texts ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The company's texts by id, in the order Settings › AI shows them – one table, so a new one is one line here. */
const COMPANY_TEXTS = {
  'company-how': { name: 'company-how', title: 'What we settled here' },
  how: { name: STANDARD, title: 'How I work – Autark\'s text' },
  language: { name: 'language', title: 'Language' },
} as const satisfies Record<string, { name: PromptName; title: string }>;
/** Said when someone writes a copy of one of Autark's texts where none stands. */
const SHIPPED = 'This text is Autark\'s own and comes with its updates. What your company wants differently goes into "What we settled here".';
/** 19.12.2026: language and the Trust AI texts stand in Autark's own prompt; an agent's copy from before stays and can be edited. */
const NO_NEW_COPY = 'Autark says this in every agent\'s prompt now, so an agent gets no new copy of it; one from before stays editable. What your company wants differently goes into "What we settled here".';
type CompanyTextId = keyof typeof COMPANY_TEXTS;
const isCompanyText = (id: string): id is CompanyTextId => Object.hasOwn(COMPANY_TEXTS, id);

function companyBlock(s: RuntimeServices, id: CompanyTextId): TextBlock {
  const set = prompts(s);
  const { name, title } = COMPANY_TEXTS[id];
  const standard = set.standardText(name);
  const own = set.resolve(name);
  const file = set.companyFile(name);
  return {
    id, title,
    level: own.level, text: own.text, standard, ...(own.level === 'company' && file ? { file } : {}),
    levels: id === 'company-how' || own.level === 'company' ? ['company'] : [], ...standardInfo(s, id === 'how' ? 'prompts/work.md' : `prompts/${name}.md`),
  };
}

/** Settings › AI: the company page (company-how, empty until someone settles something), "How I work" and an own language text from before. */
export function companyBlocks(s: RuntimeServices): TextBlock[] {
  return (Object.keys(COMPANY_TEXTS) as CompanyTextId[]).map((id) => companyBlock(s, id)).filter((block) => block.id !== 'language' || block.text);
}

/** Keep the company field independent for old editors. Only seed an agent editor with a valid inherited layout. */
function masterBlock(s: RuntimeServices, read = instructions(prompts(s)), parent?: ReturnType<typeof instructions>): NonNullable<PromptView['instructions']> {
  const scope = parent ? 'agent' : 'company';
  const source = read.draft ?? read.layout?.source ?? parent?.layout?.source ?? DEFAULT_INSTRUCTIONS;
  const text = s.secrets.redact(source);
  const problem = text === source ? read.problem ?? (parent && !read.layout ? parent.problem : undefined)
    : 'A secret is hidden here. Edit the file on disk instead.';
  return {
    id: 'instructions', title: 'Instructions template', level: read.layout || read.problem ? scope : parent?.layout ? 'company' : 'standard',
    text, standard: DEFAULT_INSTRUCTIONS, levels: text === source ? [scope] : [], ...(problem && { problem }),
  };
}

/** The company page, or a copy of 'how' or 'language' from before (null, or the standard's text: removed – the standard stands again). */
export function setCompanyText(s: RuntimeServices, id: string, text: string | null): TextBlock {
  if (id === 'instructions') {
    saveInstructions(prompts(s), text);
    return masterBlock(s);
  }
  if (!isCompanyText(id)) throw new WorkforceError('bad_request', 'The company\'s texts are "company-how", and "how" or "language" where a copy stands; the security texts are in Settings › Security.');
  const set = prompts(s);
  const { name } = COMPANY_TEXTS[id];
  const clean = cleanText(text, 'A text');
  const file = set.companyFile(name);
  if (!file) throw new WorkforceError('unavailable', 'This runtime has no data folder.');
  if (clean !== null && id !== 'company-how' && set.resolve(name).level !== 'company') throw new WorkforceError('bad_request', SHIPPED);
  writeOrRemove(file, clean === null || clean === set.standardText(name) ? null : clean);
  set.invalidate(`${name}.md`);
  return companyBlock(s, id);
}

// ── an agent's prompt ───────────────────────────────────────────────────────────────────────────────────────────────────

function agentOf(s: RuntimeServices, agentId: string): Agent {
  const agent = s.org.get(agentId);
  if (!agent) throw new WorkforceError('not_found', 'This agent no longer exists.', { details: { agentId } });
  return agent;
}

function trustHere(s: RuntimeServices): boolean {
  try { return securityOf(s.settings.get()).mode === 'trust'; } catch { return false; }
}

/** The route a preview builds the prompt with: the engine and model of the agent's last own turn (no turn runs). */
function previewRoute(s: RuntimeServices, agent: Agent): RouteDecision {
  let engine: RouteDecision['engine'] = 'claude';
  let modelId = agent.modelPolicy?.pin && agent.modelPolicy.pin !== 'auto' ? agent.modelPolicy.pin : '';
  try {
    const last = (s.runs.listTopLevel?.(agent.id, 10) ?? s.runs.list(agent.id, 10)).find((run) => !run.splitId && run.engine);
    if (last?.engine) engine = last.engine;
    if (!modelId && last?.model) modelId = last.model;
  } catch { /* the defaults */ }
  return { modelId, engine, accountId: '', effort: 'medium', category: '', reason: 'preview', by: 'fallback', alternatives: [] };
}

function howBlock(s: RuntimeServices, agent: Agent): TextBlock {
  const set = prompts(s);
  const kind = kindOf(agent, s.org.list());
  const mode = trustHere(s) ? 'trust' : 'secure';
  const company = set.resolve(STANDARD);
  const standard = chooseParts(company.text, standardValues(kind, mode)); // the team's text as this agent reads it, placeholders kept
  let own = '';
  try { own = ownHowIWork(s.org.instructions(agent.id)).how; } catch { own = ''; }
  const level: TextLevel = own ? 'agent' : company.level;
  return {
    id: 'how', title: 'How I work', level, text: own || standard, standard, levels: own ? ['agent'] : company.level === 'company' ? ['company'] : [],
    ...(own ? { file: path.join(agentFolder(s.paths.data, agent.id), 'SYSTEM.md') } : company.level === 'company' && set.companyFile(STANDARD) ? { file: set.companyFile(STANDARD)! } : {}),
    ...standardInfo(s, 'prompts/work.md'),
  };
}

function systemBlock(s: RuntimeServices, agent: Agent): TextBlock {
  let rest = '';
  try { rest = ownHowIWork(s.org.instructions(agent.id)).rest; } catch { rest = ''; }
  return { id: 'system', title: 'Who I am (SYSTEM.md)', level: 'agent', text: rest, standard: '', file: path.join(agentFolder(s.paths.data, agent.id), 'SYSTEM.md'), levels: ['agent'] };
}

function languageBlock(s: RuntimeServices, agent: Agent): TextBlock {
  const set = prompts(s);
  const company = set.resolve('language');
  const mine = set.resolve('language', { agentId: agent.id });
  const file = mine.level === 'agent' ? set.agentFile('language', agent.id) : mine.level === 'company' ? set.companyFile('language') : undefined;
  return { id: 'language', title: 'Language', level: mine.level, text: mine.text, standard: company.text, ...(file ? { file } : {}), levels: ['agent'] };
}

function securityBlock(s: RuntimeServices, agent: Agent, topic: SecurityTopic): TextBlock {
  const topics = securityTopics(s);
  const company = topics.text('trust', topic);
  const mine = topics.agentText('trust', topic, agent.id);
  const file = mine !== null ? topics.agentFile(topic, agent.id) : undefined;
  return {
    id: `security/trust/${topic}`, title: SECURITY_LABELS[topic], level: mine !== null ? 'agent' : topics.fileText('trust', topic) === null ? 'standard' : 'company',
    text: mine ?? company, standard: company, ...(file ? { file } : {}), levels: ['agent'], ...standardInfo(s, `security/trust/${topic}.md`),
  };
}

/** The agent's texts in the order they stand in its prompt: who it is, how it works, the company page, then its own copies from before. */
function agentBlocks(s: RuntimeServices, agent: Agent): TextBlock[] {
  const before = [...(trustHere(s) ? TRUST_TOPICS.map((topic) => securityBlock(s, agent, topic)) : []), languageBlock(s, agent)].filter((block) => block.level === 'agent');
  return [systemBlock(s, agent), howBlock(s, agent), companyBlock(s, 'company-how'), ...before];
}

/** The agent's system prompt as it reads it now, part by part, with its editable texts and placeholders. */
export function agentPrompt(s: RuntimeServices, agentId: string): PromptView {
  const agent = agentOf(s, agentId);
  const set = prompts(s);
  const mode = s.modes.get(agent.mode);
  const master = instructions(set);
  const own = instructions(set, agent.id);
  const sections = stableSections(s, set, { agent, mode, route: previewRoute(s, agent) }, own.layout ? own : master);
  const parts = sections.map((section) => {
    const text = s.secrets.redact(section.text);
    return { name: section.name, title: (text.split('\n', 1)[0] ?? '').replace(/^#+\s*/, '').trim() || section.name, text };
  });
  return { parts, instructions: masterBlock(s, master), agentInstructions: masterBlock(s, own, master),
    blocks: agentBlocks(s, agent), values: identityValues(s, agent) };
}

/** Writes an agent's own copy of a text (null: removed – the company's text or the standard stands for it again). */
export function setAgentText(s: RuntimeServices, agentId: string, id: string, text: string | null): TextBlock {
  const agent = agentOf(s, agentId);
  if (id === 'instructions') {
    const set = prompts(s);
    saveInstructions(set, text, agent.id);
    return masterBlock(s, instructions(set, agent.id), instructions(set));
  }
  const clean = cleanText(text, 'A text');
  if (id === 'how' || id === 'system') {
    const now = ownHowIWork(s.org.instructions(agent.id));
    let how = id === 'how' ? clean ?? '' : now.how;
    if (id === 'how' && how && !now.how) throw new WorkforceError('bad_request', SHIPPED);
    if (how && how.split('\n', 1)[0]?.trim() !== WORK_HEADING) how = `${WORK_HEADING}\n${how}`;
    if (id === 'how' && how && how === howBlock(s, agent).standard) how = ''; // the team's text itself is no copy of its own
    const rest = id === 'system' ? clean ?? '' : now.rest;
    s.org.update(agent.id, { instructions: [how, rest].filter(Boolean).join('\n\n') });
    return id === 'how' ? howBlock(s, agent) : systemBlock(s, agent);
  }
  if (id === 'language') {
    const set = prompts(s);
    const file = set.agentFile('language', agent.id);
    if (!file) throw new WorkforceError('bad_request', 'Invalid agent folder.');
    if (clean !== null && languageBlock(s, agent).level !== 'agent') throw new WorkforceError('bad_request', NO_NEW_COPY);
    const company = set.resolve('language').text;
    writeOrRemove(file, clean === null || clean === company ? null : clean);
    return languageBlock(s, agent);
  }
  if (id.startsWith('security/trust/')) {
    const topic = id.slice('security/trust/'.length) as SecurityTopic;
    if (!(TRUST_TOPICS as readonly string[]).includes(topic)) throw new WorkforceError('bad_request', `No Trust AI agreement is named ${topic}.`);
    const topics = securityTopics(s);
    if (clean !== null && trustHere(s) && topics.agentText('trust', topic, agent.id) === null) throw new WorkforceError('bad_request', NO_NEW_COPY);
    topics.saveAgent(topic, agent.id, clean);
    return securityBlock(s, agent, topic);
  }
  throw new WorkforceError('bad_request', 'An agent\'s own texts are how, system, language and security/trust/<topic>.');
}
