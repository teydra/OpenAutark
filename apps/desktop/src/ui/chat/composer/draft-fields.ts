// The composer's fields: the draft of every chat as this page shows it, kept apart for each session it may belong to. When a
// session ends its fields stay here for its own return, and the next one sees its own.
// The Signal<Draft> here is the only place a draft lives on the page: saved drafts seed it (seedDrafts – a field changed
// here wins), the chat list's preview reads it (draftText) and the device copy keeps it (heldDrafts).
// Owns: the fields in memory, and which stored rows belong to them. Never: storage or a call (draft.ts).

import { computed, signal } from '@preact/signals';
import type { ReadonlySignal, Signal } from '@preact/signals';
import type { SessionInfo } from '../../../shared/api/methods.ts';
import type { Attachment, MessageLevel } from '../../../shared/model/chat.ts';
import type { TextMarks } from '../../../shared/voice/marks.ts';
import { isLocalFile, ownFiles, pickedScope } from '../../lib/local-file-store.ts';
import { platform } from '../../lib/platform.ts';
import { negotiated, session } from '../../lib/session.ts';
import type { Seen } from './draft-rows.ts';
import type { DraftSave } from './draft-store.ts';

/** Saved drafts by chat, as ui.state and this device's copy give them. */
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
  /** 3.1.185: why the last Send was refused, or which file a restart cost, in plain words – shown above the field until the next Send or a dismiss; in memory only, like `replyTo`. */
  notSent?: string;
  /** The refused lines whose content already stands in this draft (chat/pending-sends.ts): kept on this device only, never sent. */
  returnedIds?: string[];
}

export const LOCAL_PREFIX = 'local:';

/** Keep fields, pending timers and recovery in the same scope: a reconnect must never replay a member's
 * field with an owner's queued save for the same chat, nor one pairing's words on another PC. */
const fields = (picked: string, prefix: string, person?: string) => ({
  /** Whose picked files these fields may hold (lib/local-file-store.ts). */
  picked,
  /** The rows of the drafts without a picked file (draft-rows.ts); '' while nobody is known: no rows at all. */
  prefix,
  /** A member: their drafts stay on this device. Undefined for the owner and the owner's paired devices, whose drafts the PC keeps. */
  person,
  map: new Map<string, Signal<Draft>>(), timers: new Map<string, ReturnType<typeof setTimeout>>(),
  untouched: new Set<string>(), // a newer save may replace these fields (seedDrafts)
  asOf: Date.now(), // the untouched fields show the PC's drafts of this moment (seedDrafts moves it)
  seen: new Map<string, Seen>(),
  /** The newest save of each chat that no PC has answered, or the one with picked files, which stays: a try for an older one never removes it. */
  latest: new Map<string, DraftSave>(),
});
export type Fields = ReturnType<typeof fields>;

/** Pre-scope "draft:<chat>" rows could have come from anyone and are never replayed. A device that names itself has rows of its own. */
function prefixOf(picked: string, person: string | undefined): string {
  if (person !== undefined) return person && `person-draft:${encodeURIComponent(person)}:`;
  return picked === 'owner' || picked === 'device:' ? 'owner-draft:' : `device-draft:${encodeURIComponent(picked)}:`;
}

/** The same file as shown: id and the metadata a refresh can change (the displayed name above all). */
const sameFile = (a: Attachment, b: Attachment) => a.fileId === b.fileId && a.name === b.name && a.mime === b.mime && a.size === b.size
  && a.width === b.width && a.height === b.height && a.durationMs === b.durationMs;

/** One page's fields; each window has its own. */
export function draftFields() {
  const scopes = new Map<string, Fields>();
  const active: ReadonlySignal<Fields> = computed(() => {
    const here = session.value, picked = pickedScope();
    const person = here ? here.kind === 'person' ? here.person?.id ?? '' : undefined : platform === 'desktop' ? undefined : '';
    const key = person === '' ? '' : picked;
    let scope = scopes.get(key);
    if (!scope) scopes.set(key, scope = fields(picked, prefixOf(picked, person), person));
    return scope;
  });

  /** Bumped when a chat's draft appears, so a reader of a chat that had none (draftText, heldDrafts) hears of it. */
  const entries = signal(0);
  function addDraft(conversationId: string, draft: Draft): Signal<Draft> {
    const entry = signal(draft);
    active.peek().map.set(conversationId, entry);
    entries.value = entries.peek() + 1;
    return entry;
  }

  /** The connection whose saved drafts the fields hold (seedDrafts). A lost one takes its word along. */
  const seededBy = signal<SessionInfo | null>(null);
  /** When this connection was agreed: the PC is asked for its drafts after it (store.loadAll), so its answer holds every save it had taken by then. */
  let askedAt = 0;
  negotiated.subscribe((info) => { if (info) askedAt = Date.now(); else seededBy.value = null; });

  /** The fields hold what this person's PC had saved, asked over this very connection. Until then a chat's saved words may still be on their way. */
  const draftsSeeded: ReadonlySignal<boolean> = computed(() => !!negotiated.value && negotiated.value === session.value && seededBy.value === negotiated.value);

  /** The chat's draft; a chat without one starts empty (a saved one arrives through seedDrafts, also after this call). */
  function draftFor(conversationId: string): Signal<Draft> {
    const { map, untouched } = active.value;
    const entry = map.get(conversationId);
    if (entry) return entry;
    untouched.add(conversationId);
    return addDraft(conversationId, { text: '', attachments: [], level: 'normal', secrets: [] });
  }

  return {
    active, draftFor, draftsSeeded,
    all: (): IterableIterator<Fields> => scopes.values(),

    /** The field is the person's from here on: no saved draft replaces it, and what it may empty stays what it showed until now. */
    touch({ untouched, seen, asOf }: Fields, conversationId: string): void {
      untouched.delete(conversationId);
      if (!seen.has(conversationId)) seen.set(conversationId, { asOf });
    },

    /** A save this device kept becomes the field, as after a reload; a reply picked meanwhile stays. */
    show(conversationId: string, draft: Draft): void {
      const { map, untouched } = active.peek(), entry = map.get(conversationId);
      untouched.delete(conversationId);
      if (!entry) addDraft(conversationId, draft);
      else entry.value = { ...draft, ...(entry.peek().replyTo ? { replyTo: entry.peek().replyTo } : {}) };
    },

    /** The chat's draft text as its field holds it now (the chat list's "Draft: …"): reactive, also before the chat has a draft. */
    draftText(conversationId: string): string {
      const entry = active.value.map.get(conversationId);
      if (entry) return entry.value.text;
      void entries.value;
      return '';
    },

    /** Whether a file missing in this chat's field is missing in its draft. A member's rows here are the only copy (draftsReady);
     * the owner's untouched field may still wait for the PC's drafts, so what looks missing there may arrive in a moment. */
    draftKnown(conversationId: string): boolean {
      const { person, untouched } = active.peek();
      return !!person || !untouched.has(conversationId) || draftsSeeded.peek();
    },

    /**
     * Saved drafts – the PC's (ui.state, at every load: store.loadAll) or this device's copy (at start: pwa/device-copy.ts; it names
     * whose drafts it holds) – become the draft of every chat nobody changed on this page: a newer save replaces an older one, a chat
     * the save leaves out is empty again. A draft changed here, or the save a reload left on this device (startDraftSaves), is never
     * overwritten, and a file picked under another session never shows.
     */
    seedDrafts(saved: SavedDrafts & { draftScope?: string }): void {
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
        if (!ownFiles(next.attachments)) continue;
        if (!entry) {
          if (next.text || next.attachments.length || next.secrets.length) { untouched.add(id); addDraft(id, { ...next, level: 'normal' }); }
          continue;
        }
        const { marks: _stale, ...current } = entry.peek(); // a saved text replaces it: its spans would not fit
        const same = current.text === next.text && current.attachments.length === next.attachments.length && (current.secrets ?? []).length === next.secrets.length
          && current.attachments.every((file, i) => sameFile(file, next.attachments[i])) && (current.secrets ?? []).every((ref, i) => ref === next.secrets[i]);
        if (!same) entry.value = { ...current, ...next };
      }
    },

    /** Every chat's draft that holds something, in ui.state's shape (pwa/device-copy.ts keeps it): reactive. */
    heldDrafts(): Required<SavedDrafts> {
      void entries.value;
      const held: Required<SavedDrafts> = { drafts: {}, secretDrafts: {}, draftFiles: {} };
      for (const [id, entry] of active.value.map) {
        if (id.startsWith(LOCAL_PREFIX)) continue; // no chat
        const { text, secrets, attachments } = entry.value;
        // A snapshot can outlive a Send. The picked draft has one authoritative, scoped record instead (draft-store.ts).
        if (attachments.some((file) => isLocalFile(file.fileId))) continue;
        if (text) held.drafts[id] = text;
        if (secrets?.length) held.secretDrafts[id] = secrets;
        if (attachments.length) held.draftFiles[id] = attachments;
      }
      return held;
    },

    /** C6: the next message of this chat answers `messageId` (null: no reply). Nothing to save – it is not persisted. */
    setReply(conversationId: string, messageId: string | null): void {
      const entry = draftFor(conversationId);
      const next = { ...entry.value };
      if (messageId) next.replyTo = messageId;
      else delete next.replyTo;
      entry.value = next;
    },

    /** Android's silent restart must also preserve drafts in chats that are not on screen (including local ones). */
    hasRestartDraft(): boolean {
      for (const entry of active.value.map.values()) {
        const draft = entry.peek();
        if (draft.text || draft.attachments.length || draft.secrets?.length || draft.replyTo || draft.level !== 'normal') return true;
      }
      return false;
    },
  };
}
