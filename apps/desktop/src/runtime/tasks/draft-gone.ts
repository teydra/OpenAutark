// What left the owner's unsent task line on this PC, sent or deleted. A company's line stands on each of its PCs, and a page or
// phone that never heard of the deletion carries the old words over from another one: on 28.12.2026 a line deleted the evening
// before stood in the Tasks field again. A save says when it brings such words along (SaveTaskDraft.carried); what is named here
// is taken out before the write; the saver gets the corrected line back.
// Owns: that memory ('ui'/'taskDraftGone': fingerprints of rows and file ids, no words) and what of a line is in it.
// Never: the line's own row (draft.ts), or a word somebody wrote just now: the same words written anew are new.

import { createHash } from 'node:crypto';
import type { Attachment } from '../../shared/model/chat.ts';
import type { DraftBody } from '../../shared/model/task-draft.ts';
import type { RuntimeServices } from '../contracts.ts';
import { KvRepo } from '../store/kv.ts';

const ROW = { ns: 'ui', key: 'taskDraftGone' } as const;
/** The newest are kept, each a fingerprint or a file id. */
const KEPT = 1_000;

type Body = DraftBody<Attachment>;
type Db = Pick<RuntimeServices, 'db' | 'clock'>;

const rowsOf = (text: string): string[] => text.split('\n').map((row) => row.trim()).filter(Boolean);
const keyOf = (row: string): string => createHash('sha256').update(row).digest('hex').slice(0, 20);
const read = (s: Db): string[] => new KvRepo(s.db).get<string[]>(ROW.ns, ROW.key) ?? [];

/** One row reads on as the other: he is still writing it, so nothing left. */
function sameRow(a: string, b: string): boolean {
  const short = Math.min(a.length, b.length);
  let start = 0, end = 0;
  while (start < short && a[start] === b[start]) start++;
  while (end < short - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return (start + end) * 2 >= short;
}

/** Remembers what `before` had and `after` has no more. */
export function rememberGone(s: Db, before: Body, after: Body): void {
  const prior = new Set(rowsOf(before.text));
  const left = new Set(rowsOf(after.text));
  const added = [...left].filter((row) => !prior.has(row));
  const gone = [
    ...[...prior].filter((row) => !left.has(row) && !added.some((other) => sameRow(row, other))).map(keyOf),
    ...before.attachments.map((file) => file.fileId).filter((id) => !after.attachments.some((file) => file.fileId === id)),
  ];
  if (!gone.length) return;
  new KvRepo(s.db).set(ROW.ns, ROW.key, [...gone, ...read(s).filter((key) => !gone.includes(key))].slice(0, KEPT), s.clock.now());
}

/** `line` without what left it before; undefined: it brings nothing back. `now`: what stands there already is no news. */
export function withoutGone(s: Db, line: Body, now: Body, carried: string[]): Body | undefined {
  const keys = new Set(carried);
  const gone = new Set(read(s));
  const here = new Set([...rowsOf(now.text).map(keyOf), ...now.attachments.map((file) => file.fileId)]);
  const back = (key: string) => gone.has(key) && !here.has(key);
  const rows = line.text.split('\n');
  const text = rows.filter((row, i) => !keys.has('r:' + i) || !row.trim() || !back(keyOf(row.trim())));
  const attachments = line.attachments.filter((file) => !keys.has('f:' + file.fileId) || !back(file.fileId));
  if (text.length === rows.length && attachments.length === line.attachments.length) return undefined;
  return { text: text.some((row) => row.trim()) ? text.join('\n') : '', attachments };
}
