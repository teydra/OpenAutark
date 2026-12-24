// Per-chat composer drafts: text, attachments, the message level and the reply (both in memory only), kept across
// navigation and saved through ui.saveDraft (debounced 600 ms; flushed on chat switch/unload). A save the PC has not
// answered is this device's row 'owner-draft:<chat>' (pwa/idb.ts): it goes again after every (re)connect, and after a reload it
// is the field again (startDraftSaves), so an emptied field never comes back from an older save.
// A member's draft is browser-only (ui.saveDraft is not open to members): its row 'person-draft:<person>:<chat>' is the only copy.
// Two windows of this device share these rows, and neither sees the other's field. So every save has a revision, and a window
// removes or empties only what it knows: its own saves, the row its field came from, and what the PC held when it asked. Which save
// the PC took last stays as 'draft-answered:<row>' (its revision and time, no words). Between two texts the later write wins.
// A Send hands this very Draft to the chat outbox (composer/send.ts, chat/pending-sends.ts). A 'local:' key (the quick
// composer) is kept in memory only. Dictated text keeps its hidden marks in memory (draft-marks.ts); a text change moves them, and a
// recording of the old words is no longer theirs (draft-speech.ts).
// The Signal<Draft> here is the only place a draft lives on the page: saved drafts seed it (seedDrafts – a field changed
// here wins), the chat list's preview reads it (draftText) and the device copy keeps it (heldDrafts).
// Owns: the draft map and persistence. Never: sends messages, or repeats a save the runtime refused.

import { computed, signal } from '@preact/signals';
import type { ReadonlySignal, Signal } from '@preact/signals';
import type { SessionInfo } from '../../../shared/api/methods.ts';
import type { Attachment, MessageLevel } from '../../../shared/model/chat.ts';
import type { TextMarks } from '../../../shared/voice/marks.ts';
import { newId } from '../../../shared/ids.ts';
import { serialQueue } from '../../../shared/serial.ts';
import { idbChange } from '../../pwa/idb.ts';
import { authorConnected, localAuthor } from '../../lib/draft-author.ts';
import { platform } from '../../lib/platform.ts';
import { can, negotiated, session } from '../../lib/session.ts';
import { Outbox, pageStorage, type Delivered } from '../../lib/outbox.ts';
import { RpcError, rpc } from '../../lib/rpc.ts';
import { shiftMarks } from './draft-marks.ts';
import { forgetRecording } from './draft-speech.ts';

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

/** What this page knew of a chat's saved draft when its field was first changed here: all the PC held at `asOf`, and the row it came from. */
interface Seen { asOf: number; rev?: string }

/** Keep fields, pending timers and recovery in the same scope: a reconnect must never replay a member's
 * field with an owner's queued save for the same chat. A paired device shares its owner's drafts. */
const fields = (prefix: string, person?: string) => ({
  prefix, person, map: new Map<string, Signal<Draft>>(), timers: new Map<string, ReturnType<typeof setTimeout>>(),
  untouched: new Set<string>(), // a newer save may replace these fields (seedDrafts)
  asOf: Date.now(), // the untouched fields show the PC's drafts of this moment (seedDrafts moves it)
  seen: new Map<string, Seen>(),
});
type Fields = ReturnType<typeof fields>;
// Pre-scope "draft:" could have come from anyone. Keep those rows intact, never replay them as the owner.
const owner = fields('owner-draft:');
/** A member's drafts never enter the owner's rows, even on a downgrade. No identity: no rows at all. */
const members = new Map<string, Fields>();
const active = computed(() => {
  const here = session.value;
  if (here ? here.kind !== 'person' : platform === 'desktop') return owner;
  const person = here?.person?.id ?? '';
  if (!members.has(person)) members.set(person, fields(person && `person-draft:${encodeURIComponent(person)}:`, person));
  return members.get(person)!;
});

/** The field is the person's from here on: no saved draft replaces it, and what it may empty stays what it showed until now. */
function touch({ untouched, seen, asOf }: Fields, conversationId: string): void {
  untouched.delete(conversationId);
  if (!seen.has(conversationId)) seen.set(conversationId, { asOf });
}

/** Each company has its own IndexedDB (desktop userData or the pairing's origin).
 * Inside it an unknown PWA identity has no persistent keys, even before the first session answer. */
export function draftScope(): string {
  return localAuthor();
}

/** The last session may still show its fields offline. Don't queue their bytes onto an unknown next connection, on the desktop either. */
export function draftConnected(): boolean {
  return authorConnected();
}

/** Bumped when a chat's draft appears, so a reader of a chat that had none (draftText, heldDrafts) hears of it. */
const entries = signal(0);
const SAVE_DELAY = 600;
const LOCAL_PREFIX = 'local:';

function addDraft(conversationId: string, draft: Draft): Signal<Draft> {
  const entry = signal(draft);
  active.peek().map.set(conversationId, entry);
  entries.value = entries.peek() + 1;
  return entry;
}

/** The chat's draft; a chat without one starts empty (a saved one arrives through seedDrafts, also after this call). */
export function draftFor(conversationId: string): Signal<Draft> {
  const { map, untouched } = active.value;
  const entry = map.get(conversationId);
  if (entry) return entry;
  untouched.add(conversationId);
  return addDraft(conversationId, { text: '', attachments: [], level: 'normal', secrets: [] });
}

/** The chat's draft text as its field holds it now (the chat list's "Draft: …"): reactive, also before the chat has a draft. */
export function draftText(conversationId: string): string {
  const { map } = active.value;
  const entry = map.get(conversationId);
  if (entry) return entry.value.text;
  void entries.value;
  return '';
}

/** The same file as shown: id and the metadata a refresh can change (the displayed name above all). */
const sameFile = (a: Attachment, b: Attachment) => a.fileId === b.fileId && a.name === b.name && a.mime === b.mime && a.size === b.size
  && a.width === b.width && a.height === b.height && a.durationMs === b.durationMs;

/** The connection whose saved drafts the fields hold (seedDrafts). A lost one takes its word along. */
const seededBy = signal<SessionInfo | null>(null);
/** When this connection was agreed: the PC is asked for its drafts after it (store.loadAll), so its answer holds every save it had taken by then. */
let askedAt = 0;
negotiated.subscribe((info) => { if (info) askedAt = Date.now(); else seededBy.value = null; });

/** The fields hold what this person's PC had saved, asked over this very connection. Until then a chat's saved words may still be on their way. */
export const draftsSeeded: ReadonlySignal<boolean> = computed(() => !!negotiated.value && negotiated.value === session.value && seededBy.value === negotiated.value);

/** Whether a file missing in this chat's field is missing in its draft. A member's rows here are the only copy (draftsReady);
 * the owner's untouched field may still wait for the PC's drafts, so what looks missing there may arrive in a moment. */
export function draftKnown(conversationId: string): boolean {
  const { person, untouched } = active.peek();
  return !!person || !untouched.has(conversationId) || draftsSeeded.peek();
}

/**
 * Saved drafts – the PC's (ui.state, at every load: store.loadAll) or this device's copy (at start: pwa/device-copy.ts; it names
 * whose drafts it holds) – become the draft of every chat nobody changed on this page: a newer save replaces an older one, a chat
 * the save leaves out is empty again. A draft changed here, or the save a reload left in the outbox (startDraftSaves), is never overwritten.
 */
export function seedDrafts(saved: SavedDrafts & { draftScope?: string }): void {
  const scope = active.peek(), { map, untouched } = scope;
  if (saved.draftScope === undefined && negotiated.peek() && negotiated.peek() === session.peek()) {
    scope.asOf = askedAt;
    seededBy.value = negotiated.peek();
  }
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
  for (const [id, entry] of active.value.map) {
    if (id.startsWith(LOCAL_PREFIX)) continue; // no chat
    const { text, secrets, attachments } = entry.value;
    if (text) held.drafts[id] = text;
    if (secrets?.length) held.secretDrafts[id] = secrets;
    if (attachments.length) held.draftFiles[id] = attachments;
  }
  return held;
}

/** A saved draft as this device keeps it: the owner's until the PC answers, a member's for good. */
interface DraftSave {
  conversationId: string;
  at: number;
  /** Which save this is, across windows; rows of older versions have none. */
  rev?: string;
  text: string;
  attachments: Attachment[];
  secrets?: string[];
}
const isSave = (value: unknown): value is DraftSave => {
  const save = value as Partial<DraftSave> | null | undefined;
  return typeof save?.conversationId === 'string' && typeof save.text === 'string' && Array.isArray(save.attachments);
};

/** The save the PC took last from this device, in place of its row. */
interface Answered { rev: string; at: number }

const PAGE = newId('req') + '/';
let count = 0;
const revOf = (save: DraftSave): string => save.rev ?? `at:${save.at}`;

/** Whether this page may empty or remove what is saved. Otherwise it is newer than the page's field: another window wrote it. */
function knows(seen: Seen | undefined, row: DraftSave | undefined, answered: Answered | undefined): boolean {
  const mine = (rev: string) => rev.startsWith(PAGE) || rev === seen?.rev;
  if (row) return mine(revOf(row));
  return !answered || mine(answered.rev) || answered.at < (seen?.asOf ?? 0);
}

/** This page's writes of draft rows, one after another. */
const inLine = serialQueue();

/** Reads rows, then writes (undefined: deletes) or declines, with no other window in between. A test's map has no transactions. */
async function change(keys: string[], choose: (rows: unknown[]) => Array<[string, unknown]> | undefined): Promise<void> {
  if (typeof globalThis.indexedDB?.open === 'function') return void await idbChange(keys, choose);
  if (!pageStorage) return;
  const rows: unknown[] = [];
  for (const key of keys) rows.push(await pageStorage.get(key));
  for (const [key, value] of choose(rows) ?? []) await (value === undefined ? pageStorage.remove(key) : pageStorage.set(key, value));
}

const rowKey = (scope: Fields, conversationId: string) => scope.prefix + conversationId;
const answeredKey = (scope: Fields, conversationId: string) => 'draft-answered:' + rowKey(scope, conversationId);
const isAnswered = (value: unknown): value is Answered => typeof (value as Answered | undefined)?.rev === 'string';

/** Saves this device's storage took: only of these a missing or foreign row says that another window went on. */
const stored = new WeakSet<DraftSave>();

/**
 * Keeps a save on this device. An emptied field empties only a draft this page knows: 'newer' leaves another window's words and
 * files where they are, here and on the PC. 'failed': the storage refused.
 */
async function store(scope: Fields, save: DraftSave): Promise<'kept' | 'newer' | 'failed'> {
  if (!pageStorage) return 'kept';
  const kv = pageStorage, id = save.conversationId, key = rowKey(scope, id), seen = scope.seen.get(id);
  let newer = false;
  try {
    await inLine(() => !isBlank(save) ? kv.set(key, save) : change([key, answeredKey(scope, id)], ([row, answered]) => {
      const there = isSave(row) ? row : undefined;
      newer = !(there && isBlank(there)) && !knows(seen, there, isAnswered(answered) ? answered : undefined);
      return newer ? undefined : [[key, save]];
    }));
  } catch {
    return 'failed';
  }
  if (newer) return 'newer';
  stored.add(save);
  return 'kept';
}

/** What of a draft is saved. */
const savedPart = (draft: Pick<Draft, 'text' | 'attachments' | 'secrets'>) => ({ text: draft.text, attachments: draft.attachments, ...(draft.secrets?.length ? { secrets: draft.secrets } : {}) });

const saveOf = (conversationId: string, draft: Draft): DraftSave => ({ conversationId, at: Date.now(), rev: PAGE + ++count, ...savedPart(draft) });

/** The owner's newest save of each chat that no PC has answered: a try for an older one never removes it. */
const latest = new Map<string, DraftSave>();
/** Another window's draft is newer: this save goes nowhere. */
function forget(save: DraftSave): false {
  if (latest.get(save.conversationId) === save) latest.delete(save.conversationId);
  return false;
}

/**
 * One try, at once from persist and again by the outbox's loop: the draft as it is now (a change since the entry was written is
 * the newer save). A refusal or an answered failure is not repeated; only a lost link waits – and so does a try whose save a
 * newer one of this page replaced meanwhile.
 */
async function trySave(save: DraftSave): Promise<{ outcome: Delivered; confirmed: boolean }> {
  if (latest.get(save.conversationId) !== save || active.peek() !== owner || !draftConnected() || !can('ui.saveDraft')) return { outcome: 'waiting', confirmed: false };
  const draft = owner.map.get(save.conversationId)?.peek() ?? save;
  let outcome: Delivered = 'sent';
  try {
    await rpc.call('ui.saveDraft', { conversationId: save.conversationId, ...savedPart(draft) });
  } catch (error) {
    outcome = !draftConnected() || active.peek() !== owner || error instanceof RpcError && error.code === 'unavailable' && rpc.status.peek() !== 'open' ? 'waiting' : 'refused';
  }
  // A newer save owns the row, but Attach still needs this particular answer.
  const confirmed = outcome === 'sent';
  if (latest.get(save.conversationId) !== save) return { outcome: 'waiting', confirmed };
  if (outcome !== 'waiting') latest.delete(save.conversationId);
  return { outcome, confirmed };
}

/** The PC answered: the row goes, unless this page or another window wrote a newer one meanwhile. */
async function settle(save: DraftSave, confirmed: boolean): Promise<void> {
  if (!pageStorage) return;
  const id = save.conversationId, key = rowKey(owner, id), mark = answeredKey(owner, id);
  const remove = (answered: boolean) => inLine(() => change([key, mark], ([row, last]) => {
    const seen = owner.seen.get(id);
    if (latest.has(id) || isSave(row) && !knows(seen, row, undefined)) return undefined;
    // This answer may be a late one: a draft the PC took from another window since this save was written is the newer, and stays unknown here.
    const passed = isAnswered(last) && last.at >= save.at && !knows(seen, undefined, last);
    return [[key, undefined], ...(answered && !passed ? [[mark, { rev: revOf(save), at: Date.now() } satisfies Answered] as [string, unknown]] : [])];
  }));
  // A full storage may refuse even the mark; the row must go all the same, or it would come back as the field.
  await remove(confirmed).catch(() => remove(false)).catch(() => undefined);
}

/** Tries a save now; true once the PC has it. */
function deliver(save: DraftSave): Promise<boolean> {
  return trySave(save).then(({ outcome, confirmed }) => {
    if (outcome !== 'waiting') void settle(save, confirmed);
    return confirmed;
  }, () => false);
}

/** While this save waited for a connection, another window kept or delivered a newer draft of the chat. */
async function overtaken(save: DraftSave): Promise<boolean> {
  if (!pageStorage || !stored.has(save)) return false;
  try {
    const id = save.conversationId;
    const row = await pageStorage.get(rowKey(owner, id)), answered = await pageStorage.get(answeredKey(owner, id));
    return !knows(owner.seen.get(id), isSave(row) ? row : undefined, isAnswered(answered) ? answered : undefined);
  } catch {
    return false;
  }
}

// Only the owner's saves have a delivery loop. It keeps nothing itself: the rows change in `store` and `settle` alone.
// Replay only after restore has identified this page's pending entries. A chat with a pending change saves it anyway.
const sender = new Outbox<DraftSave>({ prefix: owner.prefix, key: (save) => save.conversationId, at: (save) => save.at, valid: isSave }, null).delivery(async (save) => {
  if (await overtaken(save)) {
    forget(save);
    return 'refused';
  }
  const { outcome, confirmed } = await trySave(save);
  if (outcome !== 'waiting') await settle(save, confirmed);
  return outcome;
}, {
  list: async () => active.peek() !== owner || !draftConnected() || !can('ui.saveDraft') ? []
    : [...latest.values()].filter((save) => !owner.timers.has(save.conversationId)).sort((a, b) => a.at - b.at),
});
sender.start();
negotiated.subscribe((info) => {
  if (info && info.kind !== 'person' && latest.size) void sender.run().catch(() => undefined);
});

/** True only once the PC (or, for a member, the browser's disk) has the draft. `leaving`: the page closes, nothing can wait. */
function persist(conversationId: string, scope = active.peek(), leaving = false): Promise<boolean> {
  scope.timers.delete(conversationId);
  const draft = scope.map.get(conversationId)?.peek();
  if (!draft || scope.person === '' || conversationId.startsWith(LOCAL_PREFIX)) return Promise.resolve(false); // 'local:' is no chat: the drafts table would refuse it
  const save = saveOf(conversationId, draft);
  if (scope === owner) latest.set(conversationId, save);
  const kept = store(scope, save); // before anything goes out: a reload or a lost link must not lose it
  // The local entry, including an emptied field, wins over a stale device snapshot at the next start.
  if (scope !== owner) return kept.then((outcome) => !!pageStorage && outcome === 'kept');
  if (leaving || !pageStorage || !isBlank(save)) return deliver(save);
  return kept.then((outcome) => outcome === 'newer' ? forget(save) : deliver(save));
}

/** Attach needs a confirmed save, even on a retry when the chip is already in the field. */
export function saveDraftNow(conversationId: string): Promise<boolean> {
  const { timers } = active.peek();
  clearTimeout(timers.get(conversationId));
  return persist(conversationId);
}

/**
 * Writes the field as it is now to this device alone, without waiting for a PC: true once its storage holds it (or there is none).
 * The owner's save goes to the PC from there. Whoever deletes another copy of the words waits for this.
 */
export async function saveDraftLocally(conversationId: string): Promise<boolean> {
  const scope = active.peek(), { person, map, timers } = scope;
  clearTimeout(timers.get(conversationId));
  timers.delete(conversationId);
  const draft = map.get(conversationId)?.peek();
  if (!draft || person === '' || conversationId.startsWith(LOCAL_PREFIX)) return false;
  const save = saveOf(conversationId, draft);
  if (scope === owner) latest.set(conversationId, save);
  const outcome = await store(scope, save);
  if (outcome === 'newer') forget(save); // an empty field: nothing of it is lost
  if (scope === owner) void sender.run().catch(() => undefined);
  return outcome !== 'failed';
}

let savesStarted = false;
let restoring = Promise.resolve();

/** Wait for this identity's local draft before deciding a missing chip needs recovery. */
export function draftsReady(): Promise<void> {
  return restoring;
}

/**
 * At page start (chat/pending-sends.ts startChatOutbox): the saves a reload left are the field again – they are newer than
 * anything a PC or this device's copy holds – and go to the PC with the next connect.
 */
export function startDraftSaves(): void {
  if (savesStarted) return;
  savesStarted = true;
  const restore = async (scope: Fields) => {
    const rows = await pageStorage?.values(scope.prefix).catch(() => []) ?? []; // not in line: a slow read holds no save back
    const { map, untouched, seen } = scope;
    if (active.peek() !== scope) return;
    const kept = rows.filter(isSave).sort((a, b) => a.at - b.at);
    for (const save of kept) {
      const id = save.conversationId;
      if (map.has(id) && !untouched.has(id)) continue; // changed here since start (a save of it may be answered already): it wins
      stored.add(save);
      if (scope === owner) latest.set(id, save);
      const draft: Draft = { text: save.text, attachments: save.attachments, level: 'normal', secrets: save.secrets ?? [] };
      const entry = map.get(id);
      untouched.delete(id);
      seen.set(id, { asOf: scope.asOf, rev: revOf(save) });
      if (entry) entry.value = { ...draft, ...(entry.peek().replyTo ? { replyTo: entry.peek().replyTo } : {}) };
      else addDraft(id, draft);
    }
    if (scope === owner && kept.length && rpc.status.peek() === 'open') void sender.run().catch(() => undefined);
  };
  // A phone can start with a cached member and only later become an owner's device (or the other way round).
  active.subscribe((scope) => {
    restoring = scope.prefix ? restore(scope) : Promise.resolve();
  });
}

export function updateDraft(conversationId: string, patch: Partial<Draft>): void {
  const scope = active.peek(), { timers } = scope;
  const entry = draftFor(conversationId);
  touch(scope, conversationId);
  const current = entry.value;
  const moved = patch.text !== undefined && !('marks' in patch) && current.marks ? { marks: shiftMarks(current.text, patch.text, current.marks) } : {};
  if (patch.text !== undefined && patch.text !== current.text) forgetRecording(conversationId);
  entry.value = { ...current, ...patch, ...moved };
  clearTimeout(timers.get(conversationId));
  timers.set(conversationId, setTimeout(() => persist(conversationId, scope), SAVE_DELAY));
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
export function flushDraft(conversationId: string, scope = active.peek(), leaving = false): void {
  const { timers } = scope;
  if (!timers.has(conversationId)) return;
  clearTimeout(timers.get(conversationId));
  void persist(conversationId, scope, leaving);
}

/** Android's silent restart must also preserve drafts in chats that are not on screen (including local ones). */
export function hasRestartDraft(): boolean {
  for (const entry of active.value.map.values()) {
    const draft = entry.peek();
    if (draft.text || draft.attachments.length || draft.secrets?.length || draft.replyTo || draft.level !== 'normal') return true;
  }
  return false;
}

/** The page closes or restarts: flushes queued saves across chats, including chats no longer open. */
export function flushAllDrafts(): void {
  for (const scope of [owner, ...members.values()]) {
    for (const id of [...scope.timers.keys()]) flushDraft(id, scope, true);
  }
}

export function clearDraft(conversationId: string): void {
  emptyDraft(conversationId);
  persist(conversationId);
}

/**
 * The chat outbox holds the sent line: the saved draft is emptied – unless the field holds newer text (its own save is pending). A reply
 * picked or cancelled meanwhile replaced the empty draft but is no change of what was saved: the field's reply stays, the sent text goes.
 */
export function emptyForSend(conversationId: string): () => void {
  const scope = active.peek();
  const field = draftFor(conversationId);
  const empty = emptyDraft(conversationId);
  return () => {
    const now = field.peek();
    if (now === empty || (!scope.timers.has(conversationId) && !now.text && !now.attachments.length && !now.secrets?.length)) {
      persist(conversationId, scope);
    }
  };
}

/** Nothing in it to send: no words, files or secrets (a picked reply or level alone is nothing). */
export const isBlank = (draft: Pick<Draft, 'text' | 'attachments' | 'secrets'>): boolean => !draft.text.trim() && !draft.attachments.length && !draft.secrets?.length;

/** Empties the field now (a Send: the chat outbox holds the line); the saved draft stays until clearDraft. */
export function emptyDraft(conversationId: string): Draft {
  const scope = active.peek(), { timers } = scope;
  const empty: Draft = { text: '', attachments: [], level: 'normal' };
  draftFor(conversationId).value = empty;
  touch(scope, conversationId);
  clearTimeout(timers.get(conversationId));
  timers.delete(conversationId);
  return empty;
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushAllDrafts);
