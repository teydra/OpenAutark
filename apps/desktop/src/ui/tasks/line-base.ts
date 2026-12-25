// What this side and a PC last agreed the one unsent line is, and what follows from it: which state a PC's line is merged
// from (another PC has its own line, so the last state of a few of them is remembered), and the client id of a line that goes
// out exactly as agreed – the bubble sends the same words under the same id, so the PC makes one task of the two.
// Owns: these pure steps. Never: storage, a call, the field, or the merge itself (shared/model/task-draft.ts).

import type { Attachment } from '../../shared/model/chat.ts';
import { mergeDraft, type DraftBody, type DraftState, type MergedDraft, type TaskDraft } from '../../shared/model/task-draft.ts';

export type Body = DraftBody<Attachment>;

/** `said`: its text with the better words a recording got here since. `given`: this very line went out already ('new': the
 *  bubble has not heard of it), so the same words written again are another task. */
export type Agreed = DraftState & { body: Body; said?: string; given?: 'new' | 'told' };

export const EMPTY: Body = { text: '', attachments: [] };
export const NOTHING: Agreed = { store: '', rev: 0, body: EMPTY };
/** PCs whose last line is remembered, the current one with them. */
const STORES_MAX = 4;

export const sameFiles = (a: readonly Attachment[], b: readonly Attachment[]): boolean => a.length === b.length && a.every((file, at) => file.fileId === b[at]!.fileId);
export const same = (a: Body, b: Body): boolean => a.text === b.text && sameFiles(a.attachments, b.attachments);
export const blank = (body: Body): boolean => !body.text && !body.attachments.length;
export const sameState = (a: DraftState, b: DraftState): boolean => !!a.store && a.store === b.store && a.rev === b.rev;

/** The other PCs' last lines once `next` is the current one, newest first. */
export function remember(others: readonly Agreed[], before: Agreed, next: DraftState): Agreed[] {
  const known = before.store ? [before, ...others.filter((one) => one.store !== before.store)] : [...others];
  return known.filter((one) => one.store !== next.store).slice(0, STORES_MAX - 1);
}

/** What was last agreed with the PC of this line. One it does not know any more (its data was put back) is no base. */
export function baseFor(theirs: DraftState, base: Agreed, others: readonly Agreed[]): Agreed {
  return [base, ...others].find((one) => one.store === theirs.store && theirs.rev >= one.rev) ?? NOTHING;
}

/** The line from both sides. After its agreed words went out, what stands here is new and what they add to those words is, too. */
export function mergeFrom(base: Agreed, mine: Body, theirs: Body): MergedDraft<Attachment> {
  if (base.given) return mergeDraft(EMPTY, mine, mergeDraft(base.body, EMPTY, theirs));
  return mergeDraft({ ...base.body, ...(base.said === undefined ? {} : { said: base.said }) }, mine, theirs);
}

/** The last resort where an entry of its own could not be kept: its rows stand under the line. */
export const underneath = ({ text, attachments, apart }: MergedDraft<Attachment>): Body => apart
  ? { text: [text, apart.text].filter(Boolean).join('\n'), attachments: [...attachments, ...apart.attachments] } : { text, attachments };

export const idOfLine = ({ store, rev }: DraftState): string => `line-${store}-${rev}`;
/** The client id both sides give a line that goes out exactly as agreed; undefined for any other line. */
export function agreedId(base: Agreed, line: Body): string | undefined {
  return base.store && !base.given && !blank(line) && same(line, base.body) ? idOfLine(base) : undefined;
}
export const isAgreedId = (id: string): boolean => id.startsWith('line-');

/** `said` after a recording's words `from` read `to` in the line. */
export function heardIn<T extends { body: Body; said?: string }>(state: T, from: string, to: string): T {
  const text = state.said ?? state.body.text;
  const at = from ? text.indexOf(from) : -1;
  return at < 0 ? state : { ...state, said: text.slice(0, at) + to + text.slice(at + from.length) };
}

export const bodyOf = (theirs: TaskDraft): Body => ({ text: theirs.text, attachments: theirs.attachments });
