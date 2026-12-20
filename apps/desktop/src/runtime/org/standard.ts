// "# How I work" and the SYSTEM.md a new agent starts with (19.12.2026). How an agent works is Autark's own text in six shipped
// files under one heading (context/templates.ts HOW_FILES); the prompt reads it at every build, so a new one reaches every
// agent with its next turn and no file here repeats it. What a company wants differently stands on its company page. SYSTEM.md
// is the agent's own: name, role, one line for who leads or does not, its job (resources/prompts/system.md, filled in by
// org/hire.ts). Texts written before: an own "# How I work" on top of a SYSTEM.md and a company's own prompts/standard.md
// still stand in place of the six areas, until whoever wrote them takes them back (context/prompt-updates.ts asks once).
// Files from before round Schlank (every SYSTEM.md carried the standard as a last HTML comment "<!-- Autark standard: … -->"):
// the prompt never shows a comment, and the next write of the text drops the comment block (withoutOldStandard) – there
// is no separate migration. A text that holds nothing but that comment is no text: nothing writes it, so a file holding
// only a comment can never become the newer one for the file sync and replace the real text on a linked PC.
// With the Beta switch on (agents/chat-tool.ts) the text in force says chat.send where it said <chat> block, an own copy
// included: the shipped line prompts/chat-tool.md takes that line's place, so the six areas stay without any placeholder.
// Owns: the name of the old whole text, the kind and mode values an own copy of it renders with, the "# How I work" in force, its Beta line, dropping the old comment.
// Never: reads or writes SYSTEM.md, wakes an agent or compares texts.

import type { AgentKind } from '../../shared/model/agent-kind.ts';
import type { SecurityMode } from '../../shared/model/security-settings.ts';
import type { PromptTemplates } from '../context/templates.ts';
import { ownHowIWork } from './system-parts.ts';

/** Who leads and who does not – the one thing a SYSTEM.md template differs by. */
export type StandardKind = AgentKind;
/** "# How I work" as one text: a company's own copy from before, else the shipped areas joined (context/templates.ts). */
export const STANDARD = 'standard' as const;
/** The SYSTEM.md a hire starts with. */
export const SYSTEM_TEMPLATE = 'system' as const;

/** {{leads}} for an agent who leads; {{trust}} / {{secure}} by the mode, which an own copy from before may still ask for. */
export function standardValues(kind: StandardKind, mode: SecurityMode = 'trust'): Record<'leads' | 'trust' | 'secure', string> {
  return { leads: kind === 'manager' ? 'yes' : '', trust: mode === 'trust' ? 'yes' : '', secure: mode === 'secure' ? 'yes' : '' };
}

/** The area only an agent who leads gets, after the six: one standing text for workers, one for managers. */
export const LEADING = 'work-leading' as const;
/** The Beta switch's line for chat.send (agents/chat-tool.ts, CEO 20.12.2026). */
export const CHAT_TOOL_LINE = 'chat-tool' as const;

/** The line of "# How I work" that sends by <chat> block – work-talking.md's, or its copy in an own text. */
const BLOCK_LINE = /^A line reaches someone only as a `<chat[^\n]*$/m;

/**
 * On Beta, a "# How I work" – Autark's, a company's copy from before or an agent's own – with its <chat> block line replaced
 * by the shipped chat-tool.md, so that no text in force still sends by block; unchanged without such a line or that text.
 */
export function withChatTool(prompts: Partial<Pick<PromptTemplates, 'standardText'>>, how: string): string {
  const line = BLOCK_LINE.test(how) ? prompts.standardText?.(CHAT_TOOL_LINE).trim() ?? '' : '';
  return line ? how.replace(BLOCK_LINE, () => line) : how;
}

/**
 * The "# How I work" in force for `kind` and `mode`, an own copy rendered with `values` ('' when none is installed). One who
 * leads gets the shipped "## Leading" after the shipped areas; a company's own copy from before stands as it is. On Beta
 * (`chatTool`) its block line says chat.send (withChatTool).
 */
export function standardHow(prompts: Pick<PromptTemplates, 'renderText'> & Partial<Pick<PromptTemplates, 'resolve' | 'standardText'>>, kind: StandardKind, values: Readonly<Record<string, string>>, mode: SecurityMode = 'trust', chatTool = false): string {
  const rendered = ownHowIWork(prompts.renderText(STANDARD, { ...values, ...standardValues(kind, mode) })).how;
  const how = chatTool ? withChatTool(prompts, rendered) : rendered;
  if (!how || kind !== 'manager' || !prompts.resolve || !prompts.standardText || prompts.resolve(STANDARD).level !== 'standard') return how;
  const leading = prompts.standardText(LEADING).trim();
  return leading ? `${how}\n\n${leading}` : how;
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
