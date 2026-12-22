// Owns: following each text's standard (the app's own or a newer one from the feed, texts/service.ts) and one review
// request per edited copy when the standard under it changed. Runs at the runtime's start and after every feed look that
// brought texts (compose/services.ts). An untouched copy simply follows (a running session
// hears it as agents/stable-delta.ts and session-key.ts say). An edited copy stays; its owner hears once, with the standard's changed lines, and decides:
// - a company copy (<data>/prompts/<name>.md, <data>/security/<mode>/<topic>.md) → the team's reviewer (its manager,
//   else the top agent, on its own PC);
// - an agent's own copy (<data>/agents/<id>/prompts|security/trust/…) or own "# How I work" → that agent, on its PC.
// A text Autark no longer ships (19.12.2026: language, skills, the security texts) leaves no standard: a copy that only
// repeats the old one goes (in either mode), an edited one stays as the company's or the agent's own (context/company-page.ts
// shows it), and the team's reviewer hears once, in one note naming them all, that no standard stands under them any more.
// A security text is the person's agreement, in both modes: its reader only tells them, and they decide. A security copy is
// kept first, also an untouched one before it is removed. Every text named is kept whole under <data>/prompts/updates (a synced folder).
// State: kv 'prompt-defaults', key = the standard's path, value { text, offered?, pendingFrom? }.
// Never: overwrites an edited copy, calls a model directly, or puts custom text or secret values in references.

import { createHash } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import type { Paths, RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import { forUnnamedWork } from '../../shared/model/agent-kind.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';
import { readText, writeAtomic } from '../root/text-doc.ts';
import { KvRepo } from '../store/kv.ts';
import { cleanTemplate, joinedHow, OVERRIDABLE, OVERRIDE_MAX_BYTES, AGENT_LEVEL, standardFile } from './templates.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { ownHowIWork } from '../org/system-parts.ts';
import { changedLines } from '../agents/volatile-delta.ts';
import { securityTopics } from '../security/topics.ts';
import { SECURITY_DIR, SECURITY_MODES, SECURITY_TOPICS, type SecurityMode, type SecurityTopic } from '../../shared/model/security-settings.ts';
import { agentFolder, isCoreFolderName } from '../agent-core/layout.ts';
import type { SecurityActor } from '../../shared/model/security-log.ts';
import '../contracts/texts.ts';
import '../contracts/open-fs.ts';

type Services = Pick<RuntimeServices, 'db' | 'clock' | 'paths' | 'org' | 'wakes' | 'log' | 'settings'> & Partial<Pick<RuntimeServices, 'texts' | 'prompts' | 'rootWatcher'>>;
/** The standard last seen; the revision already offered to the reviewer; the standard a change still to be offered started from. */
interface DefaultState { text: string; offered?: string; pendingFrom?: string }
const NS = 'prompt-defaults';
/** The changed lines a review note carries at most; beyond, it names the two reference files. */
const NOTE_LINES_MAX = 8_000;
const revision = (text: string): string => createHash('sha256').update(text).digest('hex');
/** Who removed an untouched security copy, as Settings › Security's log names it. */
const STANDARD_UPDATE: SecurityActor = { kind: 'other', name: 'A new Autark standard (the copy said what the old one said)' };

/** Until 19.12.2026 these topics had a second standard, for a PC only the team uses. */
const TEAM_PC_TOPICS: readonly string[] = ['computer', 'write'];

/** Keeps the full text at a stable readable path, outside the active copies (`name`: a short label of the text). */
export function promptUpdateReference(paths: Pick<Paths, 'data'>, name: string, text: string): string {
  return keep(paths, name, cleanTemplate(text));
}
function keep(paths: Pick<Paths, 'data'>, name: string, text: string): string {
  const file = path.join(paths.data, 'prompts', 'updates', `${name.replace(/[^a-z0-9.-]+/gi, '-')}-${revision(text)}.md`);
  writeAtomic(file, `${text}\n`);
  return file;
}

/** One reviewable text: its standard's path, the label references use, its company copy and where an agent's copy lies. */
interface Reviewable {
  rel: string;
  label: string;
  company: string;
  agentCopy?: (agentId: string) => string | undefined;
  security?: { mode: SecurityMode; topic: SecurityTopic };
}

/** Every text the review follows: each prompt, and each security text Autark shipped until 19.12.2026 (standardGone). */
function reviewables(s: Services): Reviewable[] {
  const out: Reviewable[] = [];
  const agentAt = (rel: string) => (agentId: string) => (isCoreFolderName(agentId) ? path.join(agentFolder(s.paths.data, agentId), ...rel.split('/')) : undefined);
  for (const name of OVERRIDABLE) {
    const own = `prompts/${name}.md`;
    out.push({ rel: `prompts/${standardFile(name)}`, label: name, company: path.join(s.paths.data, 'prompts', `${name}.md`), ...(AGENT_LEVEL.has(name) ? { agentCopy: agentAt(own) } : {}) });
  }
  for (const mode of SECURITY_MODES) {
    for (const topic of SECURITY_TOPICS) {
      for (const variant of [undefined, ...(TEAM_PC_TOPICS.includes(topic) ? ['team'] : [])]) {
        const own = `${SECURITY_DIR}/${mode}/${topic}.md`;
        out.push({
          rel: `${SECURITY_DIR}/${mode}/${topic}${variant ? `.${variant}` : ''}.md`, label: `security-${mode}-${topic}${variant ? `.${variant}` : ''}`,
          company: path.join(s.paths.data, ...own.split('/')), security: { mode, topic }, ...(mode === 'trust' ? { agentCopy: agentAt(own) } : {}),
        });
      }
    }
  }
  return out;
}

/** The standard of `rel` as the review compares it ('' when there is none). */
function standardOf(s: Services, rel: string): string {
  if (rel === 'prompts/standard.md') return joinedHow((name) => standardOf(s, `prompts/${standardFile(name)}`)); // the six areas as one text
  if (s.texts) return cleanTemplate(s.texts.standard(rel)?.text ?? '');
  const read = readText(path.join(s.paths.resources, ...rel.split('/')), { maxBytes: OVERRIDE_MAX_BYTES });
  return read.kind === 'ok' ? cleanTemplate(read.text) : '';
}

/** A copy's text as the review compares it ('' when there is none). */
function copyOf(file: string | undefined): string {
  if (!file) return '';
  const read = readText(file, { maxBytes: OVERRIDE_MAX_BYTES });
  if (read.kind === 'problem') throw new Error(`Own text is ${read.problem}.`);
  return read.kind === 'ok' ? cleanTemplate(read.text) : '';
}

/** Keeps a security copy as it lies, comments too, before anyone may change or remove it; where it is kept. Throws when it cannot. */
function keepCopy(s: Services, label: string, file: string): string {
  const read = readText(file, { maxBytes: OVERRIDE_MAX_BYTES });
  if (read.kind !== 'ok') throw new Error(`Own text at ${file} could not be kept.`);
  return keep(s.paths, `${label}-own`, read.text.trimEnd());
}

/** The changed lines of a standard for a note: the lines (was/now) when they fit, else the two reference files. */
function changeLines(s: Services, label: string, before: string, after: string): string[] {
  const lines = changedLines(before, after).join('\n');
  const was = promptUpdateReference(s.paths, label, before);
  const now = promptUpdateReference(s.paths, label, after);
  const head = lines.length <= NOTE_LINES_MAX ? ['What changed in the standard (was / now):', lines] : ['More changed than reads as lines.'];
  return [...head, `The whole standard before: ${was}`, `And now: ${now}`];
}

const DECIDE = 'I decide what serves my work: take the new standard (I remove my copy, so the standard stands again), take the changed lines into my copy while keeping what is mine, or keep my copy as it is. What holds for everyone here stands on the company page (prompts/company-how.md in the data folder), below every standard, and needs no copy. Placeholders like {{user_name}} stay placeholders in my copy. I make the change directly and note my decision in a line.';
const personDecides = (kept: string): string => `This text is a security agreement and the person's to change, in every mode: I tell them in one line what changed and whether I would take it, and they decide in Settings › Security. I change or remove nothing here without their word. The copy as it is now is also kept at ${kept}`;

function wakeAgent(s: Services, agent: Pick<Agent, 'id'>, key: string, label: string, note: string[]): void {
  s.wakes.wake({
    agentId: agent.id, reason: 'review', coalesceKey: `standard-update:${agent.id}:${key}`,
    note: note.join('\n'),
    origin: { source: `system-prompt:${label}`, label: `Standard update: ${label}` },
  });
}

/** The agents with their own copy of a text (or their own "# How I work" for the standard), at home on this PC. */
function ownersOf(s: Services, item: Reviewable, active: readonly Agent[]): Array<{ agent: Agent; file: string; text: string }> {
  const out: Array<{ agent: Agent; file: string; text: string }> = [];
  for (const agent of active) {
    if (homeElsewhere(s, agent.id)) continue;
    try {
      if (item.rel === 'prompts/standard.md') {
        const how = ownHowIWork(s.org.instructions(agent.id)).how;
        if (how) { out.push({ agent, file: 'the top of my SYSTEM.md (my own "# How I work")', text: how }); continue; }
      }
      const file = item.agentCopy?.(agent.id);
      const text = copyOf(file);
      if (file && text) out.push({ agent, file, text });
    } catch { /* an unreadable copy is no copy to review */ }
  }
  return out;
}

/**
 * The standard of one text changed from `before` to `after`: each agent with its own copy hears it once, with the changed
 * lines.
 */
function tellOwners(s: Services, item: Reviewable, before: string, after: string, active: readonly Agent[]): void {
  for (const { agent, file, text } of ownersOf(s, item, active)) {
    if (text === after) continue; // a copy that says what the new standard says needs nothing
    wakeAgent(s, agent, `${item.rel}:${revision(after)}`, item.label, [
      `The standard of one of my texts changed (${item.rel}${s.texts?.standard(item.rel)?.from === 'feed' ? ', from Autark\'s text feed' : ''}). I have my own copy at ${file}, which stands instead of it, so the change does not reach me by itself.`,
      ...changeLines(s, item.label, before, after),
      item.security ? personDecides(keepCopy(s, `${item.label}-${agent.id}`, file)) : DECIDE,
    ]);
  }
}

/** The team's reviewer (its manager, else the top agent) when at home on this PC; B-080: one at home on another PC hears it there. */
function reviewerHere(s: Services, active: readonly Agent[]): Agent | undefined {
  const others = forUnnamedWork(active);
  const reviewer = managerAgent(active) ?? others.find((agent) => !agent.managerId) ?? others[0];
  return reviewer && !homeElsewhere(s, reviewer.id) ? reviewer : undefined;
}

/** The company's copy of one text is edited and its standard changed: the team's reviewer hears it once. */
function offerReview(s: Services, item: Reviewable, after: string, active: readonly Agent[], before: string | undefined): boolean {
  const reviewer = reviewerHere(s, active);
  if (!reviewer) return false; // without a recipient nothing was offered; retry at the next look
  const lines = before ? changeLines(s, item.label, before, after) : [`The new standard: ${promptUpdateReference(s.paths, item.label, after)}`];
  const note = [
    `Autark has a new standard for a text my team changed: ${item.rel}. Our own version at ${item.company} has been kept unchanged.`,
    ...lines,
    item.security
      ? personDecides(keepCopy(s, item.label, item.company))
      : 'I decide for the team: take the new standard (I remove our copy, so the standard stands again), take the useful changed lines into our copy while keeping the agreements in it, or keep it. What is ours alone can stand on the company page (prompts/company-how.md in the data folder), below the standard, and then needs no copy. I make the useful change directly and briefly record my decision.',
    'tools.find / tools.call find any tools I need.',
  ];
  s.wakes.wake({
    agentId: reviewer.id, reason: 'review', note: note.join('\n'), coalesceKey: `prompt-update:${item.rel}:${revision(after)}`,
    origin: { source: `system-prompt:${item.label}`, label: `System prompt update: ${item.label}` },
  });
  return true;
}

/** An untouched company copy goes; a security text is kept first (keepCopy throws when it cannot, and then it stays). */
function removeCompanyCopy(s: Services, item: Reviewable): void {
  if (item.security) {
    keepCopy(s, item.label, item.company);
    securityTopics(s as RuntimeServices).save(item.security.mode, item.security.topic, null, STANDARD_UPDATE);
  } else rmSync(item.company, { force: true });
}

/**
 * Autark ships this text no more: the copies that only repeat the last standard go (an agent's security copy in either
 * mode – Secure ignores it, and the cleanup must not fail there at every start), the edited ones stay. Returns those.
 */
function standardGone(s: Services, item: Reviewable, before: string, active: readonly Agent[]): Kept[] {
  const kept: Kept[] = [];
  const company = copyOf(item.company);
  if (company === before) removeCompanyCopy(s, item);
  else if (company) kept.push({ file: item.company });
  for (const { agent, file, text } of ownersOf(s, item, active)) {
    if (text !== before) { kept.push({ file, owner: agent.name || agent.id }); continue; }
    if (item.security) {
      keepCopy(s, `${item.label}-${agent.id}`, file);
      securityTopics(s as RuntimeServices).removeAgentCopy(item.security.topic, agent.id);
    } else rmSync(file, { force: true });
  }
  return kept;
}

/** An edited copy left by a text Autark ships no more (owner: the agent whose own copy it is). */
interface Kept { file: string; owner?: string }
/** The copies a note on texts no longer shipped names at most. */
const GONE_LINES_MAX = 40;

/** Texts Autark ships no more, with edited copies left: the team's reviewer hears it once, all of them in one note. */
function tellGone(s: Services, reviewer: Agent, gone: ReadonlyArray<{ item: Reviewable; kept: readonly Kept[] }>): void {
  const security = gone.some(({ item }) => item.security);
  const seen = new Set<string>(); // a topic that had a second standard names its copy once, if the other one left it
  const lines = gone.flatMap(({ item, kept }) => kept.filter(({ file }) => !seen.has(file) && seen.add(file) && existsSync(file))
    .map(({ file, owner }) => `- ${item.rel}: ${file}${owner ? ` (${owner}'s own)` : ''}`));
  if (!lines.length) return;
  const note = [
    'Autark no longer ships these texts, so no standard stands under them any more. The copies my team or its agents changed were kept and still stand for whoever reads them:',
    ...lines.slice(0, GONE_LINES_MAX),
    ...(lines.length > GONE_LINES_MAX ? [`- and ${lines.length - GONE_LINES_MAX} more of the same kind`] : []),
    'What Autark says on these subjects now stands in my own prompt. I compare each copy with it: one that only repeats or contradicts it goes, one that holds our own agreements stays (what is ours alone can also stand on the company page, prompts/company-how.md in the data folder). An agent\'s own copy is that agent\'s: I tell it in one line.',
    ...(security ? ['A security text is the person\'s agreement, in every mode: I tell them in one line what it says and what I would do, and they decide in Settings › Security. I change or remove none of them without their word.'] : []),
    'tools.find / tools.call find any tools I need.',
  ].join('\n');
  s.wakes.wake({
    agentId: reviewer.id, reason: 'review', note, coalesceKey: `standard-gone:${revision(note)}`,
    origin: { source: 'system-prompt:gone', label: 'Texts Autark no longer ships' },
  });
}

/** The standard last seen of a text: its record; before KI-Texte a prompt's record had its bare name ("identity"). */
function previousOf(state: KvRepo, rel: string): DefaultState | undefined {
  const name = /^prompts\/([a-z-]+)\.md$/.exec(rel)?.[1];
  return state.get<DefaultState>(NS, rel) ?? (name ? state.get<DefaultState>(NS, name) : undefined);
}

/**
 * Runtime start and after the feed brought texts: every text whose standard changed since it was last seen – each agent
 * with its own copy hears it once, an edited company copy goes to the reviewer once (if the reviewer is on another PC,
 * that PC offers it, and the change waits in `pendingFrom` until it does), an untouched company copy goes. The first
 * look at a text only records it: an edit made against what is here now is intentional.
 */
export function reviewTexts(s: Services): void {
  const state = new KvRepo(s.db);
  const active = s.org.list().filter((agent) => agent.archivedAt === undefined);
  const gone: Array<{ item: Reviewable; kept: Kept[] }> = [];
  for (const item of reviewables(s)) {
    try {
      const text = standardOf(s, item.rel);
      const previous = previousOf(state, item.rel);
      if (!text) {
        if (!previous?.text) continue;
        const kept = standardGone(s, item, previous.text, active);
        if (kept.length) gone.push({ item, kept }); // recorded once the reviewer heard it, below
        else state.set(NS, item.rel, { text: '' }, s.clock.now());
        continue;
      }
      const changed = previous !== undefined && previous.text !== text;
      if (!changed && !previous?.pendingFrom) {
        if (previous?.text !== text) state.set(NS, item.rel, { text }, s.clock.now());
        continue;
      }
      if (changed) tellOwners(s, item, previous.text, text, active);
      const custom = copyOf(item.company);
      const from = previous.pendingFrom ?? previous.text;
      const hash = revision(text);
      let offered = previous.offered;
      let pendingFrom: string | undefined;
      s.db.tx(() => {
        if (custom && custom !== text && custom !== from) {
          // An edited copy: the reviewer hears it once per new standard.
          if (offered !== hash) { if (offerReview(s, item, text, active, from)) offered = hash; else pendingFrom = from; }
        } else if (custom && custom !== text) {
          // An untouched copy of an older standard is no text of the company's own: it goes (a security text kept first), and the new standard stands.
          removeCompanyCopy(s, item);
        }
        state.set(NS, item.rel, { text, ...(offered ? { offered } : {}), ...(pendingFrom ? { pendingFrom } : {}) }, s.clock.now());
      });
    } catch (error) {
      s.log.warn('text standard not reviewed', { text: item.rel, error: String(error) });
    }
  }
  const reviewer = gone.length ? reviewerHere(s, active) : undefined;
  if (reviewer) { // without one at home here nothing is recorded: the next start tells it
    try {
      s.db.tx(() => {
        tellGone(s, reviewer, gone);
        for (const { item } of gone) state.set(NS, item.rel, { text: '' }, s.clock.now());
      });
    } catch (error) {
      s.log.warn('texts no longer shipped not told', { error: String(error) });
    }
  }
  s.prompts?.invalidate();
}
