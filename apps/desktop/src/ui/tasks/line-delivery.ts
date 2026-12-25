// A file-bearing Give has its own durable record. It owns exactly the snapshot given,
// not whatever the person types while it waits. The client id belongs to the snapshot, not to an attempt.
// Owns: upload before Give, what of a line this device can keep, one held entry per row no task got. Never: storage or retry timing.

import type { Attachment } from '../../shared/model/chat.ts';
import { isMine } from '../../shared/model/person-lists.ts';
import type { DraftBody } from '../../shared/model/task-draft.ts';
import { choiceAfter, linesOf } from '../../shared/model/task-line.ts';
import type { TextMarks } from '../../shared/voice/marks.ts';
import { UploadRefused } from '../lib/files.ts';
import { isLocalFile, saveLocalFile, uploadLocalFile } from '../lib/local-files.ts';
import { RpcError } from '../lib/rpc.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { dropLineTakes } from './line-takes.ts';
import { postLine, refusedForGood } from './page-actions.ts';

export interface PendingLine extends DraftBody<Attachment> {
  at: number;
  id: string;
  /** It could not go out, or was put aside: it waits for the person's Send. */
  refused?: true;
  /** It was on its way at least once and the answer is unknown: only the same words may go again. */
  tried?: true;
  /** The person changed its words here. */
  edited?: true;
  picked: string | null;
  dropped: string[];
  sound: { files: Attachment[]; marks?: TextMarks };
}

/** A draft chip with a PC id still has its local bytes until given or removed. Another connection may lead to another PC. */
export function source(file: Attachment & { localId?: string }): string | undefined {
  if (isLocalFile(file.fileId)) return file.fileId;
  return file.localId && isLocalFile(file.localId) ? file.localId : undefined;
}

/** The line as this device can keep it. A file it can't store is left out (one the PC has too stays as the PC's), so the words are kept all the same. */
export async function storable(body: DraftBody<Attachment>): Promise<{ held: DraftBody<Attachment>; lost: boolean }> {
  const attachments: Attachment[] = [];
  let lost = false;
  for (const file of body.attachments) {
    const localId = source(file);
    try {
      if (localId) await saveLocalFile(localId);
      attachments.push(file);
    } catch (error) {
      // Lost is only what lies nowhere else; an unreadable one leaves the field with its own note.
      lost ||= localId === file.fileId && !(error instanceof UploadRefused);
      const { localId: _gone, ...onPc } = file as Attachment & { localId?: string };
      if (localId !== file.fileId) attachments.push(onPc);
    }
  }
  return { held: { ...body, attachments }, lost };
}

export async function uploaded(file: Attachment): Promise<Attachment & { localId?: string }> {
  const localId = source(file);
  if (!localId) return file;
  await saveLocalFile(localId).catch(() => undefined); // the picker warned; even an in-memory copy can still go
  return { ...await uploadLocalFile({ ...file, fileId: localId }), localId };
}

/** What no task got, one held entry per row: each is edited, sent and deleted alone. `keep`: the files go with the first. */
export function refusedRows(entry: PendingLine, failed: readonly string[], keep: boolean, zone: string | undefined, id: () => string): PendingLine[] {
  const rows = failed.filter((row) => row.trim());
  if (!rows.length && keep && entry.attachments.length + entry.sound.files.length) rows.push('');
  const choice = { picked: entry.picked, dropped: new Set(entry.dropped) };
  return rows.map((text, at) => {
    const whole = text === entry.text;
    const left = whole ? choice : choiceAfter(entry.text, [text], choice, Date.now(), zone);
    const files = keep && !at;
    return {
      id: id(), at: entry.at + at, refused: true, text, picked: left.picked, dropped: [...left.dropped],
      attachments: files ? entry.attachments : [],
      sound: files ? { files: entry.sound.files, ...(whole && entry.sound.marks ? { marks: entry.sound.marks } : {}) } : { files: [] },
    };
  });
}

export interface Delivery {
  zone: string | undefined;
  open(): boolean;
  id(): string;
  /** The entry as it goes out now; undefined when it is not to go any more. */
  claim(entry: PendingLine): Promise<PendingLine | undefined>;
}

/** What went out and the rows no task got; undefined when it was deleted before it left. Rejects when the answer is unknown. */
export async function deliver(entry: PendingLine, { zone, open, id, claim }: Delivery): Promise<{ sent: PendingLine; left: PendingLine[] } | undefined> {
  const connected = () => { if (!open()) throw new RpcError({ code: 'unavailable', message: 'Disconnected' }); };
  let sent = entry;
  let failed: string[], keep: boolean;
  try {
    const files: Attachment[] = [];
    for (const file of entry.attachments) {
      connected();
      files.push(await uploaded(file));
    }
    connected();
    const now = await claim(entry);
    if (!now) return;
    sent = now;
    connected();
    const answer = await postLine(sent.id, sent.text, { picked: sent.picked, dropped: new Set(sent.dropped) }, [...files, ...sent.sound.files], sent.sound.marks);
    connected();
    failed = answer.failed;
    keep = !!answer.keepFiles;
    const others = answer.tasks.filter((task) => !isMine(task));
    if (others.length) pushToast({ title: 'Given to the team', body: others.map((task) => task.title).join(' · ') });
  } catch (error) {
    if (!open() || !refusedForGood(error)) throw error;
    toastError(error, 'Could not add it');
    failed = linesOf(sent.text).map(({ line }) => line);
    if (failed.length === 1) failed = [sent.text];
    keep = true;
  }
  if (!keep) dropLineTakes(sent.text);
  return { sent, left: refusedRows(sent, failed, keep, zone, id) };
}
