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
// How a line reaches someone is the app's rule, not a matter of style: the text in force, an own copy included, always carries
// the line that is true now (withDelivery) – work-talking.md's <chat> block, or chat-tool.md's chat.send with the Beta switch on.
// Owns: the name of the old whole text, the kind and mode values an own copy of it renders with, the "# How I work" in force, its delivery line, dropping the old comment.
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

/** The area whose line says how a line reaches someone without Beta: by <chat> block. */
const TALKING = 'work-talking' as const;
/** The line of "# How I work" that says how a line reaches someone, in every wording Autark shipped (some as a bullet). */
const DELIVERY = /^(?:- )?(?:A line reaches someone only (?:as a `<chat|through chat\.send)|A line reaches a chat as `<chat|(?:One mind across all my chats\. )?A line to someone exists only as a `<chat>`|I address a chat with a `<chat>` block)/;
/** The bullet that stood beside it for a while: an answer someone waits for goes out as a block. */
const ANSWER_BY_BLOCK = /^- When whoever wrote to me (?:would )?probably wants? an answer, I send it [^\n]*`<chat>` block/;
/** What the long wordings also held, about files and the pane: it stays, as a bullet of its own. */
const SHOWN_IN_PANE = /\bWhat [^.\n]{1,80} should see I open\b.*$/;

/** Whether a delivery line is true today: chat.send on Beta, else the block; the text around either is never posted. */
const delivers = (line: string, chatTool: boolean): boolean => (chatTool ? line.includes('chat.send') && !line.includes('<chat') : line.includes('<chat') && !/closing words/i.test(line));

/**
 * "# How I work" – Autark's, a company's copy from before or an agent's own – with the delivery line that is true now
 * (1.9.11: old copies still promised that closing words answer the person, so answers stayed in the run log). A true line
 * stays as its owner wrote it, an outdated one gives its place to the shipped one, a text without any gets it at its end.
 * Everything else stays; without the shipped line the whole text does.
 */
export function withDelivery(prompts: Partial<Pick<PromptTemplates, 'standardText'>>, how: string, chatTool: boolean): string {
  const shipped = (prompts.standardText?.(chatTool ? CHAT_TOOL_LINE : TALKING) ?? '').split('\n').find((line) => DELIVERY.test(line) && delivers(line, chatTool))?.trim();
  if (!how.trim() || !shipped) return how;
  const lines = how.split('\n');
  const isTrue = lines.some((line) => DELIVERY.test(line) && delivers(line, chatTool));
  let placed = isTrue;
  const kept = lines.flatMap((line) => {
    if (ANSWER_BY_BLOCK.test(line)) return chatTool || !isTrue ? [] : [line];
    if (!DELIVERY.test(line) || delivers(line, chatTool)) return [line];
    const pane = SHOWN_IN_PANE.exec(line)?.[0];
    const own = placed ? [] : [`${line.startsWith('- ') ? '- ' : ''}${shipped}`];
    placed = true;
    return pane ? [...own, `- ${pane}`] : own;
  });
  return placed ? kept.join('\n') : `${kept.join('\n').trimEnd()}\n\n${shipped}`;
}

/**
 * The "# How I work" in force for `kind` and `mode`, an own copy rendered with `values` ('' when none is installed). One who
 * leads gets the shipped "## Leading" after the shipped areas; a company's own copy from before stands without it. Its delivery
 * line is the one true now, chat.send on Beta (`chatTool`; withDelivery).
 */
export function standardHow(prompts: Pick<PromptTemplates, 'renderText'> & Partial<Pick<PromptTemplates, 'resolve' | 'standardText'>>, kind: StandardKind, values: Readonly<Record<string, string>>, mode: SecurityMode = 'trust', chatTool = false): string {
  const how = withDelivery(prompts, ownHowIWork(prompts.renderText(STANDARD, { ...values, ...standardValues(kind, mode) })).how, chatTool);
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
