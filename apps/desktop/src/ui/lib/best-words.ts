// One path from a take to its best words, for every text field a person speaks into (2.1.114, owner 20.12.2026: "that system
// applies for tasks and so on too"): the plain service's words stand at once; the take goes to the PC, whose hearing model
// answers with better ones (`voice.best`); when the PC is away or cannot hear it now, the person's own phone asks the plan
// itself (best-direct.ts). Used by the chat's composer (ui/chat/composer/draft-takes.ts) and the task field (ui/tasks/).
// Owns: that order, and one upload per take. Never: a text field, or a word about a hearing that failed – the first words stand.

import type { Attachment } from '../../shared/model/chat.ts';
import { cleanMarks, type MarkedText } from '../../shared/voice/marks.ts';
import type { AskBest } from './dictation-direct.ts';
import { bestHere, type HeardTake } from './best-direct.ts';
import { toAttachment, uploadRef } from './files.ts';
import { takeHere, takeUpload } from './take-chat.ts';
import { rpc } from './rpc.ts';
import { can } from './session.ts';

/** A take: its sound while this page has it, and the PC's file once it was uploaded (`uploading` until then). */
export interface TakeSound { name: string; author?: string; chatRef?: string; blob?: Blob; uploaded?: Attachment; uploading?: Promise<Attachment | undefined> }
/** Better words; `here`: this phone asked for them itself, no PC heard the take. */
export interface BestWords extends MarkedText { here?: true }

/** The take's file on the PC, uploaded once whoever asks (undefined: no PC to take it now); a broken upload is tried again by the next ask. */
export async function takeFile(take: TakeSound): Promise<Attachment | undefined> {
  if (!takeHere(take.author, take.chatRef)) return undefined;
  if (take.uploaded || !take.blob || !can('files.upload')) return take.uploaded;
  take.uploading ??= uploadRef(take.blob, take.name, undefined, undefined, takeUpload(take.author, take.chatRef)).then((ref) => (take.uploaded = toAttachment(ref))).finally(() => { take.uploading = undefined; });
  return take.uploading;
}

/** The take's better words, or undefined: the first ones stand. `now` says what stands around the take once it is uploaded; undefined there: its words are gone. */
export async function bestWords(take: TakeSound, now: () => HeardTake | undefined, ask?: AskBest): Promise<BestWords | undefined> {
  const allowed = () => takeHere(take.author, take.chatRef);
  if (!allowed()) return undefined;
  let missed = rpc.status.peek() !== 'open';
  if (!missed && can('voice.best')) {
    try {
      const file = await takeFile(take);
      const said = file && allowed() && now();
      if (!said) return undefined;
      const { fast, chatId: _number, ...around } = said;
      takeUpload(take.author, take.chatRef);
      const best = await rpc.call('voice.best', { fileId: file.fileId, text: fast, ...around });
      if (!allowed()) return undefined;
      const marks = best.text && cleanMarks(best.text, best.marks); // checked: a PC from before 0.3.78 answers with the old marks
      if (best.text) return { text: best.text, ...(marks ? { marks } : {}) };
      missed = best.missed === true;
    } catch { missed = true; }
  }
  const said = missed && take.blob && allowed() ? now() : undefined;
  if (!said) return undefined;
  const heard = await bestHere(take.blob!, said, ask, allowed).catch(() => undefined);
  return heard && allowed() ? { ...heard, here: true } : undefined;
}