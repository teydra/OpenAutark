// This device keeps a draft without picked files under 'draft-row-v2:<pairing>:<ref>' until the PC
// answers, or for good (a member's only copy). Two windows share these rows but not fields. So every save has a
// revision, and a window removes or empties only what it knows: its own saves, the row its field came from, and what the PC held
// when it asked. Which save the PC took last stays as 'draft-answered:<row>' (its revision and time, no words). Between two texts
// the later write wins.
// Owns: these rows, and which of them a page may empty or remove. Never: the fields, or what goes to a PC (draft.ts).

import type { Attachment } from '../../../shared/model/chat.ts';
import { newId } from '../../../shared/ids.ts';
import { serialQueue } from '../../../shared/serial.ts';
import { idbChange } from '../../pwa/idb.ts';
import { pageStorage } from '../../lib/outbox.ts';

/** What of a draft is saved. */
interface SavedPart { text: string; attachments: Attachment[]; secrets?: string[] }

/** A saved draft as this device keeps it: the owner's until the PC answers, a member's for good. */
export interface DraftSave extends SavedPart {
  conversationId: string;
  chatRef: string;
  at: number;
  /** Which save this is, across windows; rows of older versions have none. */
  rev?: string;
  /** Draft.returnedIds: kept here, never sent. */
  returnedIds?: string[];
}
export const isSave = (value: unknown): value is DraftSave => {
  const save = value as Partial<DraftSave> | null | undefined;
  return typeof save?.chatRef === 'string' && !!save.chatRef && typeof save.conversationId === 'string' && typeof save.text === 'string' && Array.isArray(save.attachments)
    && save.attachments.every((file) => typeof file?.fileId === 'string') && typeof save.rev === 'string' && typeof save.at === 'number';
};

/** Nothing in it to send: no words, files or secrets (a picked reply or level alone is nothing). */
export const isBlank = (draft: SavedPart): boolean => !draft.text.trim() && !draft.attachments.length && !draft.secrets?.length;

export const savedPart = (draft: SavedPart): SavedPart => ({ text: draft.text, attachments: draft.attachments, ...(draft.secrets?.length ? { secrets: draft.secrets } : {}) });

/** What this page knew of a chat's saved draft when its field was first changed here: all the PC held at `asOf`, and the row it came from. */
export interface Seen { asOf: number; rev?: string }

/** One person's rows, and what this page knows of them. */
interface RowScope { prefix: string; asOf: number; seen: Map<string, Seen> }

/** The save the PC took last from this device, in place of its row. */
interface Answered { rev: string; at: number }
const isAnswered = (value: unknown): value is Answered => typeof (value as Answered | undefined)?.rev === 'string';

const rowKey = (scope: RowScope, ref: string) => scope.prefix + encodeURIComponent(ref);
const answeredKey = (scope: RowScope, ref: string) => 'draft-answered:' + rowKey(scope, ref);
const revOf = (save: DraftSave): string => save.rev ?? `at:${save.at}`;

/** One page wrote both saves, `rev` first: whoever knows the later one knows what became of the earlier. */
export function wasBefore(rev: string | undefined, later: string | undefined): boolean {
  const [page, count] = rev?.split('/') ?? [], [laterPage, laterCount] = later?.split('/') ?? [];
  return !!count && page === laterPage && Number(count) < Number(laterCount);
}

/** Reads rows, then writes (undefined: deletes) or declines, with no other window in between. A test's map has no transactions. */
async function change(keys: string[], choose: (rows: unknown[]) => Array<[string, unknown]> | undefined): Promise<void> {
  if (typeof globalThis.indexedDB?.open === 'function') return void await idbChange(keys, choose);
  if (!pageStorage) return;
  const rows: unknown[] = [];
  for (const key of keys) rows.push(await pageStorage.get(key));
  for (const [key, value] of choose(rows) ?? []) await (value === undefined ? pageStorage.remove(key) : pageStorage.set(key, value));
}

/** One page's hand on the rows; each window has its own. */
export function draftRows() {
  const page = newId('req') + '/';
  let count = 0;
  /** This page's writes, one after another. */
  const inLine = serialQueue();
  /** Saves this device's storage took: only of these a missing or foreign row says that another window went on. */
  const stored = new WeakSet<DraftSave>();

  /** Whether this page may empty or remove what is saved. Otherwise it is newer than the page's field: another window wrote it. */
  function knows(seen: Seen | undefined, row: DraftSave | undefined, answered: Answered | undefined): boolean {
    const mine = (rev: string) => rev.startsWith(page) || rev === seen?.rev || wasBefore(rev, seen?.rev);
    if (row) return mine(revOf(row));
    return !answered || mine(answered.rev) || answered.at < (seen?.asOf ?? 0);
  }

  return {
    saveOf: (conversationId: string, chatRef: string, draft: SavedPart & { returnedIds?: string[] }): DraftSave => ({
      conversationId, chatRef, at: Date.now(), rev: page + ++count, ...savedPart(draft), ...(draft.returnedIds?.length ? { returnedIds: draft.returnedIds } : {}),
    }),

    /** The rows an earlier page left, oldest first. Not in line: a slow read holds no save back. */
    async left(scope: RowScope): Promise<DraftSave[]> {
      const rows = await pageStorage?.values(scope.prefix).catch(() => []) ?? [];
      return rows.filter(isSave).sort((a, b) => a.at - b.at);
    },

    /** This row is the chat's field on this page now. */
    restored(scope: RowScope, save: DraftSave): void {
      stored.add(save);
      scope.seen.set(save.chatRef, { asOf: scope.asOf, rev: revOf(save) });
    },

    /**
     * Keeps a save on this device. An emptied field empties only a draft this page knows: 'newer' leaves another window's words and
     * files where they are, here and on the PC. 'failed': the storage refused.
     */
    async store(scope: RowScope, save: DraftSave): Promise<'kept' | 'newer' | 'failed'> {
      if (!pageStorage) return 'kept';
      const kv = pageStorage, id = save.chatRef, key = rowKey(scope, id), seen = scope.seen.get(id);
      let newer = false;
      try {
        await inLine(() => !isBlank(save) ? kv.set(key, save) : change([key, answeredKey(scope, id)], ([row, answered]) => {
          const there = isSave(row) ? row : undefined;
          if (row !== undefined && there?.chatRef !== id) { newer = true; return undefined; }
          newer = !(there && isBlank(there)) && !knows(seen, there, isAnswered(answered) ? answered : undefined);
          return newer ? undefined : [[key, save]];
        }));
      } catch {
        return 'failed';
      }
      if (newer) return 'newer';
      stored.add(save);
      return 'kept';
    },

    /** The PC answered: the row goes, unless this page (`pending`) or another window wrote a newer one meanwhile. */
    async settle(scope: RowScope, save: DraftSave, confirmed: boolean, pending: () => boolean): Promise<void> {
      if (!pageStorage) return;
      const id = save.chatRef, key = rowKey(scope, id), mark = answeredKey(scope, id);
      const remove = (answered: boolean) => inLine(() => change([key, mark], ([row, last]) => {
        const seen = scope.seen.get(id);
        if (pending() || row !== undefined && (!isSave(row) || row.chatRef !== id || wasBefore(save.rev, row.rev) || !knows(seen, row, undefined))) return undefined;
        // This answer may be a late one: a draft the PC took from another window since this save was written is the newer, and stays unknown here.
        const passed = isAnswered(last) && last.at >= save.at && !knows(seen, undefined, last);
        return [[key, undefined], ...(answered && !passed ? [[mark, { rev: revOf(save), at: Date.now() } satisfies Answered] as [string, unknown]] : [])];
      }));
      // A full storage may refuse even the mark; the row must go all the same, or it would come back as the field.
      await remove(confirmed).catch(() => remove(false)).catch(() => undefined);
    },

    /** While this save waited for a connection, another window kept or delivered a newer draft of the chat. */
    async overtaken(scope: RowScope, save: DraftSave): Promise<boolean> {
      if (!pageStorage || !stored.has(save)) return false;
      try {
        const id = save.chatRef;
        const row = await pageStorage.get(rowKey(scope, id)), answered = await pageStorage.get(answeredKey(scope, id));
        if (row !== undefined && (!isSave(row) || row.chatRef !== id || wasBefore(save.rev, row.rev))) return true;
        return !knows(scope.seen.get(id), isSave(row) ? row : undefined, isAnswered(answered) ? answered : undefined);
      } catch {
        return false;
      }
    },
  };
}
