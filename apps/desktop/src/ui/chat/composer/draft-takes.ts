// The sound of the takes that stand in a draft (2.1.114, owner 20.12.2026: what Stop puts into the field is heard by the
// hearing model too, and the recording goes along with the line). A take's words stand at once, as the plain speech service
// wrote them; its sound goes to the PC, whose hearing model answers with better ones (`voice.best`), and exactly this take's
// words are replaced – unless the person changed them: a dictated span names its take (`file`) only while its words are as
// they were heard (draft-marks.ts). Sending names each recording as a file of the line, so an agent that hears gets it at its
// place between the typed words, and the PC hears it for the line when the draft was faster.
// Owns: the takes of the drafts, by the name their span carries – in memory, like the marks: after a reload the words are
// plain text. Never: records or inserts (voice.ts), touches typed words, or says a word about a hearing that failed.

import { newId } from '../../../shared/ids.ts';
import type { Attachment } from '../../../shared/model/chat.ts';
import type { MarkedText, TextMarks } from '../../../shared/voice/marks.ts';
import { putSpan } from '../../../shared/voice/span-text.ts';
import type { TakeFile } from '../../lib/dictation.ts';
import { toAttachment, uploadRef } from '../../lib/files.ts';
import { rpc } from '../../lib/rpc.ts';
import { can } from '../../lib/session.ts';
import { spokenFrom } from '../../lib/spoken-from.ts';
import { conversationMap } from '../../lib/store.ts';
import { HELD_PREFIX } from '../../lib/take-store.ts';
import { draftFor, updateDraft, type Draft } from './draft.ts';
import { swapWords, whenComposed } from './take-targets.ts';

interface DraftTake { chat: string; file: Attachment; blob?: Blob; uploaded?: Attachment }

const takes = new Map<string, DraftTake>();

const spanOf = (draft: Draft, name: string) => draft.marks?.dictated?.find((span) => span.file === name);

/** Keeps a recording the draft's words were heard from; its name, for their span. `blob`: its sound, when no PC has it yet. */
export function keepTake(chat: string, file: Attachment, blob?: Blob): string {
  takes.set(file.fileId, { chat, file, ...(blob ? { blob } : {}) });
  return file.fileId;
}

/** Keeps a take that was just recorded; the chat's takes whose words are gone or changed are let go. */
export function keepSound(chat: string, sound: TakeFile): string {
  const draft = draftFor(chat).peek();
  for (const [name, take] of takes) if (take.chat === chat && !spanOf(draft, name)) takes.delete(name);
  return keepTake(chat, { fileId: HELD_PREFIX + newId('up'), name: sound.name, mime: sound.blob.type || 'audio/wav', size: sound.blob.size }, sound.blob);
}

/** What the person typed around the draft's takes, for the hearing model. */
function typedIn({ text, marks }: Draft): string {
  let from = 0;
  const typed = (marks?.dictated ?? []).map((span) => { const part = text.slice(from, span.start); from = span.end; return part.trim(); });
  return [...typed, text.slice(from).trim()].filter(Boolean).join(' … ').slice(0, 2000);
}

/** Has the take heard by the PC's hearing model and puts its words in place of the first ones. It says nothing when it fails: the first words stand, and the sent line's recording is heard with the line. */
export async function betterWords(chat: string, name: string): Promise<void> {
  const take = takes.get(name);
  if (!take || !can('voice.best') || (take.blob && !can('files.upload'))) return;
  const from = spokenFrom('field');
  try {
    const file = take.blob ? (take.uploaded ??= toAttachment(await uploadRef(take.blob, take.file.name))) : take.file;
    const draft = draftFor(chat).peek();
    const span = spanOf(draft, name);
    if (!span) return; // changed by hand, or sent already
    const typed = typedIn(draft);
    const best = await rpc.call('voice.best', {
      fileId: file.fileId, text: draft.text.slice(span.start, span.end), from,
      ...(conversationMap.peek().has(chat) ? { chatId: chat } : {}), ...(typed ? { typed } : {}),
    });
    const { text, marks } = best;
    if (text) whenComposed(chat, () => replaceTake(chat, name, { text, ...(marks ? { marks } : {}) }));
  } catch { /* said above */ }
}

function replaceTake(chat: string, name: string, better: MarkedText): void {
  const draft = draftFor(chat).peek();
  const span = spanOf(draft, name);
  if (!span) return;
  const next = putSpan(draft.text, draft.marks, span, better);
  const by = next.text.length - draft.text.length;
  if (next.text !== draft.text) swapWords(chat, draft.text, next.text, (at) => (at <= span.start ? at : at >= span.end ? at + by : Math.min(at, span.end + by)));
  updateDraft(chat, { text: next.text, marks: next.marks });
}

/** Marks whose spans name their recordings by `names`; one without a new name names none. */
export function renameTakes(marks: TextMarks | undefined, names: ReadonlyMap<string, string>): TextMarks | undefined {
  if (!marks?.dictated) return marks;
  return { ...marks, dictated: marks.dictated.map(({ file, ...span }) => { const name = file && names.get(file); return name ? { ...span, file: name } : span; }) };
}

/** An agent reads this chat (or the page does not know it yet): between people a dictated text is a text, its sound stays here. */
const agentReads = (chat: string): boolean => conversationMap.peek().get(chat)?.members.some((member) => member.kind === 'agent') ?? true;

/** The recordings that go along with a line whose words carry `marks`: its files, the sound of those no PC has, and each one's name from now on. */
export function takesToSend(chat: string, marks: TextMarks | undefined): { files: Attachment[]; held?: Record<string, Blob>; names: Map<string, string> } {
  const files: Attachment[] = [];
  const names = new Map<string, string>();
  let held: Record<string, Blob> | undefined;
  for (const { file: name } of agentReads(chat) ? marks?.dictated ?? [] : []) {
    const take = name === undefined || names.has(name) ? undefined : takes.get(name);
    if (name === undefined || !take) continue;
    const file = take.uploaded ?? take.file;
    names.set(name, file.fileId);
    files.push(file);
    if (!take.uploaded && take.blob) (held ??= {})[file.fileId] = take.blob;
  }
  return { files, ...(held ? { held } : {}), names };
}
