// The team's standard SYSTEM.md (KI-Texte 02.12.2026: one text for every agent, owner: "ein Systemprompt … der für die
// meisten User am passendsten ist"): resources/prompts/standard.md – or a newer copy from the feed, or the company's own
// version in <data>/prompts/standard.md (context/templates.ts) – with parts only for those who lead ({{#leads}}…{{/leads}},
// agent-kind.ts decides) and parts that differ by this PC's security mode ({{#trust}}…{{/trust}}, {{#secure}}…{{/secure}}),
// so an improvement is made once and both kinds and both modes read it. A hire starts from the role and "What I have
// here" parts (org/hire.ts); its "# How I work" is never copied into the agent's file: the prompt builder reads it at every
// build (context/prompt-stable.ts), so a new standard reaches every agent with its next turn and SYSTEM.md holds only the
// agent's own text. An agent that wants its own way of working writes its own "# How I work" on top of SYSTEM.md; that
// text then stands instead of the standard's.
// Files from before round Schlank (every SYSTEM.md carried the standard as a last HTML comment "<!-- Autark standard: … -->"):
// the prompt never shows a comment, and the next write of the text drops the comment block (withoutOldStandard) – there
// is no separate migration. A text that holds nothing but that comment is no text: nothing writes it, so a file holding
// only a comment can never become the newer one for the file sync and replace the real text on a linked PC.
// Owns: the standard's name, the kind and mode values it renders with, the rendered "# How I work", dropping the old comment.
// Never: reads or writes SYSTEM.md, wakes an agent or compares texts.

import type { AgentKind } from '../../shared/model/agent-kind.ts';
import type { SecurityMode } from '../../shared/model/security-settings.ts';
import type { PromptTemplates } from '../context/templates.ts';
import { ownHowIWork } from './system-parts.ts';

/** The standard has one text; the kind and the mode choose its parts. */
export type StandardKind = AgentKind;
export const STANDARD = 'standard' as const;

/** The values that choose the standard's parts: {{leads}} for an agent who leads, {{trust}} / {{secure}} by the mode, {{lean}} for a model on this PC (3.4.77a, context/lean.ts). */
export function standardValues(kind: StandardKind, mode: SecurityMode = 'trust', lean = false): Record<'leads' | 'trust' | 'secure' | 'lean', string> {
  return { leads: kind === 'manager' ? 'yes' : '', trust: mode === 'trust' ? 'yes' : '', secure: mode === 'secure' ? 'yes' : '', lean: lean ? 'yes' : '' };
}

/** The standard's "# How I work" for `kind` and `mode`, rendered with `values` ('' when no standard is installed); `lean`: without its {{^lean}} parts. */
export function standardHow(prompts: Pick<PromptTemplates, 'renderText'>, kind: StandardKind, values: Readonly<Record<string, string>>, mode: SecurityMode = 'trust', lean = false): string {
  return ownHowIWork(prompts.renderText(STANDARD, { ...values, ...standardValues(kind, mode, lean) })).how;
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
