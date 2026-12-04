// Owns: following each text's standard (KI-Texte 02.12.2026: the app's own or a newer one from the feed on GitHub,
// texts/service.ts) and one review request per edited copy when the standard under it changed – the one place for "a
// default changed under an edited copy". It runs at the runtime's start (an app update) and after every look at the feed
// that brought texts (compose/services.ts). An untouched copy simply follows: the standard is what the prompt reads, so a
// running agent gets the changed lines in its next turn (agents/volatile-delta.ts) and a fold or a new session reads it whole.
// An edited copy stays as it is, and whoever owns it hears it once, with the changed lines of the standard (owner: "dann
// bekommt sie … welche Zeilen sich in dem Systemprompt geändert haben"), and decides: take the new standard, adapt the copy,
// or keep it:
// - a company copy (<data>/prompts/<name>.md, <data>/security/<mode>/<topic>.md) → the team's reviewer (its manager, else
//   the top agent; B-080: on the PC it runs on – at home on another PC, that PC offers it); a Secure text is the person's,
//   so the reviewer only tells them;
// - an agent's own copy (<data>/agents/<id>/prompts/<name>.md, <data>/agents/<id>/security/trust/<topic>.md) and an agent's
//   own "# How I work" on top of its SYSTEM.md (it stands instead of the standard) → that agent, on its own PC.
// Both texts are also kept whole under <data>/prompts/updates (a synced folder) for a long change.
// State: kv 'prompt-defaults', key = the standard's path ("prompts/standard.md"), value { text, offered?, pendingFrom? } – the
// standard last seen, the one already offered for review, and where a change not yet offered started (bare prompt names before KI-Texte).
// Never: overwrites an edited copy, calls a model directly, or puts custom text or secret values in references.

import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import path from 'node:path';
import type { Paths, RuntimeServices } from '../contracts.ts';
import type { Agent } from '../../shared/model/org.ts';
import { managerAgent } from '../../shared/text/manager-chat.ts';
import { readText, writeAtomic } from '../root/text-doc.ts';
import { KvRepo } from '../store/kv.ts';
import { cleanTemplate, OVERRIDABLE, OVERRIDE_MAX_BYTES, AGENT_LEVEL, standardFile, type PromptName, type PromptTemplates } from './templates.ts';
import { homeElsewhere } from '../devices/sync/home.ts';
import { ownHowIWork } from '../org/system-parts.ts';
import { kindOf } from '../../shared/model/agent-kind.ts';
import { changedLines } from '../agents/volatile-delta.ts';
import { securityTopics } from '../security/topics.ts';
import { SECURITY_DIR, SECURITY_MODES, SECURITY_TOPICS, PC_USE_TOPICS, type SecurityMode, type SecurityTopic } from '../../shared/model/security-settings.ts';
import { securityOf } from '../../shared/model/system.ts';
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
/** Language variants of the language agreement (prompts/language.<variant>.md). */
const LANGUAGE_VARIANTS = ['english'] as const;
const revision = (text: string): string => createHash('sha256').update(text).digest('hex');
/** Who removed an untouched security copy, as Settings › Security's log names it. */
const STANDARD_UPDATE: SecurityActor = { kind: 'other', name: 'A new Autark standard (the copy said what the old one said)' };

/** Keeps the full text at a stable readable path, outside the active copies (`name`: a short label of the text). */
export function promptUpdateReference(paths: Pick<Paths, 'data'>, name: string, text: string): string {
  const cleaned = cleanTemplate(text);
  const file = path.join(paths.data, 'prompts', 'updates', `${name.replace(/[^a-z0-9.-]+/gi, '-')}-${revision(cleaned)}.md`);
  writeAtomic(file, `${cleaned}\n`);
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

/** Every text the review follows: each prompt (and its variants) and each security text (and its variants). */
function reviewables(s: Services): Reviewable[] {
  const out: Reviewable[] = [];
  const agentAt = (rel: string) => (agentId: string) => (isCoreFolderName(agentId) ? path.join(agentFolder(s.paths.data, agentId), ...rel.split('/')) : undefined);
  for (const name of OVERRIDABLE) {
    const variants: Array<string | undefined> = [undefined, ...(name === 'language' ? LANGUAGE_VARIANTS : [])];
    for (const variant of variants) {
      const own = `prompts/${name}.md`;
      out.push({ rel: `prompts/${standardFile(name, variant)}`, label: variant ? `${name}.${variant}` : name, company: path.join(s.paths.data, 'prompts', `${name}.md`), ...(AGENT_LEVEL.has(name) ? { agentCopy: agentAt(own) } : {}) });
    }
  }
  for (const mode of SECURITY_MODES) {
    for (const topic of SECURITY_TOPICS) {
      for (const variant of [undefined, ...(PC_USE_TOPICS.includes(topic) ? ['team'] : [])]) {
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

/** The changed lines of a standard for a note: the lines (was/now) when they fit, else the two reference files. */
function changeLines(s: Services, label: string, before: string, after: string): string[] {
  const lines = changedLines(before, after).join('\n');
  const was = promptUpdateReference(s.paths, label, before);
  const now = promptUpdateReference(s.paths, label, after);
  const head = lines.length <= NOTE_LINES_MAX ? ['What changed in the standard (was / now):', lines] : ['More changed than reads as lines.'];
  return [...head, `The whole standard before: ${was}`, `And now: ${now}`];
}

const DECIDE = 'I decide what serves my work: take the new standard (I remove my copy, so the standard stands again), take the changed lines into my copy while keeping what is mine, or keep my copy as it is. Placeholders like {{user_name}} stay placeholders in my copy. I make the change directly and note my decision in a line.';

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
 * The standard of one text changed to `after`: each agent with its own copy hears it once, with the changed lines from what
 * it last stood on (`beforeFor` – the same text for all, or per kind for the one standard that replaced two).
 */
function tellOwners(s: Services, item: Reviewable, beforeFor: (agent: Agent) => string | undefined, after: string, active: readonly Agent[]): void {
  for (const { agent, file, text } of ownersOf(s, item, active)) {
    const before = beforeFor(agent);
    if (!before || before === after || text === after) continue; // a copy that says what the new standard says needs nothing
    wakeAgent(s, agent, `${item.rel}:${revision(after)}`, item.label, [
      `The standard of one of my texts changed (${item.rel}${s.texts?.standard(item.rel)?.from === 'feed' ? ', from Autark\'s text feed' : ''}). I have my own copy at ${file}, which stands instead of it, so the change does not reach me by itself.`,
      ...changeLines(s, item.label, before, after),
      DECIDE,
    ]);
  }
}

/** The company's copy of one text is edited and its standard changed: the team's reviewer hears it once. */
function offerReview(s: Services, item: Reviewable, after: string, active: readonly Agent[], before: string | undefined): boolean {
  const reviewer = managerAgent(active) ?? active.find((agent) => !agent.managerId) ?? active[0];
  // Without a recipient nothing was offered; retry at the next look. B-080: a reviewer at home on another PC gets the offer there.
  if (!reviewer || homeElsewhere(s, reviewer.id)) return false;
  const secure = item.security?.mode === 'secure' || (item.security && securityOf(s.settings.get()).mode === 'secure');
  const lines = before ? changeLines(s, item.label, before, after) : [`The new standard: ${promptUpdateReference(s.paths, item.label, after)}`];
  const note = [
    `Autark has a new standard for a text my team changed: ${item.rel}. Our own version at ${item.company} has been kept unchanged.`,
    ...lines,
    secure
      ? 'This is a Secure-mode agreement and the person\'s to change: I tell them in one line what changed and whether I would take it, and they decide in Settings › Security.'
      : 'I decide for the team: take the new standard (I remove our copy, so the standard stands again), take the useful changed lines into our copy while keeping the agreements in it, or keep it. I make the useful change directly and briefly record my decision.',
    'tools.find / tools.call find any tools I need.',
  ];
  s.wakes.wake({
    agentId: reviewer.id, reason: 'review', note: note.join('\n'), coalesceKey: `prompt-update:${item.rel}:${revision(after)}`,
    origin: { source: `system-prompt:${item.label}`, label: `System prompt update: ${item.label}` },
  });
  return true;
}

/**
 * The standard last seen of a text: its record; before KI-Texte a prompt's record had its bare name ("identity"). For the
 * one standard, `legacy` gives each kind's old standard (standard-agent / standard-manager), so an agent with its own
 * "# How I work" hears what changed once.
 */
function previousOf(state: KvRepo, rel: string): { stored?: DefaultState; legacy?: (agent: Agent, active: readonly Agent[]) => string | undefined } {
  const stored = state.get<DefaultState>(NS, rel);
  if (stored) return { stored };
  const name = /^prompts\/([a-z-]+)\.md$/.exec(rel)?.[1];
  if (name === 'standard') {
    const agent = state.get<DefaultState>(NS, 'standard-agent')?.text;
    const manager = state.get<DefaultState>(NS, 'standard-manager')?.text;
    return agent || manager ? { legacy: (one, all) => (kindOf(one, all) === 'manager' ? manager : agent) } : {};
  }
  const old = name ? state.get<DefaultState>(NS, name) : undefined;
  return old ? { stored: { text: old.text, ...(old.offered ? { offered: old.offered } : {}) } } : {};
}

/**
 * Runtime start and after the feed brought texts: every text whose standard changed since it was last seen – each agent
 * with its own copy hears it once, an edited company copy goes to the reviewer once (if the reviewer is on another PC,
 * that PC offers it, and the change waits in `pendingFrom` until it does), an untouched company copy follows. The first
 * look at a text only records it: an edit made against what is here now is intentional.
 */
export function reviewTexts(s: Services): void {
  const state = new KvRepo(s.db);
  const active = s.org.list().filter((agent) => agent.archivedAt === undefined);
  portOldStandards(s, active);
  for (const item of reviewables(s)) {
    try {
      const text = standardOf(s, item.rel);
      if (!text) continue;
      const { stored: previous, legacy } = previousOf(state, item.rel);
      const changed = previous !== undefined && previous.text !== text;
      if (legacy) tellOwners(s, item, (agent) => legacy(agent, active), text, active);
      if (!changed && !previous?.pendingFrom) {
        if (previous?.text !== text) state.set(NS, item.rel, { text }, s.clock.now());
        continue;
      }
      if (changed) tellOwners(s, item, () => previous.text, text, active);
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
          // An untouched copy of an older standard is still a default: a prompt copy is written anew, a security text removed.
          if (item.security) securityTopics(s as RuntimeServices).save(item.security.mode, item.security.topic, null, STANDARD_UPDATE);
          else writeAtomic(item.company, `${text}\n`);
        }
        state.set(NS, item.rel, { text, ...(offered ? { offered } : {}), ...(pendingFrom ? { pendingFrom } : {}) }, s.clock.now());
      });
    } catch (error) {
      s.log.warn('text standard not reviewed', { text: item.rel, error: String(error) });
    }
  }
  s.prompts?.invalidate();
}

/**
 * bridge 0.3.28 (KI-Texte 02.12.2026: the two standards standard-agent.md and standard-manager.md became one, standard.md) –
 * a company copy of an old one is moved to prompts/updates and the team's reviewer ports what it said on purpose, once.
 * Remove two releases after the one it ships in.
 */
function portOldStandards(s: Services, active: readonly Agent[]): void {
  for (const old of ['standard-agent', 'standard-manager']) {
    try {
      const file = path.join(s.paths.data, 'prompts', `${old}.md`);
      const text = copyOf(file);
      if (!text) continue;
      const reviewer = managerAgent(active) ?? active.find((agent) => !agent.managerId) ?? active[0];
      if (!reviewer || homeElsewhere(s, reviewer.id)) continue;
      const kept = promptUpdateReference(s.paths, `${old}-before-one-standard`, text);
      rmSync(file, { force: true }); // the reference keeps the text
      s.wakes.wake({
        agentId: reviewer.id, reason: 'review', coalesceKey: `prompt-update:${old}:one-standard`,
        note: [
          `The team's two standard texts (one for those who lead, one for everyone else) became one: prompts/standard.md, with parts only for those who lead. My team had its own version of ${old}; I kept it at ${kept}.`,
          `I compare it with the new standard. Where ours said something on purpose, I write our own ${path.join(s.paths.data, 'prompts', 'standard.md')} – the new standard with those lines changed (the skill system-prompt shows how); where it only said what the old standard said, I leave it.`,
        ].join('\n'),
        origin: { source: `system-prompt:${old}`, label: 'System prompt update: one standard' },
      });
    } catch (error) {
      s.log.warn('old standard copy not ported', { text: old, error: String(error) });
    }
  }
}

export type { PromptName, PromptTemplates };
