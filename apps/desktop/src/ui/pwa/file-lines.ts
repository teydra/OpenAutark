// Which chat line names which file, for the files a phone keeps (kept-files.ts; the owner, 24.12.2026). Two things follow from it:
//  - a picture is fetched when its line arrives while the phone is connected, so it is there later in flight mode although
//    nobody opened the chat. Lines of the last week only, the newest first, one at a time, up to PREVIEW_MAX each and a cap per
//    day, which a new connection or a new start does not begin anew. Voice messages, videos and other files come when they
//    are played or opened: their line says how long or how big they are;
//  - a file leaves the phone with the last line that names it: a deleted message, a chat this person lost, an attachment
//    taken out of a line. The names stand beside the file, so a deletion that arrives at a later start still finds it.
// While the page still reads its store at start (lib/local-store.ts storeRead) the lists hold the first screen only: nothing is
// named or looked for from them then, and what a deletion finds there is noted for the moment all of them stand.
// Owns: these two rules and their queue. Never: keeps or cleans (kept-files.ts), reads bytes itself (lib/files.ts), or runs
// outside a phone app (device-copy.ts starts it beside the page's units).

import type { Message } from '../../shared/model/chat.ts';
import type { FileRef } from '../../shared/model/system.ts';
import { uiBlocksOf } from '../../shared/blocks/parse.ts';
import { messages } from '../lib/chat-lines.ts';
import { fileFacts, FileTooLarge, PREVIEW_MAX, readStored, settled } from '../lib/files.ts';
import { storeRead, whenStoreRead } from '../lib/local-store.ts';
import { rpc } from '../lib/rpc.ts';
import { viewKind } from '../workspace/media-facts.ts';
import { dropFiles, fileNamed, filesReady, filesWithoutLines, holdsFile, keptFor, linesGone, namedAs, onFileKept, pictureRoom, rememberFromLine, saveAhead, savedAhead } from './kept-files.ts';
import type { Ahead } from './kept-file-rows.ts';
import { lineOf } from './unit-views.ts';
import type { PhoneUnits, UnitChange } from './units.ts';

/** A picture of an older line is loaded when it is drawn. */
export const AHEAD_MS = 7 * 24 * 60 * 60 * 1000;
/** The most fetched ahead in AHEAD_DAY_MS, whatever became of it (a very busy week held 40 pictures, 17 MB). Bytes grow by
 *  about a third on their way through the meeting server, so 24 MiB are 32 there: half of the 64 MiB after which a PC marks a
 *  phone for the day (runtime/devices/rendezvous/phone-traffic.ts). That day begins at midnight, ours with its first fetch:
 *  two of ours can reach into one of the PC's, and then nothing of it is sure to stay for the chats and voice. */
export const AHEAD_DAY_MS = 24 * 60 * 60 * 1000;
export const AHEAD_FILES = 60;
export const AHEAD_BYTES = 24 * 1024 * 1024;
/** Lines come in pages: a moment later all of a page are known, and what is drawn right away has asked for itself. */
const GATHER_MS = 1_000;

export interface LineFile {
  id: string;
  /** Drawn by itself in the chat: worth having before anybody looks. */
  picture: boolean;
  /** What the line says of the file (none for a file inside an agent's block). */
  ref?: FileRef;
}

/** The stored files a chat line names: its attachments, and the files in an agent's blocks. */
export function filesOf(line: Message): LineFile[] {
  if (!line.attachments?.length && !line.body.includes('fileId')) return []; // nearly every line
  const out: LineFile[] = (line.attachments ?? []).map(({ fileId, ...file }) => ({
    id: fileId, picture: file.mime.startsWith('image/') && file.size <= PREVIEW_MAX, ref: { ...file, id: fileId, createdAt: line.createdAt },
  }));
  if (line.body.includes('fileId')) for (const { block } of uiBlocksOf(line.body)) {
    for (const part of [block, ...(Array.isArray(block.items) ? block.items : [])] as Array<Record<string, unknown> | null>) {
      if (typeof part?.fileId !== 'string') continue;
      out.push({ id: part.fileId, picture: block.type === 'media' && mediaKind(String(part.src ?? part.url ?? ''), part.kind) === 'image' });
    }
  }
  return out;
}

/** image | audio | video as the block draws it (blocks/ui/Media.tsx mediaKind, which stands on the whole page). */
function mediaKind(src: string, declared: unknown): string {
  if (declared === 'image' || declared === 'audio' || declared === 'video') return declared;
  const kind = viewKind('', /\.[a-z0-9]{2,5}(?=\?|#|$)/i.exec(src)?.[0] ?? '');
  return kind === 'audio' || kind === 'video' ? kind : 'image';
}

const names = (line: Message | null | undefined, file: string): boolean => !!line && filesOf(line).some(({ id }) => id === file);

export interface FileLinesOptions {
  units: Pick<PhoneUnits, 'onChange'>;
  now?: () => number;
  wait?: (ms: number) => Promise<void>;
}

/** Follows the lines the phone takes from its PCs. Start it before the page reads its units: a deletion is looked up in the
 *  lists as they were before it. Returns the stop. */
export function watchFileLines({ units, now = Date.now, wait = (ms) => new Promise((done) => { setTimeout(done, ms); }) }: FileLinesOptions): () => void {
  /** Pictures to fetch: file → its newest line's time and its size (none yet: an agent's block does not name it). */
  const wanted = new Map<string, { at: number; bytes?: number }>();
  /** Fetched, or refused for good, since this start: not again. */
  const tried = new Set<string>();
  /** Kept a moment ago, not named yet. */
  const unnamed = new Set<string>();
  /** Files of lines that went while they may still have been on their way here, or were not named yet. */
  const leaving = new Set<string>();
  let count: Ahead = { since: 0, files: 0, bytes: 0 };
  /** The count of the last start was asked for. */
  let counted = false;
  let running = false;
  let naming = false;
  let stopped = false;

  const each = (look: (line: Message, chat: string) => void) => {
    for (const [chat, list] of messages) for (const line of list.peek()) look(line, chat);
  };

  /** The files kept a moment ago get the lines that name them, from the chats as they stand – all of them (storeRead). */
  const nameNow = () => {
    if (!unnamed.size) return;
    const found = new Map<string, Array<[string, string]>>();
    each((line, chat) => {
      for (const file of filesOf(line)) for (const id of keptFor(file.id)) {
        if (!unnamed.has(id)) continue;
        const lines = found.get(id);
        if (lines) lines.push([line.id, chat]); else found.set(id, [[line.id, chat]]);
        if (file.ref) rememberFromLine(file.ref);
      }
    });
    const drop: string[] = [];
    for (const id of unnamed) {
      const lines = found.get(id);
      if (lines) fileNamed(id, lines); else if (leaving.has(namedAs(id))) drop.push(id);
      leaving.delete(namedAs(id));
    }
    unnamed.clear();
    void dropFiles(drop);
  };
  const nameSoon = (ids: readonly string[]) => {
    for (const id of ids) unnamed.add(id);
    if (naming || !unnamed.size) return;
    naming = true;
    void wait(GATHER_MS).then(whenStoreRead).then(() => { naming = false; if (!stopped) nameNow(); });
  };

  const want = (line: Message) => {
    if (now() - line.createdAt > AHEAD_MS) return;
    for (const { id, picture, ref } of filesOf(line)) {
      if (!picture || holdsFile(id) || tried.has(id)) continue;
      const one = wanted.get(id) ?? { at: 0 };
      one.at = Math.max(one.at, line.createdAt);
      if (ref && ref.size > 0) one.bytes = ref.size;
      wanted.set(id, one);
    }
  };

  /** Asks the PC how big a picture without a size is. No size in its answer, or none came: the most is allowed. */
  const measure = async (id: string, one: { bytes?: number }) => {
    try {
      const { size } = await fileFacts(id);
      if (size > PREVIEW_MAX) tried.add(id);
      one.bytes = size > 0 ? size : PREVIEW_MAX;
    } catch (error) {
      if (settled(error)) tried.add(id);
      else if (rpc.status.peek() === 'open') one.bytes = PREVIEW_MAX; // else the next connection asks again
    }
  };

  /** True while the day's cap has room. A day runs from its first fetch; a clock that was set back begins one too. */
  const room = () => {
    const age = now() - count.since;
    if (age < 0 || age >= AHEAD_DAY_MS) count = { since: now(), files: 0, bytes: 0 };
    return count.files < AHEAD_FILES && count.bytes < AHEAD_BYTES;
  };
  /** Fetches what is wanted, one after the other, as long as the connection stands. */
  const more = () => !stopped && wanted.size > 0 && rpc.status.peek() === 'open' && room();
  const fetchSoon = () => {
    if (running || !more()) return;
    running = true;
    void (async () => {
      await wait(GATHER_MS);
      if (!(await filesReady())) wanted.clear(); // nothing would be kept
      else if (!counted) { count = (await savedAhead()) ?? count; counted = true; }
      while (more()) {
        const max = Math.min(PREVIEW_MAX, AHEAD_BYTES - count.bytes);
        let next: [string, { at: number; bytes?: number }] | undefined;
        for (const one of wanted) {
          if ((one[1].bytes ?? 0) > max || holdsFile(one[0]) || tried.has(one[0])) wanted.delete(one[0]);
          else if (!next || one[1].at > next[1].at) next = one;
        }
        if (!next) break;
        const [id, { bytes }] = next;
        if (bytes === undefined) { await measure(id, next[1]); continue; }
        wanted.delete(id);
        // Reserved, and on the disk, before asking: a broken link can cost bytes too, and a count the disk does not take would
        // begin anew at every start. So a full phone fetches nothing ahead (it throws here); the next connection looks again.
        const reserved = { ...count, files: count.files + 1, bytes: count.bytes + bytes };
        await saveAhead(reserved);
        count = reserved;
        try {
          const loaded = await readStored(id, max);
          count.bytes += loaded.size - bytes;
          void saveAhead(count).catch(() => undefined); // what was reserved stands
          tried.add(id);
        } catch (error) {
          // Refused: not again. Otherwise the connection broke: the next one looks for it again.
          if (error instanceof FileTooLarge || settled(error)) tried.add(id);
        }
      }
    })().catch(() => wanted.clear()).finally(() => { running = false; fetchSoon(); });
  };

  const changed = (changes: readonly UnitChange[]) => {
    const lines = new Map<string, Message | null>();
    const chats = new Set<string>();
    for (const { k, id, s } of changes) {
      if (k === 'messages') lines.set(id, s ? lineOf(s) : null);
      else if (k === 'conversations' && !s) chats.add(id);
    }
    if (!lines.size && !chats.size) return;
    const whole = storeRead.peek();
    if (whole) nameNow(); // from the lists as they were: a file kept a moment ago is named before its line goes
    const lost = (id: string, chat: string, file: string) => {
      const row = lines.get(id);
      // A move and the loss of the old address can arrive together. Keep the bytes
      // only if the new row still names them in a chat that is not itself gone.
      return row === undefined ? chats.has(chat) : !row || chats.has(row.conversationId) || !names(row, file);
    };
    if (chats.size || [...lines.values()].includes(null)) {
      each((line, chat) => {
        for (const { id } of filesOf(line)) if (lost(line.id, chat, id) && keptFor(id).every((held) => unnamed.has(held))) { leaving.add(id); wanted.delete(id); }
      });
    }
    void linesGone(lost).catch(() => undefined);
    for (const line of lines.values()) {
      if (!line || chats.has(line.conversationId)) continue;
      for (const { id, ref } of filesOf(line)) for (const held of keptFor(id)) { fileNamed(held, [[line.id, line.conversationId]]); if (ref) rememberFromLine(ref); }
      if (whole) want(line); // else connected() finds it, or finds it gone again
    }
    fetchSoon();
  };

  /** A new connection: pictures that came while there was none, or whose load broke, as long as there is room for them. */
  const connected = async () => {
    if (!(await filesReady()) || stopped) return;
    nameSoon(filesWithoutLines());
    await whenStoreRead();
    if (stopped) return;
    let left = await pictureRoom();
    const from = now() - AHEAD_MS;
    each((line) => {
      if (line.createdAt < from) return;
      const size = (line.attachments ?? []).reduce((sum, file) => sum + (file.mime.startsWith('image/') && !holdsFile(file.fileId) ? file.size : 0), 0);
      if (size > left) return; // the store cleans what is over: what went would be fetched at every start
      left -= size;
      want(line);
    });
    fetchSoon();
  };

  const stops = [units.onChange(changed), onFileKept((id) => nameSoon([id])), rpc.onOpen(() => { void connected().catch(() => undefined); })];
  return () => { stopped = true; for (const stop of stops) stop(); };
}
