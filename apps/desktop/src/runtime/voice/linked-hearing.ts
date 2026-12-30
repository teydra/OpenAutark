// A recording this PC cannot hear itself, heard by another PC of the same person (7.1.15). Live 23.12.2026: a call had moved to
// a notebook whose own ways all gave no words; the spoken line went into the chat as a bare sound file, although the server
// beside it heard the very same recording in one second. The one chain (voice/transcribe.ts) asks here after this PC's own
// connections and before its small local model.
// - Asked: the person's own linked PCs that are online now (sync/home.ts ownPc), one after the other, within one limit. The
//   recording goes along: the other PC need not have its message yet. None is dialed, and one that said it cannot hear (it is
//   older, or nothing is set up there) is left out for a while, so that not every spoken line travels there for nothing.
// - Told: every PC says beforehand whether it hears (its caps, `hears`), so a PC where nothing hears is no reason to record.
//   An older one says nothing: it is asked as before.
// - Answered: with that PC's own ways only (SpeechToText.hearAlone), so a question never travels on to a third PC and two PCs
//   never wait for each other. The text is stored with the recording there too: an agent of that PC reads it without a second
//   hearing. The sound itself goes again once it is heard, unless it was there anyway (files/store.ts borrow).
// Owns: that question, its answer and who is asked. Never: the order of the ways (hear-file.ts), a hearing of its own, a PC of
// another person, or a log of the words.

import type { RuntimeServices } from '../contracts.ts';
import type { DeviceCaps } from '../../shared/model/devices.ts';
import type { FileRef } from '../../shared/model/system.ts';
import { toErrorData, WorkforceError } from '../../shared/errors.ts';
import { readStored } from '../../shared/voice/heard.ts';
import { plainOfOld } from '../../shared/voice/marks.ts';
import type { PeerHandler } from '../devices/rpc-peer.ts';
import { links, ownPc } from '../devices/sync/home.ts';
import { decodeBase64 } from '../rpc/uploads.ts';
import type { HearOptions, Hearing } from './hear-file.ts';

export const HEAR_METHOD = 'voice.hear';
/** As base64 it stays under what one message between PCs may hold (7 of its 8 MiB, sync/paths.ts). */
export const LINKED_MAX_BYTES = 5 * 1024 * 1024;
/** Why no PC is asked when there is none: nothing a person has to know (transcribe.ts NOTHING_THERE). */
export const NO_LINKED_PC = 'no other PC of this person to ask';
/** How long one PC may take, and all of them together: someone who speaks waits for their words, an agent reading a file can wait longer. */
const LIMITS = { dictation: { one: 20_000, all: 30_000 }, file: { one: 90_000, all: 120_000 } } as const;
/** A PC that cannot hear is not asked again for this long. */
export const DEAF_MS = 10 * 60_000;
/** One whose link does not open the question: that can change with a click, so it is tried again soon. */
export const SHUT_MS = 30_000;
const NAME_MAX = 200;
const BEFORE_MAX = 20_000;

/** What the other PC heard, as its own chain gives it. */
export type LinkedHeard = Pick<Hearing, 'text' | 'partial' | 'words' | 'segments' | 'fallback'>;

/** The asking side, one per Transcriber. */
export class LinkedHearing {
  /** Device id → until when it is not asked: it said that it cannot hear. `told`: what its caps said then; once they say something else, it counts again. */
  private readonly deaf = new Map<string, { until: number; told?: boolean }>();

  /** The person's other PCs that can be asked now: online, and none that says nothing hears there. */
  near(s: RuntimeServices): string[] {
    try {
      const now = s.clock.now();
      const rests = (id: string, told?: boolean): boolean => { const mark = this.deaf.get(id); return mark !== undefined && mark.until > now && mark.told === told; };
      return links(s.db).map(({ record }) => record)
        .filter((record) => ownPc(s.db, record) && s.devices.online(record.id) && record.caps.hears !== false && !rests(record.id, record.caps.hears))
        .map((record) => record.id);
    } catch { return []; } // a stub without devices: nobody to ask
  }

  /** Why no other PC is asked for this recording, or undefined. */
  skip(s: RuntimeServices, ref: Pick<FileRef, 'size'>): string | undefined {
    if (!this.near(s).length) return NO_LINKED_PC;
    return ref.size > LINKED_MAX_BYTES ? 'too large to send to another PC' : undefined;
  }

  /** The words from the first PC that hears them. Rejects with the last failure, or not_found when none of them can hear at all. */
  async hear(s: RuntimeServices, ref: FileRef, options: HearOptions, signal: AbortSignal): Promise<LinkedHeard> {
    const limit = LIMITS[options.purpose];
    const until = Date.now() + limit.all;
    const { language, before, chatId, live, purpose } = options;
    const question = {
      dataBase64: Buffer.from(await s.files.read(ref.id)).toString('base64'), name: ref.name.slice(0, NAME_MAX), mime: ref.mime, purpose,
      ...(language ? { language } : {}), ...(before ? { before: before.slice(-BEFORE_MAX) } : {}), ...(chatId ? { chatId } : {}),
      ...(live ? { live: true } : {}), wordsOnly: true, // a PC from before 0.3.78 writes its doubts into the words otherwise
    };
    let failed: unknown = new WorkforceError('not_found', 'No other PC of this person hears recordings now.');
    for (const id of this.near(s)) {
      const left = until - Date.now();
      if (left <= 0 || signal.aborted) break;
      try {
        return heardOf(await s.devices.call(id, HEAR_METHOD, question, signal, Math.min(limit.one, left)));
      } catch (error) {
        // not_found: an older PC without this question, or one where nothing hears; forbidden: its link does not open it
        const { code } = toErrorData(error);
        if (code === 'not_found' || code === 'forbidden') this.deaf.set(id, { until: s.clock.now() + (code === 'forbidden' ? SHUT_MS : DEAF_MS), told: links(s.db).find(({ record }) => record.id === id)?.record.caps.hears });
        else failed = error;
      }
    }
    throw failed;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Another PC's answer, field by field: what does not read as a hearing is none. */
function heardOf(answer: unknown): LinkedHeard {
  if (!isObject(answer) || typeof answer.text !== 'string') throw new WorkforceError('unavailable', 'The other PC did not say what it heard.');
  const { text, partial, words, segments, fallback } = answer;
  const timed = (list: unknown): boolean => Array.isArray(list) && list.length > 0 && list.every((one) => isObject(one) && typeof one.text === 'string' && isTime(one.start) && isTime(one.end));
  return {
    text: plainOfOld(text).text, // a PC from before 0.3.78 marks its small model's weakest words inside them
    ...(isObject(partial) && isTime(partial.heardMs) && isTime(partial.durationMs) ? { partial: { heardMs: partial.heardMs, durationMs: partial.durationMs } } : {}),
    ...(timed(words) ? { words: words as LinkedHeard['words'] } : {}),
    ...(timed(segments) ? { segments: segments as LinkedHeard['segments'] } : {}),
    ...(fallback === true ? { fallback: true as const } : {}),
  };
}

/** voice.hear from another PC of this person: the recording it sent, heard with this PC's own ways. */
export async function serveHearing(s: RuntimeServices, params: unknown): Promise<LinkedHeard> {
  const ask = isObject(params) ? params : {};
  const { dataBase64, name, mime, purpose, language, before, chatId, live } = ask;
  if (typeof dataBase64 !== 'string' || typeof name !== 'string' || typeof mime !== 'string' || !/^(audio|video)\//i.test(mime) || (purpose !== 'dictation' && purpose !== 'file')) {
    throw new WorkforceError('bad_request', 'This needs a recording (dataBase64, name, mime) and what its text is for.');
  }
  if (dataBase64.length > Math.ceil(LINKED_MAX_BYTES / 3) * 4) throw new WorkforceError('bad_request', 'This recording is too large to be heard for another PC.');
  if (!s.stt?.hearAlone || !s.files.borrow) throw new WorkforceError('not_found', 'This PC does not hear recordings for another PC.');
  const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value && value.length <= max ? value : undefined);
  const [spoken, earlier, chat] = [text(language, 40), text(before, BEFORE_MAX), text(chatId, NAME_MAX)];
  const kept = await s.files.borrow(decodeBase64(dataBase64, 'dataBase64'), name.slice(0, NAME_MAX) || 'recording', mime);
  try {
    const heard = await s.stt.hearAlone(kept.ref.id, {
      purpose, ...(spoken ? { language: spoken } : {}), ...(earlier ? { before: earlier } : {}), ...(chat ? { chatId: chat } : {}),
      ...(live === true ? { live } : {}),
    });
    return {
      text: readStored(heard.text).text, // heard here before, it is stored with its notes: the PC that asks gets the words
      ...(heard.partial ? { partial: heard.partial } : {}), ...(heard.words?.length ? { words: heard.words } : {}),
      ...(heard.segments?.length ? { segments: heard.segments } : {}), ...(heard.fallback ? { fallback: heard.fallback } : {}),
    };
  } finally {
    await kept.release();
  }
}

/** What changes whether this PC hears: a login, the choice of what hears, a model. */
const HEARS_BY = ['settings.updated', 'account.upserted', 'account.removed', 'models.updated', 'voice.pull'] as const;

/** Answers the questions of the person's other PCs on `mesh` (a recording is theirs, so no other link reaches it), and tells them whether this PC hears. Returns its end. */
export function startHearingAnswers(s: RuntimeServices, mesh: { register(method: string, handler: PeerHandler, kinds: readonly ['ceo']): void; updateSelf(patch: { caps: DeviceCaps }): unknown }): () => void {
  mesh.register(HEAR_METHOD, (params) => serveHearing(s, params), ['ceo']);
  let told: boolean | undefined;
  const tell = (): void => {
    const hears = s.stt?.ownState?.() === 'ready';
    if (hears === told) return;
    told = hears;
    mesh.updateSelf({ caps: { hears } });
  };
  tell();
  const offs = HEARS_BY.map((event) => s.bus.on(event, tell));
  return () => { for (const off of offs) off(); };
}
