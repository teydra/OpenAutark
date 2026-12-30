// The unsent line's words and files, and what a page from before 29.12.2026 knew of the one line it shared with the phone's bubble
// over the PC (shared/model/task-draft.ts): needed once more, to tell what of that line stands here, on the PC, or on both.
// Owns: these pure steps. Never: storage, a call or the field.

import type { Attachment } from '../../shared/model/chat.ts';
import { handover, type DraftBody, type DraftState, type TaskDraft } from '../../shared/model/task-draft.ts';

export type Body = DraftBody<Attachment>;

/** `said`: its text with the better words a recording got here since. `given`: this very line went out already. `cleared`: he
 *  deleted its words while the PC was away. */
export type Agreed = DraftState & { body: Body; said?: string; given?: 'new' | 'told'; cleared?: true };
/** A save without an answer; `said` as in the agreed state it becomes. */
export interface Sent { id: string; body: Body; said?: string }
/** What this device last agreed on with its PC and with the ones before it (`others`), and its saves without an answer. */
export interface OldShare { base: Agreed; others?: Agreed[]; sent: Sent[] }

export const EMPTY: Body = { text: '', attachments: [] };

export const sameFiles = (a: readonly Attachment[], b: readonly Attachment[]): boolean => a.length === b.length && a.every((file, at) => file.fileId === b[at]!.fileId);
export const same = (a: Body, b: Body): boolean => a.text === b.text && sameFiles(a.attachments, b.attachments);
export const blank = (body: Body): boolean => !body.text && !body.attachments.length;

export const idOfLine = ({ store, rev }: DraftState): string => `line-${store}-${rev}`;
/** The client id both sides give a line that goes out exactly as agreed, so the PC makes one task of the two; undefined for any other. */
export function agreedId(old: OldShare | undefined, line: Body): string | undefined {
  const base = old?.base;
  return base?.store && !base.given && !base.cleared && !blank(line) && same(line, base.body) ? idOfLine(base) : undefined;
}
export const isAgreedId = (id: string): boolean => id.startsWith('line-');
export const given = (old: OldShare): OldShare => ({ ...old, base: { ...old.base, given: 'told' } });

/** Whether there is still something the PC may have, too. */
export const owes = (old: OldShare): boolean => old.sent.length > 0 || [old.base, ...old.others ?? []].some((one) => !blank(one.body));

/** What becomes of the PC's line and of `mine`, once and for all (shared/model/task-draft.ts handover). A page never claims the
 *  PC's line as its own: unchanged words stay there, where every device finds them. */
export function shareEnds(old: OldShare, line: TaskDraft, mine: Body): ReturnType<typeof handover> {
  const own = old.sent.find((save) => save.id === line.save); // its answer got lost: both agreed on it after all
  const agreed: Agreed | undefined = own ? { store: line.store, rev: line.rev, body: own.body, ...(own.said === undefined ? {} : { said: own.said }) }
    : [old.base, ...old.others ?? []].find((one) => !!one.store && one.store === line.store);
  if (!agreed) return 'keep';
  // Better words of a recording are no reason to keep an older line beside a newer one, but the PC's copy lacks them.
  const text = agreed.rev < line.rev ? agreed.said ?? agreed.body.text : agreed.body.text;
  const changed = !!agreed.given || !!agreed.cleared || (mine.text !== agreed.body.text && mine.text !== text) || !sameFiles(mine.attachments, agreed.body.attachments);
  return handover(line, agreed, changed, false);
}

/** `said` after a recording's words `from` read `to` in the line. */
export function heardIn<T extends { body: Body; said?: string }>(state: T, from: string, to: string): T {
  const text = state.said ?? state.body.text;
  const at = from ? text.indexOf(from) : -1;
  return at < 0 ? state : { ...state, said: text.slice(0, at) + to + text.slice(at + from.length) };
}
