// Autark's own live text (EngineTurnInput.system.live.own, and system.standing) as a system message behind the chat
// instead of words in the user's name (owner, 25.12.2026). Claude Code takes no line with role "system" on stdin, but
// what a UserPromptSubmit hook answers as additionalContext it puts as `system` right after the new user message, and it
// stays there on --resume (lab 25.12.2026, CLI 2.1.358). The hook is registered in the turn's one `initialize`
// (turn-hooks.ts) and asked back as a `hook_callback`.
// Measured there too: above 10,000 characters of one callback the model gets a 2 KB preview, so the text goes in pieces
// (content.ts ownPieces), one callback each. All of them land in the one system message, each behind a blank line and the CLI's
// own words "UserPromptSubmit hook additional context: ", so a piece must read well by itself. A line steered into the running
// turn asks again, so each piece is given once per turn.
// Owns: the pieces and the answers to their callbacks. Never: decides which text is Autark's own (agents/volatile-delta.ts).

import { isRecord } from '../shared.ts';

const HOOK = 'live_';
/** Characters one callback gives at most; the CLI's own limit is 10,000. */
export const PIECE_CHARS = 9_000;

/**
 * `text` in pieces of at most `max` characters, each as many whole sections as fit (a blank line ends one), so a table keeps its
 * heading and its columns' names. Only a section too long by itself is cut, after a line, and a line too long by itself between two
 * characters. The line breaks at a cut are left out; nothing else is.
 */
export function livePieces(text: string, max = PIECE_CHARS): string[] {
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > max) {
    const cut = [rest.lastIndexOf('\n\n', max), rest.lastIndexOf('\n', max)].find((at) => at > 0);
    let at = cut ?? max;
    if (/[\uD800-\uDBFF]/.test(rest.charAt(at - 1))) at--; // never between the two halves of one character
    pieces.push(rest.slice(0, at));
    rest = rest.slice(at).replace(/^\n+/, '');
  }
  return rest ? [...pieces, rest] : pieces;
}

/** One turn's live text on its way through the CLI's callbacks. */
export class LiveHook {
  private readonly given = new Set<number>();
  private readonly pieces: readonly string[];

  constructor(pieces: readonly string[]) { this.pieces = pieces; }

  /** Only the pieces handed to the CLI, in callback order. The provider's message and its role are not known here. */
  get answers(): string[] { return Array.from(this.given, (at) => this.pieces[at]!); }

  /** The hook's entry for `initialize`: one callback per piece, in order. */
  matchers(): Array<{ hookCallbackIds: string[] }> {
    return this.pieces.length ? [{ hookCallbackIds: this.pieces.map((_, i) => `${HOOK}${i}`) }] : [];
  }

  /** Whether the CLI asked for every piece: what it never asked for, the model never got. */
  get whole(): boolean { return this.given.size === this.pieces.length; }

  /** Only the first prompt gets live text. A later callback (a steered line) cannot make up for a missed piece. */
  answer(message: unknown, beforeRequest = true): string | undefined {
    if (!isRecord(message) || message.type !== 'control_request' || !isRecord(message.request)) return undefined;
    const { subtype, callback_id: id } = message.request;
    if (subtype !== 'hook_callback' || typeof id !== 'string' || !id.startsWith(HOOK)) return undefined;
    const at = Number(id.slice(HOOK.length));
    const piece = !beforeRequest || this.given.has(at) ? undefined : this.pieces[at];
    if (piece !== undefined) this.given.add(at);
    const response = piece === undefined ? {} : { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: piece } };
    return `${JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id: message.request_id, response } })}\n`;
  }
}
