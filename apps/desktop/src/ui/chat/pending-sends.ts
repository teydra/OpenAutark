// The page's chat outbox. A Send keeps the line in the page's one outbox (lib/outbox.ts, 'chat:<id>') under an id this
// page makes – the message's id on every PC (runtime/chat/message-repo.ts messageIdFor), so a line given twice is one line.
// - The line is an ordinary Message of the chat's list with state 'sending' until the PC's row with the same id replaces it
//   (sending-list.ts).
// - It goes to the connected PC now, after every (re)connect and on the outbox's pace, until a PC answers with the stored
//   message or it arrives as an event – never dropped by time; no answer is no failure.
// - A line is its author's (recordKey), and its picked files are the session's they were picked in: while either is not here it
//   neither shows nor goes out, and waits.
// - A refusal is final, whoever is here when it comes: the line leaves and its text, files, secrets and reply go back into its
//   author's field with the reason (Draft.notSent, refused-line.ts).
// - A held dictation piece (lib/take-store.ts) and a picked file (lib/local-files.ts) are uploaded before each try; after a lost
//   connection the upload goes on where it stopped (lib/chunk-upload.ts).
// - The chats send side by side, each its own lines in order: a large file holds up only the lines behind it in its chat.
// - A line of an earlier version gets its author at page start (old-sends.ts); one that nobody can be named for stays on the disk.
// The entry IS the sent Draft (composer/draft.ts) with id, time and what goes out added, so a refusal gives the very fields back.
// Another open page has the same outbox: once storage holds a line, storage says whether it is still to be sent.
// Owns: the chat outbox entries and their delivery. Never: renders (MessageItem.tsx), or changes the composer's field except to
// give a refused line back (refused-line.ts).
import type { ParamsOf } from '../../shared/api/methods.ts';
import type { Attachment, Message } from '../../shared/model/chat.ts';
import { authorConnected } from '../lib/draft-author.ts';
import { UploadRefused, uploadFile } from '../lib/files.ts';
import { isLocalFile, saveLocalFile, uploadLocalFile } from '../lib/local-files.ts';
import { ownFiles, pickedScope, withPickedLock } from '../lib/local-file-store.ts';
import { Outbox, type Delivered } from '../lib/outbox.ts';
import { RpcError, rpc } from '../lib/rpc.ts';
import { negotiated, session } from '../lib/session.ts';
import { isSending, putMessage } from '../lib/store.ts';
import { heldKey, takeStore } from '../lib/take-store.ts';
import { pushToast } from '../lib/toasts.ts';
import { forgetAttached } from '../pwa/takes.ts';
import { draftFor, draftScope, draftsReady, releaseChatFiles, saveDraftLocally, startDraftSaves } from './composer/draft.ts';
import { renameTakes } from './composer/draft-takes.ts';
import { noteSavedKeys } from './message-keys.ts';
import { claimOldLines } from './old-sends.ts';
import { upgrade, valid, type EarlierLine, type OutboxLine } from './outbox-line.ts';
import { giveBack, isBare, returnPieces, withoutLost } from './refused-line.ts';
import { hideOthersTranscribing, inList, mark, removePending, show, writtenHere } from './sending-list.ts';

export { upgrade, type OutboxLine } from './outbox-line.ts';
export { addPending, isTranscribing, pendingOf, removePending, sendingText, type PendingSend } from './sending-list.ts';

const box = new Outbox<OutboxLine | EarlierLine>({ prefix: 'chat:', key: (line) => line.id, at: (line) => line.at, valid, gone: (line) => leave(line) });
/** Every line the outbox holds, oldest first. */
const keptLines = async (): Promise<OutboxLine[]> => (await box.list()).map(upgrade);
/** The lines no stored message has replaced and no PC refused yet, by id (their event and their answer both come: one settles) – also those of somebody who is not here now. */
const waiting = new Map<string, OutboxLine>();

/** Its author uses this page, and its picked files are this session's. */
const here = (line: OutboxLine): boolean => writtenHere(line) && ownFiles(line.attachments);

/** It is no line on its way any more, here or because another page saw to it. */
function leave(line: Pick<OutboxLine, 'id' | 'conversationId'>): void {
  waiting.delete(line.id);
  removePending(line.conversationId, line.id);
}

// ------------------------------------------------------------------ delivery

/** What lets go of a line's saved recording and draft: once storage holds the line, or – when its write failed – a PC has it. */
const releases = new Map<string, () => void>();

function letGo(id: string): void {
  const release = releases.get(id);
  releases.delete(id);
  release?.();
}

function settle(line: OutboxLine, message: Message): void {
  if (message.id === line.id && message.conversationId === line.conversationId && message.state === 'final') {
    for (const ref of line.recordings ?? []) {
      if (message.attachments.some((file) => file.fileId === ref.fileId)) void forgetAttached(line.recordKey, ref);
    }
  }
  const first = waiting.delete(line.id); // its event and its answer both come here: one notice
  if (here(line)) putMessage(message, true); else removePending(line.conversationId, line.id);
  void box.remove(line.id).then(() => releaseChatFiles(line.attachments)).catch(() => undefined);
  for (const id of line.returnedIds ?? []) { returned.delete(id); void box.remove(id); } // refused before, sent within this line
  letGo(line.id);
  if (first && here(line)) noteSavedKeys(line.body, message.body);
}

/**
 * The PC answered, or a held piece can never be uploaded (UploadRefused: too big, no audio here): it will not take this line,
 * however often (a lost link, a page that could not reach one or an unexpected failure is no answer: it keeps waiting).
 */
const refusal = (error: unknown): boolean => error instanceof UploadRefused || (error instanceof RpcError && error.code !== 'unavailable');

/** The reason in plain words for the line above the field (the PC's own sentence when it gave one, at most 120 characters). */
function notSentText(error: unknown): string {
  const code = error instanceof RpcError ? error.code : '';
  const reason = code === 'not_found' ? 'this chat is gone' : code === 'forbidden' ? "you can't write in this chat"
    : error instanceof Error && error.message ? error.message.replace(/[.\s]+$/, '').slice(0, 120) : 'the PC did not take it';
  return `Not sent: ${reason}. Your message is back in the field.`;
}

/** What goes to the PC: the sent draft's `body` and the fields it was sent with. */
export function paramsOf(line: OutboxLine, attachments: readonly Attachment[] = line.attachments): ParamsOf<'messages.send'> {
  return {
    conversationId: line.conversationId, body: line.body,
    attachments: attachments.length ? [...attachments] : undefined,
    secrets: line.secrets?.length ? line.secrets : undefined,
    mentions: line.mentions,
    priority: line.as === 'important' ? 'important' : 'normal', ...(line.as === 'silent' ? { silent: true } : {}),
    clientId: line.id, replyTo: line.replyTo,
    ...(line.speech ? { speech: line.speech } : {}),
    ...(line.sentMarks ? { marks: line.sentMarks } : {}),
  };
}

/** The params as they go now: each held chip and picked file uploaded first (asked for on every try – it may reach another PC; what this PC has of it does not go again). `check` throws once the connection is another one. */
async function withFiles(line: OutboxLine, check: () => void): Promise<ParamsOf<'messages.send'>> {
  if (!line.attachments.some((file) => heldKey(file.fileId) || isLocalFile(file.fileId))) return paramsOf(line);
  const lost = line.attachments.filter((file) => heldKey(file.fileId) && !line.held?.[file.fileId]);
  if (lost.length) throw new UploadRefused(`${lost.map((file) => file.name).join(', ')} could not be recovered`); // never the words alone
  const attachments: Attachment[] = [];
  const names = new Map<string, string>();
  let { speech } = line;
  for (const file of line.attachments) {
    check(); // also before starting the next file: a member's upload uses a different RPC
    const sent = isLocalFile(file.fileId) ? await uploadLocalFile(file, line.conversationId)
      : heldKey(file.fileId) ? await uploadFile(line.held![file.fileId]!, file.name, { conversationId: line.conversationId, beforeCall: check, resume: `${line.id} ${file.fileId}` }) : file;
    attachments.push(sent);
    names.set(file.fileId, sent.fileId);
    if (speech?.recording === file.fileId) speech = { ...speech, recording: sent.fileId }; // a voice message names its recording as uploaded
  }
  return paramsOf({ ...line, speech, sentMarks: renameTakes(line.sentMarks, names) }, attachments);
}

const warned = new Set<string>(); // a refused line comes round again and again: it is told once
function warnUnsaved(line: OutboxLine): void {
  if (!here(line) || warned.has(line.id)) return;
  warned.add(line.id);
  pushToast({ tone: 'error', title: 'This message could not be saved on this device', body: 'Keep this page open until the message is sent.', conversationId: line.conversationId }, 0);
}

/** Puts a line into storage, its picked files before it: true once storage holds it all. */
async function hold(line: OutboxLine): Promise<boolean> {
  try {
    if (!line.attachments.some((file) => isLocalFile(file.fileId))) return await box.put(line);
    return await withPickedLock(async () => {
      for (const file of line.attachments) if (isLocalFile(file.fileId)) await saveLocalFile(file.fileId);
      return box.put(line);
    });
  } catch (error) {
    // A file nobody can read never goes out: the words are kept and come back to the field without it.
    if (error instanceof UploadRefused) return box.put({ ...line, refused: line.refused ?? notSentText(error) });
    // Stay sendable here. Never release the draft or recordings on the strength of a dangling chip.
    box.keepHere(line);
    return false;
  }
}

/** Refusals whose write failed. Each round writes them again, whoever is here: until then a reload would send the line once more. */
const unsaved = new Set<string>();

async function keepRefusals(): Promise<void> {
  for (const id of [...unsaved]) {
    const stored = await box.get(id), line = stored && upgrade(stored);
    // The picked files of somebody who left cannot be read now. The refusal goes to the disk without them.
    if (!line?.refused || await (here(line) ? hold(line) : box.put(line))) unsaved.delete(id);
  }
}

// A refusal is final even if the storage handoff fails. Keep the line as a recovery copy;
// on the next round retry only what storage lacks, not the Send or the insertion into the field.
const returned = new Set<string>();
const handbacks = box.delivery(async (stored) => {
  const line = upgrade(stored);
  const back = await withoutLost(line);
  for (let ready: Promise<void> | undefined; ready !== draftsReady();) { ready = draftsReady(); await ready; } // a switch meanwhile restores another field first
  if (!line.refused || !here(line)) return 'refused';
  const scope = draftScope(), field = draftFor(line.conversationId);
  const same = () => here(line) && draftFor(line.conversationId) === field; // after a switch it is another field, which gets the line itself
  leave(line); // another page may have heard the refusal: here it still showed as on its way
  const bare = isBare(back);
  if (!returned.has(line.id) && !field.peek().returnedIds?.includes(line.id)) {
    if (!bare) giveBack(back);
    else pushToast({ tone: 'error', title: 'This message could not be sent', body: back.refused, conversationId: line.conversationId }, 0);
  }
  returned.add(line.id);
  releases.delete(line.id); // its recordings are the field's again: a queueLine still on its way must not let go of them
  const pieces = await returnPieces(line, scope);
  if (!same()) return 'refused';
  if ((bare || await saveDraftLocally(line.conversationId)) && pieces) {
    await box.remove(line.id);
    returned.delete(line.id);
    unsaved.delete(line.id);
    void releaseChatFiles(line.attachments).catch(() => undefined);
  } else warnUnsaved(line);
  return 'refused';
}, {
  // Wait for this session's saved fields to be read before merging, never hold the lock while saving.
  async list() {
    const lines = (await withPickedLock(() => box.list())).map(upgrade);
    const queue = [...waiting.values(), ...lines.filter((line) => !line.refused)];
    const back: OutboxLine[] = [];
    for (const line of lines) {
      if (!line.refused || !here(line)) continue;
      const next = queue.find((item) => item.returnedIds?.includes(line.id)); // sent again already: that line owns its content
      if (!next) back.push(line);
      else if (!releases.has(next.id)) {
        await box.remove(line.id);
        returned.delete(line.id);
        unsaved.delete(line.id);
      }
    }
    return back;
  },
  retain: () => true,
});

/** What became of the lines a queueLine call still waits to hear about. */
const outcomes = new Map<string, Delivered>();

/** The line as storage has it now; none when another page delivered it or has its refusal. */
async function still({ id, conversationId }: OutboxLine): Promise<OutboxLine | undefined> {
  const stored = await box.get(id);
  const line = stored && upgrade(stored);
  if (line && !line.refused) return line;
  leave({ id, conversationId });
  return undefined;
}

/** One try of one line (the outbox's loop calls it, so never two of the same line at once). */
async function tryLine(stored: OutboxLine | EarlierLine): Promise<Delivered> {
  const entry = upgrade(stored);
  if (entry.refused) return 'waiting'; // it stands last only to bring the round back: handbacks and keepRefusals do the rest
  const line = await still(entry); // the lines before it in this round took their time
  if (!line) return 'refused';
  const outcome = await attempt(line);
  if (outcomes.has(line.id)) outcomes.set(line.id, outcome);
  if (outcome === 'waiting' && releases.has(line.id)) await holdAgain(line.id);
  return outcome;
}

/** A line whose write failed tries it again – as the outbox has it now, never as this round began with it. */
async function holdAgain(id: string): Promise<void> {
  const now = await box.get(id);
  if (!now || !waiting.has(id) || !await hold(upgrade(now))) return;
  if (waiting.has(id)) letGo(id);
  else await box.remove(id); // its event came while it was written
}

async function attempt(line: OutboxLine): Promise<Delivered> {
  if (!here(line) || !authorConnected()) return 'waiting';
  const known = inList(line.conversationId, line.id);
  if (known && !isSending(known)) { settle(line, known); return 'sent'; }
  // A Blob read yields. The next chunk must never join a new session's RPC queue, even
  // if that session has already been confirmed by the time the read finishes.
  const connection = session.peek();
  const check = () => {
    if (session.peek() !== connection || !here(line) || !authorConnected()) throw new RpcError({ code: 'unavailable', message: 'Waiting for the connection.' });
  };
  mark(line, undefined);
  try {
    const params = await withFiles(line, check);
    check(); // right before the call: a closed link would keep it for whoever connects next
    settle(line, await rpc.call('messages.send', params)); // the PC has it, also when its author left meanwhile
    return 'sent';
  } catch (error) {
    const sent = inList(line.conversationId, line.id);
    if (sent && !isSending(sent)) { settle(line, sent); return 'sent'; }
    if (refusal(error)) return refuse(line, notSentText(error));
    mark(line, 'waiting'); // a lost answer is no failure: it only keeps its clock (owner 29.11.2026)
    return 'waiting';
  }
}

/** The refusal is kept before the field gets the line: its author may be gone by now, and the line must never go out again. */
async function refuse(line: OutboxLine, reason: string): Promise<Delivered> {
  if (!(await still(line))) return 'refused';
  leave(line);
  const back = { ...line, refused: reason };
  // An existing durable line needs only the new state (even when its bytes are
  // unavailable). A line delivered from memory must secure the bytes first.
  if (!(await (releases.has(line.id) ? hold(back) : box.put(back)))) { unsaved.add(line.id); warnUnsaved(line); }
  releases.delete(line.id); // its recordings and its saved words are the field's again
  await handbacks.run();
  if (returned.has(line.id) || unsaved.has(line.id)) void flush().catch(() => undefined); // not all of it is on the disk: one more round now
  return 'refused';
}

/**
 * The lines go to the PC through the outbox's one loop: a chat's oldest first, a line without an answer ends the chat's round (it
 * keeps their order; the other chats go on). Only this author's, and only once the connection has said it is theirs. A refused line goes back into the field,
 * which needs no connection; one that cannot be saved there yet comes last and holds up nothing.
 */
const delivery = box.delivery(tryLine, {
  async list() {
    await keepRefusals();
    let lines = await keptLines();
    if (lines.some((line) => line.refused && here(line))) { await handbacks.run(); lines = await keptLines(); }
    const stuck = lines.filter((line) => line.refused && (here(line) || unsaved.has(line.id)));
    return [...(authorConnected() ? lines.filter((line) => !line.refused && here(line)) : []), ...stuck.slice(0, 1)];
  },
  retain: () => true, // settle and handbacks remove entries only after the handoff
  lane: (line) => line.conversationId,
});
const flush = (): Promise<void> => delivery.run();

/** The last line of each chat still being kept (queueLine). */
const preparing = new Map<string, Promise<void>>();

/** The held chips' pieces for the line (they leave the take store once the outbox holds the line – queueLine). */
async function heldOf(files: readonly Attachment[], scope: string): Promise<Record<string, Blob> | undefined> {
  let held: Record<string, Blob> | undefined;
  for (const file of files) {
    const key = heldKey(file.fileId);
    const piece = key ? await takeStore.take(key, scope) : undefined;
    if (piece) (held ??= {})[file.fileId] = piece.blob;
  }
  return held;
}

/**
 * Shows the line at once, keeps it (`kept` runs once the outbox holds it) and gives it to the PC; true once a PC has it
 * (false: it waits for one, or was refused and is back in the field).
 */
export async function queueLine(line: OutboxLine, kept?: () => void): Promise<boolean> {
  const scope = draftScope(); // before the first await: the pieces are this author's, whoever is here once the line is kept
  waiting.set(line.id, line);
  if (here(line)) show(line);
  outcomes.set(line.id, 'waiting');
  // the saved recording and the saved draft go once storage holds the line – or, when its write failed, once a PC has it (settle)
  releases.set(line.id, () => {
    for (const { fileId } of line.attachments) { const key = heldKey(fileId); if (key) void takeStore.drop(key, scope); }
    kept?.();
  });
  // a chat's lines are kept one after another: a line that reads its recordings from storage is not overtaken by the next Send
  const turn = preparing.get(line.conversationId);
  const prepared = (async () => {
    await turn;
    const chips = await heldOf(line.attachments.filter((file) => !line.held?.[file.fileId]), scope);
    return hold(chips ? { ...line, held: { ...line.held, ...chips } } : line);
  })();
  const tail = prepared.then(() => undefined, () => undefined);
  preparing.set(line.conversationId, tail);
  void tail.then(() => { if (preparing.get(line.conversationId) === tail) preparing.delete(line.conversationId); });
  if (await prepared) letGo(line.id);
  else if (releases.has(line.id)) warnUnsaved(line);
  await delivery.run(line.conversationId);
  const outcome = outcomes.get(line.id);
  outcomes.delete(line.id);
  if (outcome === 'waiting' && !authorConnected()) mark(line, 'waiting'); // no try was made: it waits for the connection
  return outcome === 'sent';
}

let started = false;

/** At page start: the lines a reload left show again (as 'sending') and go out at once and after every (re)connect; the unsent draft saves go with them. */
export function startChatOutbox(): void {
  if (started) return;
  started = true;
  void box.run(claimOldLines); // storage calls run in line: done before anything lists the lines
  delivery.start();
  startDraftSaves();
  rpc.on('message.created', (message) => {
    const line = waiting.get(message.id);
    if (line?.conversationId === message.conversationId) settle(line, message);
  });
  // The offline copy may arrive after startup, and the person or the device can change: the lines of the one before leave the
  // lists (and stay kept), their own stand there again.
  let previous: string | undefined;
  session.subscribe(() => {
    hideOthersTranscribing();
    for (const line of waiting.values()) {
      if (!here(line)) removePending(line.conversationId, line.id);
      else if (!inList(line.conversationId, line.id)) show(line);
    }
    const current = `${draftScope()} ${pickedScope()}`;
    if (previous === current) return;
    previous = current;
    returned.clear(); // another field: whether it has a refused line, it says itself (Draft.returnedIds)
    void restoreLines().catch(() => undefined);
  });
  negotiated.subscribe((info) => { if (info) void flush().catch(() => undefined); }); // the link opens before it says whose it is
}

async function restoreLines(): Promise<void> {
  const lines = await keptLines();
  for (const line of lines) {
    if (line.refused) { leave(line); continue; }
    if (!waiting.has(line.id)) waiting.set(line.id, line);
    if (!here(line)) removePending(line.conversationId, line.id);
    else if (!inList(line.conversationId, line.id)) show(line);
  }
  if (lines.length) await flush(); // also offline: a refused line goes back into the field without a connection
}
