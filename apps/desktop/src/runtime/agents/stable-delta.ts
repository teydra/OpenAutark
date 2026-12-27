// What a running session hears of its standing text (owner 19.12.2026: a running agent gets a text's news in its context, and
// after its next compaction the new text stands instead of the old). Claude Code, Codex and ACP agents keep the system prompt
// their session began with, so a standard that changed since – from GitHub (texts/service.ts) or a new app version – comes as
// changed lines with the next turn: always the whole difference to the session's start, so the newest list is complete and an
// earlier one is void. They go apart from the live block (PromptParts.standing, owner 20.12.2026: the system prompt is never
// swapped, the update comes as the system's own message, never as a person's words): Codex appends them as a developer message
// (codex/engine.ts withDeveloper), Claude Code takes them as a system message through its hook (claude/live-hook.ts); an ACP
// agent and an older Claude Code take neither mid-session, so there they are a block marked <system-reminder> before the live
// block (engines/shared.ts standingText). A session that begins (after a fold too) starts
// from the new text and hears nothing; the agent's own SYSTEM.md, an own "How I work", its kind and mode and the company page
// begin one by themselves (session-key.ts).
// State: kv 'standing-start', key `<agentId>|<thread>|<engine>`, value { ref, sections: { name: hash } } – what session `ref`
// began with, written once when the engine bound it; the texts stand once each in kv 'standing-text' by their hash, and those
// no start names any more go when a new one comes. What a session was told last is a hash beside its live sections
// (volatile-delta.ts Held.told): absent for the original, a hash for a confirmed update, uncertain if an attempt or a
// compaction could have left a change behind. A session whose start is unknown hears nothing.
// Owns: the parts that count (STANDING), that state and the wording. Never: renews a session or builds the prompt.

import { createHash } from 'node:crypto';
import type { Db } from '../db/database.ts';
import type { PromptParts } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';
import { changedLines, type SentKey } from './volatile-delta.ts';

const START_NS = 'standing-start';
const TEXT_NS = 'standing-text';

/** The sections whose texts come from GitHub; the others are the agent's own and the company's (context/prompt-stable.ts). */
const STANDING: ReadonlySet<string> = new Set(['identity', 'how']);

/** A session's standing text by section name. */
export type Standing = Readonly<Record<string, string>>;

/** Said in front of the changed lines, in the agent's voice. */
export const STANDING_CHANGED = 'Parts of my standing text changed since this session began. Under each part\'s name stand its lines as they were (was) and as they read now (now), or, where more changed than reads as lines, the whole part. The new text holds, and this list replaces any earlier one.';
/** Said when a change the session was told of is gone again. */
export const STANDING_BACK = 'The changes to my standing text I was told of are taken back: it holds again as this session began with it.';

/** The bound of one part's was/now lines; past it the part comes whole. */
export const CHANGED_MAX = 6_000;

const keyOf = (key: SentKey) => `${key.agentId}|${key.conversationId}|${key.engine}`;
const hashOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 32);

/** The parts that count; of a section that also holds my own text (`standard`) only the app's. */
export function standingOf(sections: NonNullable<PromptParts['stableSections']>): Standing {
  return Object.fromEntries(sections.filter((section) => STANDING.has(section.name)).map((section) => [section.name, section.standard ?? section.text] as const).filter(([, text]) => text));
}

export function standingHash(standing: Standing): string {
  return hashOf(JSON.stringify(standing));
}

/** What session `ref` began with; undefined for another ref, nothing recorded or a text that is gone. */
export function startOf(db: Db, key: SentKey, ref: string): Standing | undefined {
  try {
    const kv = new KvRepo(db);
    const stored = kv.get<{ ref: string; sections: Record<string, string> }>(START_NS, keyOf(key));
    if (stored?.ref !== ref) return undefined;
    const texts = Object.entries(stored.sections).map(([name, hash]) => [name, kv.get<string>(TEXT_NS, hash)] as const);
    return texts.every(([, text]) => typeof text === 'string') ? Object.fromEntries(texts) as Standing : undefined;
  } catch { return undefined; }
}

/** Session `ref` began with this text. A start already kept for it stays: a session begins once. Never throws. */
export function recordStart(db: Db, key: SentKey, ref: string, standing: Standing, at: number): void {
  if (startOf(db, key, ref)) return;
  try {
    db.tx(() => {
      const kv = new KvRepo(db);
      const sections = Object.fromEntries(Object.entries(standing).map(([name, text]) => [name, hashOf(text)]));
      kv.set(START_NS, keyOf(key), { ref, sections }, at);
      const added = Object.values(standing).filter((text) => kv.insert(TEXT_NS, hashOf(text), text, at));
      if (added.length) db.run('DELETE FROM kv WHERE ns = ? AND NOT EXISTS (SELECT 1 FROM kv AS start WHERE start.ns = ? AND instr(start.value, kv.key) > 0)', [TEXT_NS, START_NS]);
    });
  } catch { /* without it the session hears no news until it begins anew */ }
}

/** The engine bound session `ref` in this turn: one the turn did not resume began with the turn's own text. */
export function recordBegin(db: Db, key: SentKey, turn: { session?: { ref: string }; prompt: Pick<PromptParts, 'stableSections'> }, ref: string, at: number): void {
  if (turn.session?.ref !== ref) recordStart(db, key, ref, standingOf(turn.prompt.stableSections ?? []), at);
}

/** "# How I work" → "How I work"; the section name when its first line is empty. */
const titleOf = (name: string, text: string): string => (text.split('\n', 1)[0] ?? '').replace(/^#+\s*/, '').trim().slice(0, 80) || name;

/** The changed parts of `current` against a session's `start` ('' when nothing reads differently). */
export function stableDelta(current: Standing, start: Standing): string {
  const parts: string[] = [];
  for (const name of new Set([...Object.keys(current), ...Object.keys(start)])) {
    const before = start[name] ?? '';
    const after = current[name] ?? '';
    const lines = before === after ? [] : changedLines(before, after);
    if (!lines.length) continue;
    const text = lines.join('\n');
    parts.push(`## ${titleOf(name, after || before)}\n${!after ? 'This part is not in my standing text any more.'
      : text.length <= CHANGED_MAX ? text : `More of this part changed than reads as lines, so it stands here whole as it reads now:\n${after}`}`);
  }
  return parts.length ? [STANDING_CHANGED, ...parts].join('\n\n') : '';
}

/** What a resumed session hears this turn: nothing when its start is unknown or it was `told` this very text already. */
export function standingNews(current: Standing, start: Standing | undefined, told: string | undefined): string {
  if (!start || standingHash(current) === (told ?? standingHash(start))) return '';
  return stableDelta(current, start) || (told && told !== standingHash(start) ? STANDING_BACK : '');
}
