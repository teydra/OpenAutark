// This page's chat outbox. The draft itself plus what was sent, under chat-v2:<recordKey>:<clientId>.
// A clientId names the same message on every try. Only a final answer for the original author and
// chat can release it; a list or event (possibly from another view) is never an acknowledgement.
// A Send remembers the audience it was written for – a later expansion means local review, not a fresh stamp.
// The chat number is only an address. Resolve it again when showing, sending and giving a refusal back.
// The chats send side by side, each its own lines in order: a large file holds up only the lines behind it in its chat.
// Refused lines go back one at a time, whichever chat they are from. After a lost connection the upload of a held piece
// (lib/take-store.ts) or a picked file (lib/local-files.ts) goes on where it stopped (lib/chunk-upload.ts).
// Rows under the earlier 'chat:' prefix name no author: earlier-unsent.ts brings each in as a line to take back, never to send.
// Owns: delivery and the handoff of the stored line. Never: renders or guesses a missing identity.
import type { ParamsOf } from '../../shared/api/methods.ts';
import type { Attachment, Message } from '../../shared/model/chat.ts';
import { AUDIENCE_CHANGED } from '../../shared/model/room-visibility.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { checkChatTarget, type ChatTarget } from '../lib/chat-target.ts';
import { authorConnected } from '../lib/draft-author.ts';
import { UploadRefused, uploadFile } from '../lib/files.ts';
import { isLocalFile, saveLocalFile, uploadLocalFile } from '../lib/local-files.ts';
import { ownFiles, pickedScope, withPickedLock } from '../lib/local-file-store.ts';
import { Outbox, type Delivered } from '../lib/outbox.ts';
import { RpcError, rpc } from '../lib/rpc.ts';
import { negotiated, session, sessionConnection } from '../lib/session.ts';
import { conversations, putMessage, shownConversationId } from '../lib/store.ts';
import { heldKey, takeStore } from '../lib/take-store.ts';
import { dismissToastsWhere, pushToast } from '../lib/toasts.ts';
import { forgetAttached } from '../pwa/takes.ts';
import { draftFor, draftScope, draftsReady, releaseChatFiles, saveDraftLocally, startDraftSaves } from './composer/draft.ts';
import { renameTakes } from './composer/draft-takes.ts';
import { noteSavedKeys } from './message-keys.ts';
import { audienceOf, lineKey, valid, type BoundLine, type OutboxLine } from './outbox-line.ts';
import { giveBack, isBare, returnPieces, withoutLost } from './refused-line.ts';
import { here, hideOthersTranscribing, inList, mark, removePending, show, targetHere } from './sending-list.ts';

export type { OutboxLine } from './outbox-line.ts';
export { addPending, isTranscribing, pendingOf, removePending, sendingText, type PendingSend } from './sending-list.ts';

const box = new Outbox<BoundLine>({ prefix: 'chat-v2:', key: lineKey, at: (line) => line.at, valid, gone: leave });
const waiting = new Map<string, BoundLine>();
const addresses = new Map<string, string>();
// An answer without proof waits for a new link or address; it must not busy-retry or block other chats.
const paused = new Map<string, number>();

// A draft can sync to other devices. Leave a driver refusal in the local outbox, offering
// recovery only inside its original chat. Even the button kept by an old view has to match.
const requested = new Set<string>();
const reviewTag = 'outbox-review';
let offered: string | undefined;
function offerReview(): void {
  const open = shownConversationId.peek();
  const key = open ? [...waiting].find(([id, line]) => line.review && !requested.has(id) && targetHere(line)?.conversationId === open)?.[0] : undefined;
  if (offered === key) return;
  offered = key;
  dismissToastsWhere((toast) => toast.tag === reviewTag);
  if (!key) return;
  pushToast({
    tag: reviewTag, tone: 'error',
    ...(waiting.get(key)?.refused === AUDIENCE_CHANGED
      ? { title: 'Message not sent', body: AUDIENCE_CHANGED }
      : waiting.get(key)?.earlier
      ? { title: 'A message was not sent before the update.', body: 'Restore it only if you wrote it and it is not in this chat yet.' }
      : { title: 'Not sent: an agent was using this screen.', body: 'Restore the message only if you wrote it.' }),
    action: { label: 'Restore draft', run() {
      const current = waiting.get(key);
      if (offered !== key || !current?.review || shownConversationId.peek() !== open || targetHere(current)?.conversationId !== open) return;
      requested.add(key);
      offerReview();
      void flush().catch(() => undefined);
    } },
  }, 0);
}
const canReturn = (line: BoundLine) => !!line.refused && (!line.review || requested.has(lineKey(line))) && !!targetHere(line);

/** Move a preview, never the stored row. Track unresolved refusals too: their field may yet arrive. */
function place(line: BoundLine): boolean {
  const key = lineKey(line), before = addresses.get(key), target = targetHere(line);
  const review = line.review || waiting.get(key)?.review;
  waiting.set(key, line);
  if (before && (line.refused || target?.conversationId !== before)) removePending(before, line.id, line.recordKey);
  if (target) {
    addresses.set(key, target.conversationId);
    if (!line.refused && (!before || !inList(target.conversationId, line.id))) show({ ...line, ...target });
  } else addresses.delete(key);
  if (review) offerReview();
  if (before === target?.conversationId) return false;
  paused.delete(key);
  return true;
}

/** It is no line on its way any more, here or because another page saw to it. */
function leave(line: BoundLine): void {
  const key = lineKey(line), before = addresses.get(key);
  waiting.delete(key);
  addresses.delete(key);
  paused.delete(key);
  requested.delete(key);
  if (key === offered) offerReview();
  if (before) removePending(before, line.id, line.recordKey);
}

// ------------------------------------------------------------------ delivery

/** Let go of the saved recording and draft once storage holds the line or a PC has it. */
const releases = new Map<string, () => void>();

function letGo(key: string): void {
  const release = releases.get(key);
  releases.delete(key);
  release?.();
}

function settle(line: BoundLine, message: Message): void {
  const key = lineKey(line);
  for (const ref of line.recordings ?? []) {
    if (message.attachments.some((file) => file.fileId === ref.fileId)) void forgetAttached(line.recordKey, ref);
  }
  if (here(line)) {
    putMessage(message, true);
    noteSavedKeys(line.body, message.body);
  }
  leave(line);
  void box.remove(key).then(() => releaseChatFiles(line.attachments, line.id, line.chatRef)).catch(() => undefined);
  for (const id of line.returnedIds ?? []) void removeRefusal(lineKey({ recordKey: line.recordKey, id }));
  letGo(key);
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
export function paramsOf(line: BoundLine, attachments: readonly Attachment[] = line.attachments): ParamsOf<'messages.send'> {
  return {
    conversationId: line.conversationId, chatRef: line.chatRef, body: line.body,
    ...(line.roomPublished ? { roomPublished: line.roomPublished } : {}),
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
async function withFiles(line: BoundLine, target: ChatTarget, check: () => void): Promise<ParamsOf<'messages.send'>> {
  if (!line.attachments.some((file) => heldKey(file.fileId) || isLocalFile(file.fileId))) return paramsOf(line);
  const lost = line.attachments.filter((file) => heldKey(file.fileId) && !line.held?.[file.fileId]);
  if (lost.length) throw new UploadRefused(`${lost.map((file) => file.name).join(', ')} could not be recovered`); // never the words alone
  const attachments: Attachment[] = [];
  const names = new Map<string, string>();
  let { speech } = line;
  for (const file of line.attachments) {
    check(); // also before starting the next file: a member's upload uses a different RPC
    const sent = isLocalFile(file.fileId) ? await uploadLocalFile(file, target)
      : heldKey(file.fileId) ? await uploadFile(line.held![file.fileId]!, file.name, { ...target, beforeCall: check, resume: `${lineKey(line)} ${file.fileId}` }) : file;
    attachments.push(sent);
    names.set(file.fileId, sent.fileId);
    if (speech?.recording === file.fileId) speech = { ...speech, recording: sent.fileId }; // a voice message names its recording as uploaded
  }
  return paramsOf({ ...line, speech, sentMarks: renameTakes(line.sentMarks, names) }, attachments);
}

const warned = new Set<string>(); // a refused line comes round again and again: it is told once
function warnUnsaved(line: BoundLine): void {
  const target = targetHere(line);
  if (!target || warned.has(lineKey(line))) return;
  warned.add(lineKey(line));
  const body = line.review ? 'Keep this page open. Restore the draft only if you wrote it.' : 'Keep this page open until the message is sent.';
  pushToast({ tone: 'error', title: 'This message could not be saved on this device', body, conversationId: target.conversationId }, 0);
}

/** Puts a line into storage, its picked files before it: true once storage holds it all. */
async function hold(line: BoundLine): Promise<boolean> {
  // A refusal the field took back while its files were being saved must not return: its words would come twice.
  const over = () => !!line.refused && !waiting.has(lineKey(line));
  try {
    if (!line.attachments.some((file) => isLocalFile(file.fileId))) return over() || await box.put(line);
    return await withPickedLock(async () => {
      for (const file of line.attachments) {
        if (!ownFiles(line.attachments, line.chatRef)) throw new Error('Waiting for this device.');
        if (isLocalFile(file.fileId)) await saveLocalFile(file.fileId);
      }
      if (!ownFiles(line.attachments, line.chatRef)) throw new Error('Waiting for this device.');
      return over() || box.put(line);
    });
  } catch (error) {
    if (over()) return true;
    // A file nobody can read never goes out: the words are kept and come back to the field without it.
    if (error instanceof UploadRefused && ownFiles(line.attachments, line.chatRef)) return box.put({ ...line, refused: line.refused ?? notSentText(error) });
    // Stay sendable here. Never release the draft or recordings on the strength of a dangling chip.
    box.keepHere(line);
    return false;
  }
}

/** Failed writes keep a recovery copy in memory. Retry the handoff, not messages.send. */
const unsaved = new Set<string>();
const returned = new Set<string>();

async function keepRefusals(): Promise<void> {
  for (const key of [...unsaved]) {
    const line = await box.get(key);
    if (!line?.refused || await hold(line)) unsaved.delete(key);
  }
}

async function removeRefusal(key: string): Promise<void> {
  const line = await box.get(key);
  if (!line?.refused || lineKey(line) !== key) return;
  leave(line);
  returned.delete(key);
  unsaved.delete(key);
  await box.remove(key);
}

/** One queue for all chats: their lines are sent side by side, what comes back is kept, read and handed over strictly in turn. */
const handbacks = box.delivery(async (entry) => {
  const key = lineKey(entry), target = targetHere(entry);
  if (!entry.refused || !target) return 'refused';
  const line = { ...entry, ...target };
  const back = await withoutLost(line);
  for (let ready: Promise<void> | undefined; ready !== draftsReady();) { ready = draftsReady(); await ready; }
  const stored = await box.get(key); // another page may already have handed this line back
  if (!back || !stored || !canReturn(stored) || lineKey(stored) !== key || !here(line)) return 'refused';
  const scope = draftScope(), field = draftFor(line.conversationId);
  const same = () => here(line) && draftFor(line.conversationId) === field;
  const bare = isBare(back);
  if (!returned.has(key) && !field.peek().returnedIds?.includes(line.id)) {
    if (!bare) giveBack(back);
    else pushToast({ tone: 'error', title: 'This message could not be sent', body: back.refused, conversationId: line.conversationId }, 0);
  }
  returned.add(key);
  releases.delete(key); // its recordings are the field's again, not a delayed queueLine's to drop
  const pieces = await returnPieces(line, scope);
  if (!same()) return 'refused';
  if ((bare || await saveDraftLocally(line.conversationId)) && pieces && same()) {
    await removeRefusal(key);
    void releaseChatFiles(line.attachments, line.id, line.chatRef).catch(() => undefined);
  } else warnUnsaved(line);
  return 'refused';
}, {
  // Wait for this session's saved fields to be read before merging, never hold the lock while saving.
  async list() {
    await keepRefusals();
    const lines = await withPickedLock(() => box.list());
    const queue = [...waiting.values(), ...lines].filter((line) => !line.refused);
    const back: BoundLine[] = [];
    for (const line of lines) {
      if (!canReturn(line)) continue;
      const next = queue.find((item) => item.recordKey === line.recordKey && item.returnedIds?.includes(line.id));
      if (!next) back.push(line);
      else if (!releases.has(lineKey(next))) await removeRefusal(lineKey(line)); // sent again already, within that line
    }
    return back;
  },
  retain: () => true,
});

/** What became of the lines a queueLine call still waits to hear about. */
const outcomes = new Map<string, Delivered>();

async function still(entry: BoundLine): Promise<BoundLine | undefined> {
  const key = lineKey(entry), line = await box.get(key);
  if (line && lineKey(line) === key && line.chatRef === entry.chatRef && !line.refused) return line;
  if (line?.refused) place(line); else leave(entry);
  return undefined;
}

/** One try of one line (the outbox's loop calls it, so never two of the same line at once). */
async function tryLine(entry: BoundLine): Promise<Delivered> {
  if (entry.refused) return 'waiting'; // last only to bring the round back for a failed handoff
  if (paused.get(lineKey(entry)) === sessionConnection()) return 'paused';
  const line = await still(entry);
  if (!line) return 'refused';
  const key = lineKey(line);
  const outcome = await attempt(line);
  if (outcomes.has(key)) outcomes.set(key, outcome);
  if ((outcome === 'waiting' || outcome === 'paused') && releases.has(key)) {
    const now = await still(line);
    if (now && waiting.has(key) && await hold(now) && waiting.has(key)) letGo(key);
  }
  return outcome;
}

const connected = () => authorConnected() && !!session.peek()?.chatRefs;

async function attempt(entry: BoundLine): Promise<Delivered> {
  const target = targetHere(entry), connection = session.peek();
  if (!target || !connected() || !connection || (connection.kind === 'person' && !connection.person?.id)) return 'waiting';
  const line = { ...entry, ...target }, link = sessionConnection(), scope = pickedScope();
  // The bound record belongs to the real author; the RPC projects every sender's own lines to HUMAN_ID.
  const check = () => {
    if (link !== sessionConnection() || scope !== pickedScope() || !here(line) || !authorConnected()) {
      throw new RpcError({ code: 'unavailable', message: 'Waiting for the connection.' });
    }
    checkChatTarget(target);
    if (line.roomPublished !== audienceOf(line, conversations.peek())) {
      throw new RpcError({ code: 'conflict', message: AUDIENCE_CHANGED });
    }
  };
  mark(line, undefined);
  try {
    check();
    const params = await withFiles(line, target, check);
    check();
    const message = await rpc.call('messages.send', params);
    if (message?.id === line.id && message.state === 'final' && message.authorKind === 'human' && message.authorId === HUMAN_ID
      && message.conversationId === target.conversationId && message.meta?.chatRef === line.chatRef) {
      settle(line, message);
      return 'sent';
    }
  } catch (error) {
    if (error instanceof RpcError && error.code === 'conflict' && error.data.message === AUDIENCE_CHANGED) {
      return refuse(line, AUDIENCE_CHANGED, true);
    }
    if (error instanceof RpcError && error.code === 'forbidden' && typeof error.data.details?.agentId === 'string') {
      return refuse(line, 'Not sent: an agent was using this screen. Your message is back in the field.', true);
    }
    // A member's old address can be missing or unreadable before the PC even checks the reference.
    if (!(connection.kind === 'person' && error instanceof RpcError && error.code === 'not_found')) {
      if (refusal(error)) return refuse(line, notSentText(error));
      mark(line, 'waiting');
      return 'waiting';
    }
  }
  if (link === sessionConnection() && here(line)) paused.set(lineKey(line), link);
  mark(line, 'waiting');
  return 'paused';
}

/** Persist even a late refusal under the original identity. Its author may already be gone. */
async function refuse(line: BoundLine, reason: string, review?: true): Promise<Delivered> {
  if (!(await still(line))) return 'refused';
  const key = lineKey(line), back = { ...line, refused: reason, review };
  place(back);
  const kept = await (releases.has(key) ? hold(back) : box.put(back));
  if (!kept && waiting.has(key)) { unsaved.add(key); warnUnsaved(back); } // else another chat's round gave it back meanwhile
  releases.delete(key);
  await handbacks.run();
  if (returned.has(key) || unsaved.has(key)) void flush().catch(() => undefined);
  return 'refused';
}

/** A line an older version left (earlier-unsent.ts): kept and offered, never sent; true once storage holds it. */
export async function adoptLine(line: OutboxLine): Promise<boolean> {
  if (!valid(line) || !line.refused || !line.review) return false;
  place(line);
  return hold(line);
}

/**
 * Each chat's oldest first, the chats side by side: this list is read for each of them. A refusal needs a field, not a connection.
 * A chat without an address waits for the summaries to change.
 */
const delivery = box.delivery(tryLine, {
  async list() {
    // A background read begun offline must not race the next connection’s own round.
    const link = connected() ? sessionConnection() : undefined;
    let lines = await box.list();
    for (const line of lines) place(line);
    if (unsaved.size || lines.some(canReturn)) { await handbacks.run(); lines = await box.list(); }
    const stuck = lines.filter((line) => canReturn(line) || unsaved.has(lineKey(line)));
    const ready = link === sessionConnection() && connected() ? lines.filter((line) => !line.refused && targetHere(line)) : [];
    return [...ready, ...stuck.slice(0, 1)];
  },
  queueKey: (line) => line.refused ? '' : line.recordKey, // a storage retry also runs behind a paused line
  retain: () => true, // settle and handbacks remove entries only after the handoff
  connected,
});
const flush = (): Promise<void> => delivery.run();

/** The last line of each chat still being kept (queueLine). */
const preparing = new Map<string, Promise<void>>();

/** Shows the line at once, keeps it and gives it to the PC; true once a PC has confirmed it. */
export async function queueLine(entry: OutboxLine, kept?: () => void): Promise<boolean> {
  if (!valid(entry) || !here(entry)) return false;
  const roomPublished = audienceOf(entry, conversations.peek());
  const line = roomPublished ? { ...entry, roomPublished } : entry, scope = draftScope(), key = lineKey(line);
  if (waiting.has(key)) return false;
  const taken: string[] = [];
  outcomes.set(key, 'waiting');
  releases.set(key, () => {
    for (const chip of taken) void takeStore.drop(chip, scope, line.chatRef);
    kept?.(); // emptyForSend owns the original field and revisions, never the number now
  });
  place(line);
  // A chat's lines are kept in order even when its number changes while reading its recordings.
  const turn = preparing.get(line.recordKey);
  const prepared = (async () => {
    await turn;
    const held = { ...line.held };
    for (const { fileId } of line.attachments) {
      const chip = heldKey(fileId);
      if (!chip || held[fileId]) continue;
      const piece = await takeStore.take(chip, scope, line.chatRef);
      if (piece) { held[fileId] = piece.blob; taken.push(chip); }
    }
    return hold(taken.length ? { ...line, held } : line);
  })();
  const tail = prepared.then(() => undefined, () => undefined);
  preparing.set(line.recordKey, tail);
  void tail.then(() => { if (preparing.get(line.recordKey) === tail) preparing.delete(line.recordKey); });
  if (await prepared) letGo(key);
  else if (releases.has(key)) warnUnsaved(line);
  await delivery.run(line.recordKey);
  const outcome = outcomes.get(key);
  outcomes.delete(key);
  if (outcome === 'waiting' || outcome === 'paused') mark(line, 'waiting');
  return outcome === 'sent';
}

let started = false;

/** On reload, draw offline too. On every author or address change first remove any stale previews synchronously. */
export function startChatOutbox(): void {
  if (started) return;
  started = true;
  delivery.start();
  startDraftSaves();
  shownConversationId.subscribe(offerReview);
  const refresh = () => {
    hideOthersTranscribing();
    let moved = false;
    for (const line of waiting.values()) if (place(line)) moved = true;
    return moved;
  };
  conversations.subscribe(() => { if (refresh()) void flush().catch(() => undefined); });
  let previous: string | undefined;
  session.subscribe(() => {
    const current = JSON.stringify([draftScope(), pickedScope()]);
    if (previous === current) return;
    previous = current;
    returned.clear(); // another field: it says itself which refusals it holds (Draft.returnedIds)
    refresh();
    void flush().catch(() => undefined);
  });
  negotiated.subscribe((info) => { if (info) void flush().catch(() => undefined); });
}
