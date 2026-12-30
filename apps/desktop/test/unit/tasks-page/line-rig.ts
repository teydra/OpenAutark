// The sides the unsent-line tests play with: LineSync on one or more devices, a PC that may still have the line both once
// shared (runtime/tasks/draft.ts), and storage that outlives a page.
// Owns: this rig. Never: an assertion about the line, a page, a socket or a microphone.

import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import type { DraftState, SaveTaskDraftResult, TaskDraft } from '../../../src/shared/model/task-draft.ts';
import { NO_CHOICE, type PhraseChoice } from '../../../src/shared/model/task-line.ts';
import type { KeyValue } from '../../../src/ui/lib/outbox.ts';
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
export const typed = () => wait(40); // the line is kept on the device

/** The PC with the line that was left on it. `put`: what stood there, or what a phone app of before wrote; `empty` is the rule of
 *  runtime/tasks/draft.ts (tested there over a database). */
export function pc() {
  let now: TaskDraft = { store: '', rev: 0, text: '', attachments: [] };
  const ears = new Set<() => void>();
  const set = (text: string, files: string[], save: string) => {
    now = { store: now.store || `store${Math.random()}`, rev: now.rev + 1, text, attachments: files.map(rec), save };
    for (const ear of ears) ear();
    return now;
  };
  return {
    ears, emptied: 0,
    get line() { return now; },
    put(text: string, files: string[] = [], save = 'before') { return set(text, files, save); },
    empty(from: DraftState): SaveTaskDraftResult {
      if (now.text || now.attachments.length) {
        if (from.store !== now.store || from.rev !== now.rev) return { saved: false, ...now };
        this.emptied += 1;
        set('', [], `empty${this.emptied}`);
      }
      return { saved: true, store: now.store, rev: now.rev };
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
  const field = { text: signal(''), choice: signal<PhraseChoice>(NO_CHOICE), files: signal<Attachment[]>([]), giving: signal(false), aside: signal<AsideLine | undefined>(undefined), onPc: signal<TaskDraft | undefined>(undefined) };
  const state = { open: true, loseAnswers: 0, expire: 0, calls: 0, block: undefined as Promise<void> | undefined };
  const link = () => { if (!state.open) throw lost(); if (state.expire > 0) { state.expire -= 1; throw lost(); } }; // expire: no answer in time, the link stays
  const sync = new LineSync({
    line: field,
    queue: new LineOutbox('owner', kv),
    box: new LineDrafts('taskdraft:', kv),
    open: () => state.open, id: () => `save${++seq}`, zone: () => 'UTC',
    read: async () => { state.calls += 1; link(); await state.block; return structuredClone(server.line); },
    empty: async (from) => {
      state.calls += 1; link();
      const answer = structuredClone(server.empty(from));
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
  const hear = () => { if (state.open) sync.news(); };
  server.ears.add(hear);
  return {
    line, state, sync, kv,
    /** What stands in the field alone, and in the row under it. */
    field, row: () => row.peek()?.text,
    /** What it shows of the line left on the PC. */
    onPc: () => field.onPc.peek()?.text,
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
