// Per-chat composer drafts: text + attachments + the message level (B-050 K4: normal or
// important – in memory only, back to normal once sent), kept across navigation and
// persisted through ui.saveDraft (debounced 600 ms; flushed on chat switch/unload). Einfach-Runde 29.11.2026: a save the PC
// has not answered is an entry of the page's outbox ('draft:<chat>', one per chat, the latest – lib/outbox.ts): it goes again after every
// (re)connect with the draft as it is then (an attached take the runtime's blob clean-up waits for must reach the drafts
// table), and after a reload the entry is the field again (startDraftSaves) – so an emptied field (a Send) can never come back
// from an older save of the PC, and nothing has to compare saved drafts with waiting lines. A Send hands this very Draft
// object on to the chat outbox as the line (composer/send.ts, chat/pending-sends.ts). C6: the
// message a draft replies to (`replyTo`, set with setReply) is kept in memory only, too – through
// edits and an emptied field, until the reply is sent or cancelled; a refused send gives it back (chat/pending-sends.ts).
// B-054: a key starting with 'local:' (the quick composer's tasks/quick-post.ts QUICK_DRAFT_KEY) is no chat, so
// its draft is kept in memory only and never sent to ui.saveDraft.
// B-082: a draft starts with its saved files (ui.state draftFiles: a kept take survives a reload) and holds the hidden
// marks of its dictated text in memory only (draft-marks.ts; after a reload the text is just plain): a text change
// without new marks moves them along.
// Einfach-Runde 2 (30.11.2026, point 16): the Signal<Draft> here is the only place a draft lives on the page. The saved drafts
// (the PC's ui.state at every load, this device's copy at start) go straight into it (seedDrafts – a field changed here wins),
// the chat list's "Draft: …" preview reads it (draftText) and the device copy keeps it (heldDrafts); there is no store copy.
// Owns: the draft map and persistence. Never: sends messages, or repeats a save the runtime refused.

import { signal } from '@preact/signals';
import type { Signal } from '@preact/signals';
import type { Attachment, MessageLevel } from '../../../shared/model/chat.ts';
import type { TextMarks } from '../../../shared/voice/marks.ts';
import { Outbox, type Delivered } from '../../lib/outbox.ts';
import { RpcError, rpc } from '../../lib/rpc.ts';
import { shiftMarks } from './draft-marks.ts';

/** Saved drafts per chat, as ui.state and this device's copy give them. */
export interface SavedDrafts {
  drafts?: Record<string, string>;
  secretDrafts?: Record<string, string[]>;
  draftFiles?: Record<string, Attachment[]>;
}

/** The levels a person can send at; silent is the agents' and the system's only. */
export type SendLevel = Exclude<MessageLevel, 'silent'>;

export interface Draft {
  /** Vault references only, persisted with the draft and kept across chat navigation. */
  secrets?: string[];
  text: string;
  attachments: Attachment[];
  /** How loud the next message is (/important). */
  level: SendLevel;
  /** C6: the id of the message this draft answers (sent as `replyTo`). */
  replyTo?: string;
  /** B-082: unsure places and dictated parts of `text` as spans – in memory only, never saved. */
  marks?: TextMarks;
  /** 3.1.185: why the last Send was refused, in plain words – shown above the field until the next Send or a dismiss; in memory only, like `replyTo`. */
  notSent?: string;
}

const map = new Map<string, Signal<Draft>>();
/** Chats whose draft nobody changed on this page (the empty start, or what a save gave): a newer save replaces it (seedDrafts). */
const untouched = new Set<string>();
/** Bumped when a chat's draft appears, so a reader of a chat that had none (draftText, heldDrafts) hears of it. */
const entries = signal(0);
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const SAVE_DELAY = 600;
const LOCAL_PREFIX = 'local:';

function addDraft(conversationId: string, draft: Draft): Signal<Draft> {
  const entry = signal(draft);
  map.set(conversationId, entry);
  entries.value = entries.peek() + 1;
  return entry;
}

/** The chat's draft; a chat without one starts empty (a saved one arrives through seedDrafts, also after this call). */
export function draftFor(conversationId: string): Signal<Draft> {
  const entry = map.get(conversationId);
  if (entry) return entry;
  untouched.add(conversationId);
  return addDraft(conversationId, { text: '', attachments: [], level: 'normal', secrets: [] });
}

/** The chat's draft text as its field holds it now (the chat list's "Draft: …"): reactive, also before the chat has a draft. */
export function draftText(conversationId: string): string {
  const entry = map.get(conversationId);
  if (entry) return entry.value.text;
  void entries.value;
  return '';
}

/** The same file as shown: id and the metadata a refresh can change (the displayed name above all). */
const sameFile = (a: Attachment, b: Attachment) => a.fileId === b.fileId && a.name === b.name && a.mime === b.mime && a.size === b.size
  && a.width === b.width && a.height === b.height && a.durationMs === b.durationMs;

/**
 * Saved drafts – the PC's (ui.state, at every load: store.loadAll) or this device's copy (at start: pwa/device-copy.ts) – become
 * the draft of every chat nobody changed on this page: a newer save replaces an older one, a chat the save leaves out is empty
 * again. A draft changed here, or the save a reload left in the outbox (startDraftSaves), is never overwritten.
 */
export function seedDrafts(saved: SavedDrafts): void {
  const texts = saved.drafts ?? {}, secrets = saved.secretDrafts ?? {}, files = saved.draftFiles ?? {};
  for (const id of new Set([...Object.keys(texts), ...Object.keys(secrets), ...Object.keys(files), ...untouched])) {
    const entry = map.get(id);
    if (entry && !untouched.has(id)) continue;
    const next = { text: texts[id] ?? '', attachments: files[id] ?? [], secrets: secrets[id] ?? [] };
    if (!entry) {
      if (next.text || next.attachments.length || next.secrets.length) { untouched.add(id); addDraft(id, { ...next, level: 'normal' }); }
      continue;
    }
    const { marks: _stale, ...current } = entry.peek(); // a saved text replaces it: its spans would not fit
    const same = current.text === next.text && current.attachments.length === next.attachments.length && (current.secrets ?? []).length === next.secrets.length
      && current.attachments.every((file, i) => sameFile(file, next.attachments[i])) && (current.secrets ?? []).every((ref, i) => ref === next.secrets[i]);
    if (!same) entry.value = { ...current, ...next };
  }
}

/** Every chat's draft that holds something, in ui.state's shape (pwa/device-copy.ts keeps it): reactive. */
export function heldDrafts(): Required<SavedDrafts> {
  void entries.value;
  const held: Required<SavedDrafts> = { drafts: {}, secretDrafts: {}, draftFiles: {} };
  for (const [id, entry] of map) {
    if (id.startsWith(LOCAL_PREFIX)) continue; // no chat
    const { text, secrets, attachments } = entry.value;
    if (text) held.drafts[id] = text;
    if (secrets?.length) held.secretDrafts[id] = secrets;
    if (attachments.length) held.draftFiles[id] = attachments;
  }
  return held;
}

/** A save of a draft that no PC has answered yet: one outbox entry per chat, the latest. */
interface DraftSave {
  conversationId: string;
  at: number;
  text: string;
  attachments: Attachment[];
  secrets?: string[];
}

const saves = new Outbox<DraftSave>({
  prefix: 'draft:', key: (save) => save.conversationId, at: (save) => save.at,
  valid: (value): value is DraftSave => typeof (value as Partial<DraftSave> | null)?.conversationId === 'string' && typeof (value as DraftSave).text === 'string' && Array.isArray((value as DraftSave).attachments),
});

/** The newest save of each chat that no PC has answered (the entry the outbox holds): a try for an older one never removes it. */
const latest = new Map<string, DraftSave>();

/**
 * One try, at once from persist and again by the outbox's loop: the draft as it is now (a change since the entry was written is
 * the newer save). A refusal or an answered failure is not repeated; only a lost link waits – and so does a try whose save a
 * newer one replaced meanwhile (the outbox would drop the newer entry with it).
 */
async function trySave(save: DraftSave): Promise<Delivered> {
  const draft = map.get(save.conversationId)?.peek() ?? save;
  let outcome: Delivered = 'sent';
  try {
    await rpc.call('ui.saveDraft', { conversationId: save.conversationId, text: draft.text, attachments: draft.attachments, ...(draft.secrets?.length ? { secrets: draft.secrets } : {}) });
  } catch (error) {
    outcome = error instanceof RpcError && error.code === 'unavailable' && rpc.status.peek() !== 'open' ? 'waiting' : 'refused';
  }
  if (latest.get(save.conversationId) !== save) return 'waiting';
  if (outcome !== 'waiting') latest.delete(save.conversationId);
  return outcome;
}

// A call made while offline waits in rpc's queue; one already sent is rejected when the connection drops. A chat with a change pending saves it anyway.
const sender = saves.delivery(trySave, { list: async () => (await saves.list()).filter((save) => !timers.has(save.conversationId)) });
sender.start();

function persist(conversationId: string): void {
  timers.delete(conversationId);
  const draft = draftFor(conversationId).value;
  if (conversationId.startsWith(LOCAL_PREFIX)) return; // no chat: the drafts table would refuse it
  const save: DraftSave = { conversationId, at: Date.now(), text: draft.text, attachments: draft.attachments, ...(draft.secrets?.length ? { secrets: draft.secrets } : {}) };
  latest.set(conversationId, save);
  void saves.put(save).catch(() => undefined); // kept before anything goes out: a reload or a lost link must not lose it
  void trySave(save).then((outcome) => (outcome === 'waiting' ? undefined : saves.remove(conversationId))).catch(() => undefined);
}

let savesStarted = false;

/**
 * At page start (chat/pending-sends.ts startChatOutbox): the saves a reload left are the field again – they are newer than
 * anything a PC or this device's copy holds – and go to the PC with the next connect.
 */
export function startDraftSaves(): void {
  if (savesStarted) return;
  savesStarted = true;
  void saves.list().then((kept) => {
    for (const save of kept) {
      const id = save.conversationId;
      if (map.has(id) && !untouched.has(id)) continue; // changed here since start (a save of it may be answered already): it wins
      latest.set(id, save);
      void saves.put(save).catch(() => undefined); // into memory too: the outbox's loop hands this very entry back
      const draft: Draft = { text: save.text, attachments: save.attachments, level: 'normal', secrets: save.secrets ?? [] };
      const entry = map.get(id);
      untouched.delete(id);
      if (entry) entry.value = { ...draft, ...(entry.peek().replyTo ? { replyTo: entry.peek().replyTo } : {}) };
      else addDraft(id, draft);
    }
    if (kept.length && rpc.status.peek() === 'open') void sender.run().catch(() => undefined);
  });
}

export function updateDraft(conversationId: string, patch: Partial<Draft>): void {
  const entry = draftFor(conversationId);
  untouched.delete(conversationId);
  const current = entry.value;
  const moved = patch.text !== undefined && !('marks' in patch) && current.marks ? { marks: shiftMarks(current.text, patch.text, current.marks) } : {};
  entry.value = { ...current, ...patch, ...moved };
  clearTimeout(timers.get(conversationId));
  timers.set(conversationId, setTimeout(() => persist(conversationId), SAVE_DELAY));
}

/** C6: the next message of this chat answers `messageId` (null: no reply). Nothing to save – it is not persisted. */
export function setReply(conversationId: string, messageId: string | null): void {
  const entry = draftFor(conversationId);
  const next = { ...entry.value };
  if (messageId) next.replyTo = messageId;
  else delete next.replyTo;
  entry.value = next;
}

/** Writes a pending draft immediately (chat switch, window unload, before restart). */
export function flushDraft(conversationId: string): void {
  if (!timers.has(conversationId)) return;
  clearTimeout(timers.get(conversationId));
  persist(conversationId);
}

/** Android's silent restart must also preserve drafts in chats that are not on screen (including local ones). */
export function hasRestartDraft(): boolean {
  for (const entry of map.values()) {
    const draft = entry.peek();
    if (draft.text || draft.attachments.length || draft.secrets?.length || draft.replyTo || draft.level !== 'normal') return true;
  }
  return false;
}

/** Flushes queued saves across chats, including chats no longer open. */
export function flushAllDrafts(): void {
  for (const id of [...timers.keys()]) flushDraft(id);
}

export function clearDraft(conversationId: string): void {
  emptyDraft(conversationId);
  persist(conversationId);
}

/**
 * The chat outbox holds the sent line: the saved draft is emptied – unless the field holds newer text (its own save is pending). A reply
 * picked or cancelled meanwhile replaced the empty draft but is no change of what was saved: the field's reply stays, the sent text goes.
 */
export function clearSent(conversationId: string, empty: Draft): void {
  const now = draftFor(conversationId).peek();
  if (now === empty) clearDraft(conversationId);
  else if (!timers.has(conversationId) && !now.text && !now.attachments.length && !now.secrets?.length) persist(conversationId);
}

/** Empties the field now (a Send: the chat outbox holds the line); the saved draft stays until clearDraft. */
export function emptyDraft(conversationId: string): Draft {
  untouched.delete(conversationId);
  const empty: Draft = { text: '', attachments: [], level: 'normal' };
  draftFor(conversationId).value = empty;
  clearTimeout(timers.get(conversationId));
  timers.delete(conversationId);
  return empty;
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushAllDrafts);
