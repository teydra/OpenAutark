// The editable AI texts as one list (KI-Texte 02.12.2026, owner: "pro Agent … die Vorschau vom Systemprompt … öffnen …
// da ist der volle Systemprompt … diese Zusatzfelder … pro Agent speziell einstellen"): for Settings › AI the company's texts
// (the standard "How I work", the company's own lines that add to it and the language agreement), for an agent's page its whole system prompt part by part and
// every text it can hold its own copy of – "How I work" (its own on top of SYSTEM.md), its SYSTEM.md (role and what it has),
// the language agreement, the Trust AI agreements (only in Trust AI mode) and the person's lines (HUMAN.md). Each with its
// level (standard, company, agent), the text as stored (placeholders unfilled) and the standard a "back to the standard"
// brings. Writes go to the same files the agents edit (context/templates.ts, security/topics.ts, SYSTEM.md, HUMAN.md), so
// a running agent gets the change as changed lines in its next turn (agents/volatile-delta.ts).
// Owns: these lists and the writes behind them. Never: decides who may call (rpc/handlers/texts.ts) or renders the prompt.

import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import type { RouteDecision } from '../../shared/model/providers.ts';
import type { FeedView, PromptView, TextBlock, TextLevel } from '../../shared/api/methods-texts.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { aiOf, securityOf } from '../../shared/model/system.ts';
import { SECURITY_LABELS, TRUST_TOPICS, type SecurityTopic } from '../../shared/model/security-settings.ts';
import { kindOf } from '../../shared/model/agent-kind.ts';
import { writeAtomic } from '../root/text-doc.ts';
import { chooseParts, type PromptName } from '../context/templates.ts';
import { identityValues, stableSections } from '../context/prompt-stable.ts';
import { ownHowIWork, WORK_HEADING } from '../org/system-parts.ts';
import { STANDARD, standardValues } from '../org/standard.ts';
import { securityTopics } from '../security/topics.ts';
import { agentFolder } from '../agent-core/layout.ts';
import { LAST_PROMPT_FILE } from '../context/last-prompt.ts';
import { taskParts } from './tasks.ts';
import { KvRepo } from '../store/kv.ts';
import { decode, FEED_NS } from './standard.ts';
import { readFileSync, existsSync } from 'node:fs';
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

function languageVariant(s: RuntimeServices): string | undefined {
  try { return aiOf(s.settings.get()).language === 'english' ? 'english' : undefined; } catch { return undefined; }
}

function writeOrRemove(file: string, text: string | null): void {
  if (text === null) { rmSync(file, { force: true }); return; }
  mkdirSync(path.dirname(file), { recursive: true });
  writeAtomic(file, `${text}\n`);
}

// ── the company's texts ─────────────────────────────────────────────────────────────────────────────────────────────────

/** The company's texts by id, in the order Settings › AI shows them – one table, so a new one is one line here. */
const COMPANY_TEXTS = {
  how: { name: STANDARD, title: 'How I work – the team\'s standard' },
  'company-how': { name: 'company-how', title: 'How we work here – your own lines' },
  language: { name: 'language', title: 'Language' },
} as const satisfies Record<string, { name: PromptName; title: string }>;
type CompanyTextId = keyof typeof COMPANY_TEXTS;
const isCompanyText = (id: string): id is CompanyTextId => Object.hasOwn(COMPANY_TEXTS, id);

function companyBlock(s: RuntimeServices, id: CompanyTextId): TextBlock {
  const set = prompts(s);
  const { name, title } = COMPANY_TEXTS[id];
  const variant = id === 'language' ? languageVariant(s) : undefined;
  const standard = set.standardText(name, variant);
  const own = set.resolve(name, variant ? { variant } : {});
  const file = set.companyFile(name);
  return {
    id, title,
    level: own.level, text: own.text, standard, ...(own.level === 'company' && file ? { file } : {}),
    levels: ['company'], ...standardInfo(s, `prompts/${variant ? `${name}.${variant}` : name}.md`),
  };
}

/**
 * Settings › AI: the standard "How I work" (with its parts for those who lead and per mode as written), the company's own
 * lines that add to it (company-how, empty standard) and the language agreement.
 */
export function companyBlocks(s: RuntimeServices): TextBlock[] {
  return (Object.keys(COMPANY_TEXTS) as CompanyTextId[]).map((id) => companyBlock(s, id));
}

/** The company's own copy of 'how', 'company-how' or 'language' (null, or the standard's text: removed – the standard stands again). */
export function setCompanyText(s: RuntimeServices, id: string, text: string | null): TextBlock {
  if (!isCompanyText(id)) throw new WorkforceError('bad_request', 'The company has its own copy of "how", "company-how" or "language"; the security texts are in Settings › Security.');
  const set = prompts(s);
  const { name } = COMPANY_TEXTS[id];
  const clean = cleanText(text, 'A text');
  const file = set.companyFile(name);
  if (!file) throw new WorkforceError('unavailable', 'This runtime has no data folder.');
  const variant = id === 'language' ? languageVariant(s) : undefined;
  writeOrRemove(file, clean === null || clean === set.standardText(name, variant) ? null : clean);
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
    const last = s.runs.list(agent.id, 10).find((run) => !run.splitId && run.engine);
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
    id: 'how', title: 'How I work', level, text: own || standard, standard, levels: ['company', 'agent'],
    ...(own ? { file: path.join(agentFolder(s.paths.data, agent.id), 'SYSTEM.md') } : company.level === 'company' && set.companyFile(STANDARD) ? { file: set.companyFile(STANDARD)! } : {}),
    ...standardInfo(s, 'prompts/standard.md'),
  };
}

function systemBlock(s: RuntimeServices, agent: Agent): TextBlock {
  let rest = '';
  try { rest = ownHowIWork(s.org.instructions(agent.id)).rest; } catch { rest = ''; }
  return { id: 'system', title: 'My role and what I have here (SYSTEM.md)', level: 'agent', text: rest, standard: '', file: path.join(agentFolder(s.paths.data, agent.id), 'SYSTEM.md'), levels: ['agent'] };
}

function languageBlock(s: RuntimeServices, agent: Agent): TextBlock {
  const set = prompts(s);
  const variant = languageVariant(s);
  const company = set.resolve('language', variant ? { variant } : {});
  const mine = set.resolve('language', { agentId: agent.id, ...(variant ? { variant } : {}) });
  const file = mine.level === 'agent' ? set.agentFile('language', agent.id) : mine.level === 'company' ? set.companyFile('language') : undefined;
  return { id: 'language', title: 'Language', level: mine.level, text: mine.text, standard: company.text, ...(file ? { file } : {}), levels: ['company', 'agent'], ...standardInfo(s, `prompts/language${variant ? `.${variant}` : ''}.md`) };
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

function humanBlock(s: RuntimeServices, agent: Agent): TextBlock {
  let text = '';
  try { text = s.agentCore?.human(agent.id) ?? ''; } catch { text = ''; }
  return { id: 'human', title: 'From you (HUMAN.md)', level: 'agent', text, standard: '', file: path.join(agentFolder(s.paths.data, agent.id), 'HUMAN.md'), levels: ['agent'] };
}

/** The agent's editable texts in the order they stand in its prompt. */
function agentBlocks(s: RuntimeServices, agent: Agent): TextBlock[] {
  const blocks = [howBlock(s, agent), systemBlock(s, agent)];
  if (trustHere(s)) for (const topic of TRUST_TOPICS) blocks.push(securityBlock(s, agent, topic));
  blocks.push(languageBlock(s, agent), humanBlock(s, agent));
  return blocks;
}

/** The agent's system prompt as it reads it now, part by part, with its editable texts and placeholders. */
export function agentPrompt(s: RuntimeServices, agentId: string): PromptView {
  const agent = agentOf(s, agentId);
  const set = prompts(s);
  const mode = s.modes.get(agent.mode);
  const sections = stableSections(s, set, { agent, mode, route: previewRoute(s, agent) });
  const parts = sections.map((section) => ({ name: section.name, title: (section.text.split('\n', 1)[0] ?? '').replace(/^#+\s*/, '').trim() || section.name, text: s.secrets.redact(section.text) }));
  const last = path.join(agentFolder(s.paths.data, agent.id), LAST_PROMPT_FILE);
  return { parts, blocks: agentBlocks(s, agent), values: identityValues(s, agent), ...(existsSync(last) ? { lastPrompt: last } : {}) };
}

/** Writes an agent's own copy of a text (null: removed – the company's text or the standard stands for it again). */
export function setAgentText(s: RuntimeServices, agentId: string, id: string, text: string | null): TextBlock {
  const agent = agentOf(s, agentId);
  const clean = cleanText(text, 'A text');
  if (id === 'how' || id === 'system') {
    const now = ownHowIWork(s.org.instructions(agent.id));
    let how = id === 'how' ? clean ?? '' : now.how;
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
    const company = set.resolve('language', languageVariant(s) ? { variant: languageVariant(s)! } : {}).text;
    writeOrRemove(file, clean === null || clean === company ? null : clean);
    return languageBlock(s, agent);
  }
  if (id.startsWith('security/trust/')) {
    const topic = id.slice('security/trust/'.length) as SecurityTopic;
    if (!(TRUST_TOPICS as readonly string[]).includes(topic)) throw new WorkforceError('bad_request', `No Trust AI agreement is named ${topic}.`);
    securityTopics(s).saveAgent(topic, agent.id, clean);
    return securityBlock(s, agent, topic);
  }
  if (id === 'human') {
    if (!s.agentCore) throw new WorkforceError('unavailable', 'Agent folders are not available in this runtime.');
    s.agentCore.setHuman(agent.id, clean ?? '');
    return humanBlock(s, agent);
  }
  throw new WorkforceError('bad_request', 'An agent\'s own texts are how, system, language, security/trust/<topic> and human.');
}

// ── the feed ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The feed's state with each task's title and when it was given. */
export function feedView(s: RuntimeServices): FeedView {
  const status = s.texts?.status() ?? { texts: [], tasks: [] };
  let given: Record<string, number> = {};
  try { given = new KvRepo(s.db).get<Record<string, number>>(FEED_NS, 'given') ?? {}; } catch { given = {}; }
  const titleOf = (rel: string): string => {
    try {
      const file = s.texts?.standards.feedFile(rel);
      return file && existsSync(file) ? taskParts(decode(readFileSync(file))).title : rel;
    } catch { return rel; }
  };
  return {
    app: s.host.app.version,
    ...(status.checkedAt !== undefined ? { checkedAt: status.checkedAt } : {}),
    ...(status.okAt !== undefined ? { okAt: status.okAt } : {}),
    ...(status.error ? { error: status.error } : {}),
    ...(status.off ? { off: status.off } : {}),
    texts: status.texts,
    tasks: status.tasks.map((task) => ({ ...task, title: titleOf(task.rel), ...(given[task.rel] !== undefined ? { given: given[task.rel] } : {}) })),
  };
}
