// The sides the unsent-line tests play with: several LineSync (a window, a phone) over the real rule of the PC's store
// (runtime/tasks/draft.ts) with a map as its database, and storage that outlives a page.
// Owns: this rig. Never: an assertion about the line, a page, a socket or a microphone.

import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import type { DraftState, SaveTaskDraft, TaskDraft } from '../../../src/shared/model/task-draft.ts';
import { NO_CHOICE, type PhraseChoice } from '../../../src/shared/model/task-line.ts';
import type { KeyValue } from '../../../src/ui/lib/outbox.ts';
import type { Dropped } from '../../../src/ui/tasks/line-base.ts';
import type { AsideLine } from '../../../src/ui/tasks/page-state.ts';

(globalThis as unknown as { indexedDB: unknown }).indexedDB = {};
const { pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const { localFileBlob, dropLocalFile } = await import('../../../src/ui/lib/local-files.ts');
const { rpc, RpcError } = await import('../../../src/ui/lib/rpc.ts');
const { loadSession } = await import('../../../src/ui/lib/session.ts');
const { LineDrafts } = await import('../../../src/ui/tasks/line-drafts.ts');
export const { LineOutbox } = await import('../../../src/ui/tasks/line-outbox.ts');
const { LineSync } = await import('../../../src/ui/tasks/line-sync.ts');

export const rec = (id: string): Attachment => ({ fileId: id, name: `${id}.wav`, mime: 'audio/wav', size: 9, durationMs: 1200 });
export const lost = () => new RpcError({ code: 'unavailable', message: 'gone' });
export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const typed = () => wait(700); // longer than the save's pace

/** The PC: one line, its revision, and who hears of a change. The rule is runtime/tasks/draft.ts's (tested there over a database). */
export function pc() {
  let now: TaskDraft = { store: '', rev: 0, text: '', attachments: [] };
  const ears = new Set<(event: { store: string; rev: number; save: string }) => void>();
  const files = new Map(['a', 'b', 'c'].map((id) => [id, rec(id)]));
  const ids = (list: Array<{ fileId: string }>) => list.map((file) => file.fileId).join(' ');
  return {
    ears, files, saves: 0,
    get line() { return now; },
    wipe() { now = { store: '', rev: 0, text: '', attachments: [] }; },
    save(draft: SaveTaskDraft) {
      this.saves += 1;
      const attachments = draft.attachments.flatMap((file) => files.get(file.fileId) ?? []);
      const missing = draft.attachments.filter((file) => !files.has(file.fileId)).map((file) => file.fileId);
      const saved = () => ({ saved: true as const, store: now.store, rev: now.rev, ...(missing.length ? { missing } : {}) });
      if (now.text === draft.text && ids(now.attachments) === ids(attachments)) return saved();
      if (draft.store !== now.store || draft.rev !== now.rev) return { saved: false as const, ...now };
      now = { store: now.store || `store${Math.random()}`, rev: now.rev + 1, text: draft.text, attachments, save: draft.save };
      for (const ear of ears) ear({ store: now.store, rev: now.rev, save: draft.save });
      return saved();
    },
  };
}

export const storage = (): KeyValue & { map: Map<string, unknown>; fails?: boolean } => {
  const map = new Map<string, unknown>();
  return {
    map,
    get: async (key) => structuredClone(map.get(key)),
    async set(key, value) { if (this.fails) throw new Error('full'); map.set(key, structuredClone(value)); },
    remove: async (key) => { map.delete(key); },
    values: async (prefix) => [...map].filter(([key]) => key.startsWith(prefix)).map(([, value]) => value),
    async batch(changes) { // one transaction: all of it or nothing
      if (this.fails) throw new Error('full');
      for (const { key, value } of structuredClone(changes)) {
        if (value === undefined) map.delete(key);
        else map.set(key, value);
      }
    },
  };
};

export const bytes = storage();
Object.assign(pageStorage!, bytes);
export const connected = async () => {
  rpc.status.value = 'open';
  await loadSession(async () => ({ kind: 'owner', secure: true, allowedMethods: [] }));
};

/** The next page has the saved bytes, not a live picker or upload result. */
export async function cold(fileId: string) {
  const blob = await bytes.get(fileId);
  assert.ok(blob);
  await dropLocalFile(fileId);
  assert.equal(await localFileBlob(fileId), undefined);
  await bytes.set(fileId, blob);
}

let seq = 0;
/** One side: its field, its storage (a restart gets the same one), its link. */
export function side(server: ReturnType<typeof pc>, kv = storage()) {
  const field = { text: signal(''), choice: signal<PhraseChoice>(NO_CHOICE), files: signal<Attachment[]>([]), giving: signal(false), aside: signal<AsideLine | undefined>(undefined) };
  const gone: string[] = [], tooBig: string[] = [];
  const bubble = { took: [] as DraftState[], taken: [] as DraftState[], dropped: [] as Dropped[], gone: undefined as Dropped | undefined, listens: false };
  const state = { open: true, loseAnswers: 0, expire: 0, calls: 0, block: undefined as Promise<void> | undefined };
  const link = () => { if (!state.open) throw lost(); if (state.expire > 0) { state.expire -= 1; throw lost(); } }; // expire: no answer in time, the link stays
  const sync = new LineSync({
    line: field, gone: (files) => gone.push(...files.map((file) => file.fileId)), tooBig: (what) => tooBig.push(what),
    queue: new LineOutbox('owner', kv),
    box: new LineDrafts('taskdraft:', kv),
    took: (agreed) => { if (bubble.listens) bubble.took.push(agreed); return bubble.listens; }, taken: () => bubble.taken,
    dropped: (what) => { if (bubble.listens) bubble.dropped.push(what); return bubble.listens; }, droppedThere: () => bubble.gone,
    open: () => state.open, id: () => `save${++seq}`, zone: () => 'UTC',
    read: async () => { state.calls += 1; link(); await state.block; return structuredClone(server.line); },
    save: async (draft) => {
      state.calls += 1; link();
      const answer = structuredClone(server.save(draft));
      if (state.loseAnswers > 0) { state.loseAnswers -= 1; state.open = false; throw lost(); }
      await state.block;
      return answer;
    },
  });
  // The person works on the unsent line where it stands: in the row under the field, or else in the field.
  const row = field.aside;
  const line = {
    text: { peek: () => row.peek()?.text ?? field.text.peek(), set value(text: string) { if (row.peek()) { sync.editAside(text); sync.doneAside(); } else field.text.value = text; } },
    choice: { peek: () => row.peek()?.choice ?? field.choice.peek(), set value(choice: PhraseChoice) { const now = row.peek(); if (now) row.value = { ...now, choice }; else field.choice.value = choice; } },
    files: {
      peek: () => row.peek()?.attachments ?? field.files.peek(),
      set value(attachments: Attachment[]) { const now = row.peek(); if (now) { row.value = { ...now, attachments }; sync.doneAside(); } else field.files.value = attachments; },
    },
    giving: field.giving,
  };
  const give = sync.give.bind(sync);
  sync.give = async (text, files, sound, choice, id) => {
    if (!row.peek()) return give(text, files, sound, choice, id);
    await sync.sendAside(sound);
    return true;
  };
  const hear = (event: { store: string; rev: number; save: string }) => { if (state.open) sync.news(event); };
  server.ears.add(hear);
  return {
    line, gone, tooBig, state, sync, kv, bubble,
    /** What stands in the field alone, and in the row under it. */
    field, row: () => row.peek()?.text,
    /** The unsent tasks under the field. */
    entries: () => new LineOutbox('owner', kv).list(),
    type: (text: string) => { line.text.value = text; },
    add: (id: string) => { line.files.value = [...line.files.peek(), rec(id)]; },
    files: () => line.files.peek().map((file) => file.fileId),
    online: (on: boolean) => { state.open = on; if (on) sync.news(); },
    /** The page is gone (crash, close): it hears and does nothing any more. */
    crash: () => { sync.stop(); state.open = false; server.ears.delete(hear); },
  };
}
