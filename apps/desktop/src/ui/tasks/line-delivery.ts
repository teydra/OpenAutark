// A file-bearing Give has its own durable record. It owns exactly the snapshot given,
// not whatever the person types while it waits. The client id belongs to the snapshot, not to an attempt.
// Owns: upload before Give, what of a line this device can keep, restoring refused lines and their time choice. Never: storage or retry timing.

import type { Attachment } from '../../shared/model/chat.ts';
import { isMine } from '../../shared/model/person-lists.ts';
import type { DraftBody } from '../../shared/model/task-draft.ts';
import { choiceAfter } from '../../shared/model/task-line.ts';
import type { TextMarks } from '../../shared/voice/marks.ts';
import { UploadRefused } from '../lib/files.ts';
import { isLocalFile, saveLocalFile, uploadLocalFile } from '../lib/local-files.ts';
import { RpcError } from '../lib/rpc.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { dropLineTakes } from './line-takes.ts';
import { postLine } from './page-actions.ts';

export interface PendingLine extends DraftBody<Attachment> {
  at: number;
  id: string;
  refused?: true;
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

/** A permanent refusal gives everything back; a partial result gives back only the rows and files no task got. */
export async function deliver(entry: PendingLine, zone: string | undefined, open: () => boolean): Promise<PendingLine | undefined> {
  const choice = { picked: entry.picked, dropped: new Set(entry.dropped) };
  let failed: string[], keep: boolean;
  try {
    const files: Attachment[] = [];
    for (const file of entry.attachments) {
      if (!open()) throw new RpcError({ code: 'unavailable', message: 'Disconnected' });
      files.push(await uploaded(file));
    }
    if (!open()) throw new RpcError({ code: 'unavailable', message: 'Disconnected' });
    const answer = await postLine(entry.id, entry.text, choice, [...files, ...entry.sound.files], entry.sound.marks);
    if (!open()) throw new RpcError({ code: 'unavailable', message: 'Disconnected' });
    failed = answer.failed;
    keep = !!answer.keepFiles;
    const others = answer.tasks.filter((task) => !isMine(task));
    if (others.length) pushToast({ title: 'Given to the team', body: others.map((task) => task.title).join(' · ') });
  } catch (error) {
    if (!open() || !(error instanceof UploadRefused || (error instanceof RpcError && ['bad_request', 'forbidden', 'not_found'].includes(error.code)))) throw error;
    toastError(error, 'Could not add it');
    failed = entry.text ? [entry.text] : [];
    keep = true;
  }
  if (!keep) dropLineTakes(entry.text);
  if (!failed.length && !keep) return;
  const text = failed.join('\n');
  const left = text === entry.text ? choice : choiceAfter(entry.text, failed, choice, Date.now(), zone);
  return {
    ...entry, refused: true, text, picked: left.picked, dropped: [...left.dropped],
    attachments: keep ? entry.attachments : [], sound: keep ? entry.sound : { files: [] },
  };
}
