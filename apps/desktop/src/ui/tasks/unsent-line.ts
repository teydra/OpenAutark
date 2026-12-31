// What a task that no PC has yet looks like on this device: the line in the field, and one entry for each Give.
// Owns: these shapes, what counts as one, and the rows a refusal leaves. Never: storage, the field or sending (line-sync.ts).

import type { Attachment } from '../../shared/model/chat.ts';
import type { DraftBody, TaskDraft } from '../../shared/model/task-draft.ts';
import { choiceAfter, type PhraseChoice } from '../../shared/model/task-line.ts';
import type { TextMarks } from '../../shared/voice/marks.ts';
import { isLocalFile } from '../lib/local-files.ts';

export type LineBody = DraftBody<Attachment>;

/** One Give. Its id belongs to these words: every try has the same one, so the PC adds the task once. */
export interface PendingLine extends LineBody {
  id: string;
  at: number;
  /** It never goes by itself: a tap puts it back into the field. */
  refused?: true;
  /** Only from versions before 31.12.2026: on its way at least once; its words changed after it was given. */
  tried?: true;
  edited?: true;
  picked: string | null;
  dropped: string[];
  sound: { files: Attachment[]; marks?: TextMarks };
}

/** The field as this device keeps it. `slot`: its own place where two open pages wrote different lines. */
export interface KeptLine { key: 'line'; slot?: string; at: number; body: LineBody; picked?: string | null; dropped?: string[] }

const isFiles = (value: unknown): value is Attachment[] => Array.isArray(value) && value.every((file) => typeof file?.fileId === 'string');
const isBody = (value: unknown): value is LineBody => {
  const body = value as Partial<LineBody> | null | undefined;
  return !!body && typeof body.text === 'string' && isFiles(body.attachments);
};
export const isPending = (value: unknown): value is PendingLine => {
  const entry = value as Partial<PendingLine> | null;
  return typeof entry?.id === 'string' && typeof entry.at === 'number' && Array.isArray(entry.dropped) && isFiles(entry.sound?.files) && isBody(entry);
};
export const isKeptLine = (value: unknown): value is KeptLine => {
  const kept = value as Partial<KeptLine> | null;
  return !!kept && kept.key === 'line' && (kept.slot === undefined || typeof kept.slot === 'string') && isBody(kept.body)
    && (kept.dropped === undefined || Array.isArray(kept.dropped));
};

/** The id of a file's bytes on this device. An older version's chip can have a PC's id beside it. */
export function source(file: Attachment & { localId?: string }): string | undefined {
  if (isLocalFile(file.fileId)) return file.fileId;
  return file.localId && isLocalFile(file.localId) ? file.localId : undefined;
}

export const blank = (body: LineBody): boolean => !body.text && !body.attachments.length;
const fileOf = (file: Attachment) => source(file) ?? file.fileId;
export const same = (a: LineBody, b: LineBody): boolean => a.text === b.text && a.attachments.map(fileOf).join() === b.attachments.map(fileOf).join();
export const markOf = (body: LineBody, { picked, dropped }: PhraseChoice): string =>
  blank(body) ? '' : JSON.stringify([body.text, body.attachments.map(fileOf), picked, [...dropped]]);
export const choiceOf = (kept: Pick<KeptLine, 'picked' | 'dropped'>): PhraseChoice => ({ picked: kept.picked ?? null, dropped: new Set(kept.dropped) });

/** The row of the line that still stands on the PC, from when page and phone bubble shared one. */
export const idOfLine = ({ store, rev }: Pick<TaskDraft, 'store' | 'rev'>): string => `line-${store}-${rev}`;

/** What no task got, one row each; `keep`: the files go with the first. The ids follow from the entry: two open pages leave the same rows. */
export function refusedRows(entry: PendingLine, failed: readonly string[], keep: boolean, zone: string | undefined): PendingLine[] {
  const words = failed.filter((row) => row.trim());
  if (!words.length && keep && entry.attachments.length + entry.sound.files.length) words.push('');
  const choice = choiceOf(entry);
  return words.map((text, at) => {
    const whole = text === entry.text;
    const { picked, dropped } = whole ? choice : choiceAfter(entry.text, [text], choice, Date.now(), zone);
    const { files, marks } = keep && !at ? entry.sound : { files: [], marks: undefined };
    return {
      id: `${entry.id}/r${at}`, at: entry.at + at, refused: true, text, picked, dropped: [...dropped],
      attachments: keep && !at ? entry.attachments : [], sound: { files, ...(whole && marks ? { marks } : {}) },
    };
  });
}
