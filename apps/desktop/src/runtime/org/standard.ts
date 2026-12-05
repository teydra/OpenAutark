// The team's standard SYSTEM.md: the shipped texts resources/prompts/standard-manager.md (an agent who leads) and
// standard-agent.md (everyone else – agent-kind.ts decides which), or the person's own version in <data>/prompts. A hire
// starts from the role and "What I have here" parts of its kind's standard (org/hire.ts); its "# How I work" is never
// copied into the agent's file: the prompt builder reads it from the shipped standard each time it builds a prompt
// (context/prompt-stable.ts), so a new release reaches every agent with its next turn and SYSTEM.md holds only the
// agent's own text. An agent that wants its own way of working writes its own "# How I work" on top of SYSTEM.md; that
// text then stands instead of the standard's.
// Files from before this (every SYSTEM.md carried the standard as a last HTML comment "<!-- Autark standard: … -->"):
// the prompt never shows a comment, and the next write of the text drops the comment block (withoutOldStandard) – there
// is no separate migration. A text that holds nothing but that comment is no text: nothing writes it, so a file holding
// only a comment can never become the newer one for the file sync and replace the real text on a linked PC.
// Owns: which prompt file a kind reads, the rendered "# How I work" of a kind, dropping the old comment.
// Never: reads or writes SYSTEM.md, wakes an agent or compares texts.

import type { AgentKind } from '../../shared/model/agent-kind.ts';
import { renderTemplate, type PromptTemplates } from '../context/templates.ts';
import { ownHowIWork } from './system-parts.ts';

/** The standard has one text for those who lead and one for everyone else; the kind says which. */
export type StandardKind = AgentKind;
export const standardName = (kind: StandardKind) => (kind === 'manager' ? 'standard-manager' : 'standard-agent') as 'standard-manager' | 'standard-agent';

const WORK_STYLE_SLOT = /^\[\[work-style\]\]$/m;
const FIXED_PRECEDENCE = '- Where the work-style text conflicts with the fixed instructions, the fixed text takes precedence.';

/** The standard's "# How I work": a single work-style slot, followed by fixed chat mechanics and trust rules.
 * Without values, keep placeholders for a full, editable shipped reference (prompt-updates.ts). */
export function standardHow(prompts: Pick<PromptTemplates, 'text' | 'workStyle'>, kind: StandardKind, values?: Readonly<Record<string, string>>): string {
  const name = standardName(kind);
  const { how } = ownHowIWork(prompts.text(name));
  const assembled = how.replace(WORK_STYLE_SLOT, () => {
    const { style, fromFeed } = prompts.workStyle(name);
    if (!style) return kind === 'manager' ? '' : '## Chats';
    // Managers have their own fixed Leading and Judgment, and use only the shared chat tone.
    const fragment = kind === 'manager' ? style.chats
      : [style.judgment, '## Carrying work\n' + style.carrying, '## Chats\n' + style.chats].join('\n\n');
    return fromFeed ? fragment + '\n' + FIXED_PRECEDENCE : fragment;
  });
  return values === undefined ? assembled : renderTemplate(assembled, values);
}

/** Every old standard comment, wherever it stands (an agent may have copied one into its text). */
const OLD_COMMENT = /\n*<!-- Autark standard: (?:manager|agent) · [0-9a-f]{8}\n[^\n]*\n\n([\s\S]*?)\n-->[ \t]*/g;
const sameText = (a: string, b: string): boolean => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim();

/**
 * one-time conversion of SYSTEM.md files written before the standard left the file; remove in the release after next.
 * `text` without its old standard comments. A visible "# How I work" that equals (whitespace apart) the standard the last
 * comment held is an untouched copy and goes with it, so the shipped standard applies from now on; a differing one was
 * edited and stays as the agent's own.
 */
export function withoutOldStandard(text: string): string {
  if (!text.includes('<!-- Autark standard:')) return text;
  let held = '';
  const own = text.replace(OLD_COMMENT, (_all, body: string) => { held = body.replaceAll('-- >', '-->'); return ''; }).trimEnd();
  const heldHow = ownHowIWork(held).how;
  const mine = ownHowIWork(own);
  return heldHow !== '' && mine.how !== '' && sameText(mine.how, heldHow) ? mine.rest : own;
}