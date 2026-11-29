// Per-chat composer drafts: text + attachments + the message level (B-050 K4: normal, important or
// silent – in memory only, back to normal once sent), kept across navigation and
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
// Owns: the draft map and persistence. Never: sends messages, or repeats a save the runtime refused.

import { signal } from '@preact/signals';
import type { Signal } from '@preact/signals';
import type { Attachment, MessageLevel } from '../../../shared/model/chat.ts';
import type { TextMarks } from '../../../shared/voice/marks.ts';
import { Outbox, type Delivered } from '../../lib/outbox.ts';
import { RpcError, rpc } from '../../lib/rpc.ts';
import * as store from '../../lib/store.ts';
import { shiftMarks } from './draft-marks.ts';

const { drafts, secretDrafts, draftFiles, loaded } = store;
/** The saved files of a chat's draft (store.ts draftFiles from ui.state). */
const savedFiles = (conversationId: string): Attachment[] => draftFiles.value[conversationId] ?? [];

export interface Draft {
  /** Vault references only, persisted with the draft and kept across chat navigation. */
  secrets?: string[];
  text: string;
  attachments: Attachment[];
  /** How loud the next message is (/important, /silent). */
  level: MessageLevel;
  /** C6: the id of the message this draft answers (sent as `replyTo`). */
  replyTo?: string;
  /** B-082: unsure places and dictated parts of `text` as spans – in memory only, never saved. */
  marks?: TextMarks;
}

const map = new Map<string, Signal<Draft>>();
const beforeLoad = new Set<string>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const SAVE_DELAY = 600;
const LOCAL_PREFIX = 'local:';

export function draftFor(conversationId: string): Signal<Draft> {
  const ready = loaded.value;
  let entry = map.get(conversationId);
  if (!entry) {
    entry = signal<Draft>({ text: drafts.value[conversationId] ?? '', attachments: savedFiles(conversationId), level: 'normal', secrets: secretDrafts.value[conversationId] ?? [] });
    map.set(conversationId, entry);
    if (!ready) beforeLoad.add(conversationId);
  }
  // Desktop restart-readiness reads a draft before the initial snapshot has arrived.
  // Hydrate that early placeholder once; subsequent edits keep their in-memory state.
  if (ready && beforeLoad.delete(conversationId) && !timers.has(conversationId)) {
    const { marks: _stale, ...early } = entry.peek(); // the saved text replaces it: its spans would not fit
    entry.value = { ...early, text: drafts.value[conversationId] ?? '', secrets: secretDrafts.value[conversationId] ?? [],
      attachments: early.attachments.length ? early.attachments : savedFiles(conversationId) };
  }
  return entry;
}

/** The store's copies of a draft (the chat list, the device copy read them). */
function mirror(conversationId: string, draft: Pick<Draft, 'text' | 'secrets'>): void {
  const next = { ...drafts.value, [conversationId]: draft.text };
  if (!draft.text) delete next[conversationId];
  drafts.value = next;
  secretDrafts.value = { ...secretDrafts.value, [conversationId]: draft.secrets ?? [] };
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
  mirror(conversationId, draft);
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
      if (timers.has(id) || latest.has(id)) continue; // written since start
      latest.set(id, save);
      void saves.put(save).catch(() => undefined); // into memory too: the outbox's loop hands this very entry back
      const draft: Draft = { text: save.text, attachments: save.attachments, level: 'normal', secrets: save.secrets ?? [] };
      const entry = map.get(id);
      if (entry) entry.value = { ...draft, ...(entry.peek().replyTo ? { replyTo: entry.peek().replyTo } : {}) };
      else map.set(id, signal(draft));
      beforeLoad.delete(id);
      mirror(id, draft);
    }
    if (kept.length && rpc.status.peek() === 'open') void sender.run().catch(() => undefined);
  });
}

export function updateDraft(conversationId: string, patch: Partial<Draft>): void {
  const entry = draftFor(conversationId);
  beforeLoad.delete(conversationId);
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

export function flushAllDrafts(): void {
  for (const id of [...timers.keys()]) flushDraft(id);
}

export function clearDraft(conversationId: string): void {
  emptyDraft(conversationId);
  persist(conversationId);
}

/** Empties the field now (a Send: the chat outbox holds the line); the saved draft stays until clearDraft. */
export function emptyDraft(conversationId: string): Draft {
  beforeLoad.delete(conversationId);
  const empty: Draft = { text: '', attachments: [], level: 'normal' };
  draftFor(conversationId).value = empty;
  clearTimeout(timers.get(conversationId));
  timers.delete(conversationId);
  return empty;
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushAllDrafts);
