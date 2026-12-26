// The sound of the takes that stand in a draft (2.1.114, owner 20.12.2026: what Stop puts into the field is heard by the
// hearing model too, and the recording goes along with the line). A take's words stand at once, as the plain speech service
// wrote them; the hearing model's better ones (ui/lib/best-words.ts: over the PC, else straight from the phone) replace exactly
// this take's words – unless the person changed them: a dictated span names its take (`file`) only while its words are as
// they were heard (draft-marks.ts). Sending names each recording as a file of the line, so an agent that hears gets it at its
// place between the typed words, and the PC hears it for the line when the draft was faster.
// Owns: the takes of the drafts, by the name their span carries – in memory, like the marks: after a reload the words are
// plain text. Never: records or inserts (voice.ts), touches typed words, or says a word about a hearing that failed.

import { newId } from '../../../shared/ids.ts';
import type { Attachment } from '../../../shared/model/chat.ts';
import type { MarkedText, TextMarks } from '../../../shared/voice/marks.ts';
import { putSpan } from '../../../shared/voice/span-text.ts';
import { bestWords, type BestWords, type TakeSound } from '../../lib/best-words.ts';
import { otherPeople } from '../../lib/chat-naming.ts';
import type { TakeFile } from '../../lib/dictation.ts';
import { spokenFrom } from '../../lib/spoken-from.ts';
import { conversationMap } from '../../lib/store.ts';
import { resolveChat } from '../../lib/chat-target.ts';
import { recordKeyFor } from '../../pwa/take-rows.ts';
import { boundPiece, HELD_PREFIX } from '../../lib/take-store.ts';
import { draftFor, draftScope, draftTarget, updateDraft, type Draft } from './draft.ts';
import { swapWords, whenComposed } from './take-targets.ts';

/** `author`: whose draft it stands in – two people at this page can each have a draft in the same chat. */
interface DraftTake extends TakeSound { author: string; chatRef: string; file: Attachment }

// The same file id can occur in two people's drafts, or in two different chats.
const takes = new Map<string, Map<string, DraftTake>>();

function sounds(chat: string): Map<string, DraftTake> | undefined {
  const key = recordKeyFor(draftScope(), draftTarget(chat)?.chatRef ?? '');
  if (!key) return;
  if (!takes.has(key)) takes.set(key, new Map());
  return takes.get(key);
}

const spanOf = (draft: Draft, name: string) => draft.marks?.dictated?.find((span) => span.file === name);

/** Keeps a recording the draft's words were heard from; its name, for their span. `blob`: its sound, when no PC has it yet. */
export function keepTake(chat: string, file: Attachment, blob?: Blob): string {
  const target = draftTarget(chat);
  if (target) sounds(chat)?.set(file.fileId, { author: draftScope(), chatRef: target.chatRef, file, name: file.name, ...(blob ? { blob } : { uploaded: file }) });
  return file.fileId;
}

/** Keeps a take that was just recorded; this author's takes in the chat whose words are gone or changed are let go. */
export function keepSound(chat: string, sound: TakeFile): string {
  const draft = draftFor(chat).peek();
  const mine = sounds(chat);
  const target = draftTarget(chat);
  if (!mine || !target) return '';
  for (const name of mine.keys()) if (!spanOf(draft, name)) mine.delete(name);
  const key = boundPiece(draftScope(), target.chatRef, newId('up'));
  return keepTake(chat, { fileId: HELD_PREFIX + key, name: sound.name, mime: sound.blob.type || 'audio/wav', size: sound.blob.size }, sound.blob);
}

/** What the person typed around the draft's takes, for the hearing model. */
function typedIn({ text, marks }: Draft): string {
  let from = 0;
  const typed = (marks?.dictated ?? []).map((span) => { const part = text.slice(from, span.start); from = span.end; return part.trim(); });
  return [...typed, text.slice(from).trim()].filter(Boolean).join(' … ').slice(0, 2000);
}

/** Asks for the take's better words and puts them in place of the first ones; nothing is said when there are none: the first words stand, and the sent line's recording is heard with the line. */
export async function betterWords(chat: string, name: string): Promise<void> {
  const mine = sounds(chat);
  const take = mine?.get(name);
  if (!take) return;
  const current = () => draftScope() === take.author && mine?.get(name) === take ? resolveChat(take.chatRef)?.conversationId : undefined;
  const from = spokenFrom('field');
  const best = await bestWords(take, () => {
    const id = current();
    if (!id) return;
    const draft = draftFor(id).peek();
    const span = spanOf(draft, name);
    if (!span) return undefined; // changed by hand, or sent already
    const typed = typedIn(draft);
    return { fast: draft.text.slice(span.start, span.end), from, ...(typed ? { typed } : {}) };
  });
  const id = current();
  if (best && id) whenComposed(id, () => { if (id === current()) replaceTake(id, name, best); });
}

function replaceTake(chat: string, name: string, { here, ...better }: BestWords): void {
  const draft = draftFor(chat).peek();
  const span = spanOf(draft, name);
  if (!span) return;
  const next = putSpan(draft.text, draft.marks, here ? { ...span, best: true } : span, better);
  const by = next.text.length - draft.text.length;
  if (next.text !== draft.text) swapWords(chat, draft.text, next.text, (at) => (at <= span.start ? at : at >= span.end ? at + by : Math.min(at, span.end + by)));
  updateDraft(chat, { text: next.text, marks: next.marks });
}

/** Marks whose spans name their recordings by `names`; one without a new name names none. */
export function renameTakes(marks: TextMarks | undefined, names: ReadonlyMap<string, string>): TextMarks | undefined {
  if (!marks?.dictated) return marks;
  return { ...marks, dictated: marks.dictated.map(({ file, ...span }) => { const name = file && names.get(file); return name ? { ...span, file: name } : span; }) };
}

/** Only agents read this chat besides me (or the page does not know it yet): to another person a dictated text is a text, its sound stays here. */
function soundGoes(id: string): boolean {
  const chat = conversationMap.peek().get(id);
  return !chat || (!otherPeople(chat).length && chat.members.some((member) => member.kind === 'agent'));
}

/** The recordings that go along with a line whose words carry `marks`: its files, the sound of those no PC has, and each one's name from now on. */
export function takesToSend(chat: string, marks: TextMarks | undefined): { files: Attachment[]; held?: Record<string, Blob>; names: Map<string, string> } {
  const files: Attachment[] = [];
  const names = new Map<string, string>();
  let held: Record<string, Blob> | undefined;
  const mine = sounds(chat);
  for (const { file: name } of soundGoes(chat) ? marks?.dictated ?? [] : []) {
    const take = name === undefined || names.has(name) ? undefined : mine?.get(name);
    if (name === undefined || !take) continue;
    const file = take.uploaded ?? take.file;
    names.set(name, file.fileId);
    files.push(file);
    if (!take.uploaded && take.blob) (held ??= {})[file.fileId] = take.blob;
  }
  return { files, ...(held ? { held } : {}), names };
}
