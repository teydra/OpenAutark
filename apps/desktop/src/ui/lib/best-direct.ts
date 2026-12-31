// A take's better words without the PC (2.1.114, owner 21.12.2026: "it must be possible to call Astra straight from the phone …
// even when the PC cannot"): the person's Android phone asks their plan's hearing model itself, over the app (dictation-direct.ts;
// a page cannot call that endpoint). It is told what the PC would tell it, from what this phone holds: the chat's last lines,
// its people and its title, what was typed around the take, and what it was recorded with; the learned words and the rules came
// with the login (runtime/voice/phone-hearing.ts). The answer passes the PC's own checks (shared/voice/retake-prompt.ts).
// A take over what the app takes at once goes in pieces, one after another (shared/voice/pieces.ts). An answer OpenAI's filter
// stopped is handled as on the PC (runtime/voice/listen-noted.ts): the words alone are asked for once, and the agent reads that the notes are missing.
// Asked only when the PC is away or could not hear the take (ui/lib/best-words.ts). An iPhone has no such way: its page
// cannot reach the plan, and its app holds no plan login.
// Owns: that context and call. Never: a login, a word in a text field, or a notice when nothing came.

import type { Message } from '../../shared/model/chat.ts';
import type { MarkedText } from '../../shared/voice/marks.ts';
import { joinHeard, readAnswer, readWords, saidBefore, withNote } from '../../shared/voice/heard.ts';
import { notesMissing } from '../../shared/voice/notes.ts';
import { piecePrompt, wavPieces } from '../../shared/voice/pieces.ts';
import { betterText, retakePrompt, WORDS_FORM, type RetakeContext } from '../../shared/voice/retake-prompt.ts';
import type { SpokenFrom } from '../../shared/voice/spoken-from.ts';
import { messagesFor } from './chat-lines.ts';
import { memberName, taskTitle } from './chat-naming.ts';
import { DIRECT_MAX_BYTES, directBest, HearingBlocked, type AskBest } from './dictation-direct.ts';
import { conversationMap, settings } from './store.ts';

/** The chat lines the hearing model reads as context, as on the PC (runtime/voice/retake.ts). */
const CONTEXT_LINES = 6;
/** One piece of a long take: four minutes of 16 kHz PCM16 are 7.7 MB, below DIRECT_MAX_BYTES. */
const PIECE_MS = 4 * 60_000;

export interface HeardTake { fast: string; chatId?: string; typed?: string; from?: SpokenFrom }

/** What this phone knows of the chat a take was spoken into. */
export function contextHere({ fast, chatId, typed, from }: HeardTake): RetakeContext {
  const chat = chatId ? conversationMap.peek().get(chatId) : undefined;
  const lines: Message[] = chat ? messagesFor(chat.id).peek().filter((line) => line.kind === 'text' && line.body.trim()).slice(-CONTEXT_LINES) : [];
  const people = (chat?.members ?? []).filter((member) => !member.leftAt).flatMap((member) => memberName(member.memberId) ?? []);
  const topic = chat?.task ? taskTitle(chat.id) : chat?.titleNamed ? chat.title : ''; // a derived title may be this very take's words
  return {
    fast, people: [...new Set(people)],
    lines: lines.map((line) => `${memberName(line.authorId) ?? 'someone'}: ${line.body.replace(/\s+/g, ' ').slice(0, 300)}`),
    ...(topic ? { topic } : {}), ...(typed ? { typed } : {}), ...(from ? { from } : {}),
  };
}

/** The take's better words from the phone's own call; undefined: this device has no such way, or none came. */
export async function bestHere(blob: Blob, take: HeardTake, ask: AskBest | undefined = directBest(), allowed?: () => boolean): Promise<MarkedText | undefined> {
  if (!ask || settings.peek()?.voice?.retake === 'off') return undefined;
  const context = contextHere(take);
  // A long recording crosses an await before every piece, then again while the port reads it.
  const hear = async (piece: Blob, prompt: string, read: typeof readAnswer): Promise<MarkedText | undefined> => {
    const answer = allowed && !allowed() ? undefined : await ask(piece, prompt, allowed);
    try { return answer === undefined ? undefined : read(answer, take.fast); } catch { return undefined; }
  };
  const pieces = blob.size > DIRECT_MAX_BYTES ? wavPieces(new Uint8Array(await blob.arrayBuffer()), PIECE_MS) ?? [] : undefined;
  const heard: MarkedText[] = [];
  for (const [index, piece] of (pieces?.map((bytes) => new Blob([bytes as BlobPart], { type: 'audio/wav' })) ?? [blob]).entries()) {
    const prompt = (form?: string) => (pieces ? piecePrompt(retakePrompt(context, form), index, saidBefore(heard)) : retakePrompt(context, form));
    let one: MarkedText | undefined;
    try { one = await hear(piece, prompt(), readAnswer); } catch (error) {
      if (!(error instanceof HearingBlocked)) throw error;
      const words = await hear(piece, prompt(WORDS_FORM), readWords).catch(() => undefined);
      if (!words) return take.fast.trim() ? withNote({ text: take.fast.trim() }, notesMissing()) : undefined; // the first words stay
      one = withNote(words, notesMissing(pieces ? index + 1 : undefined));
    }
    if (!one) return undefined; // one piece not heard: no text with a hole
    heard.push(one);
  }
  return betterText(joinHeard(heard), context);
}
