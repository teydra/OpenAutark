// The sides the unsent-line tests play with: LineSync on one or more pages, the PC's task door, a PC that may still have the
// line both once shared (runtime/tasks/draft.ts), and storage that outlives a page.
// Owns: this rig. Never: an assertion about the line, a page, a socket or a microphone.

import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { signal } from '@preact/signals';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import type { DraftState, SaveTaskDraftResult, TaskDraft } from '../../../src/shared/model/task-draft.ts';
import { NO_CHOICE, type PhraseChoice } from '../../../src/shared/model/task-line.ts';
import type { Task } from '../../../src/shared/model/tasks.ts';
import type { KeyValue } from '../../../src/ui/lib/outbox.ts';
import type { KeptLine, PendingLine } from '../../../src/ui/tasks/unsent-line.ts';

(globalThis as unknown as { indexedDB: unknown }).indexedDB = {};
const { Outbox, pageStorage } = await import('../../../src/ui/lib/outbox.ts');
const { localFileBlob, dropLocalFile, stageFile } = await import('../../../src/ui/lib/local-files.ts');
const { rpc, RpcError } = await import('../../../src/ui/lib/rpc.ts');
const { loadSession } = await import('../../../src/ui/lib/session.ts');
const { LineSync } = await import('../../../src/ui/tasks/line-sync.ts');
const { waitingLines } = await import('../../../src/ui/tasks/page-state.ts');
const { isKeptLine } = await import('../../../src/ui/tasks/unsent-line.ts');

export const rec = (id: string): Attachment => ({ fileId: id, name: `${id}.wav`, mime: 'audio/wav', size: 9, durationMs: 1200 });
export const picture = (name = 'page.png') => stageFile(new File(['picture'], name, { type: 'image/png' }));
export const lost = () => new RpcError({ code: 'unavailable', message: 'gone' });
export const wait = (ms = 40) => new Promise((resolve) => setTimeout(resolve, ms));

/** The PC with a line that was left on it; `empty` is the rule of runtime/tasks/draft.ts (tested there over a database). */
export function pc() {
  let now: TaskDraft = { store: '', rev: 0, text: '', attachments: [] };
  return {
    emptied: 0,
    get line() { return now; },
    put(text: string, files: string[] = []) { now = { store: now.store || 'store', rev: now.rev + 1, text, attachments: files.map(rec) }; },
    empty(from: DraftState): SaveTaskDraftResult {
      if (from.store !== now.store || from.rev !== now.rev) return { saved: false, ...now };
      this.emptied += 1;
      this.put('');
      return { saved: true, store: now.store, rev: now.rev };
    },
  };
}

/** The PC's task door: one task per row and client id, however often it is asked. */
export function door(t: TestContext, refuse: (row: string) => boolean = () => false) {
  const state = { made: new Map<string, string>(), asked: [] as string[], params: [] as Record<string, unknown>[], loseAnswers: 0, error: undefined as Error | undefined, tasks: [] as Task[] };
  t.mock.method(rpc, 'call', async (method: string, params: { text: string; clientId: string }) => {
    if (method === 'files.upload') return { id: 'on-the-pc', name: 'page.png', mime: 'image/png', size: 7 };
    assert.equal(method, 'tasks.addLine', 'nothing else goes to the PC');
    state.asked.push(params.clientId);
    state.params.push(params);
    if (state.error) throw state.error;
    const failed = params.text.split('\n').filter(refuse);
    params.text.split('\n').forEach((row, at) => { if (!refuse(row)) state.made.set(`${params.clientId}:${at}`, row); });
    if (state.loseAnswers > 0) { state.loseAnswers -= 1; throw lost(); }
    return { tasks: state.tasks, failed, keepFiles: failed.length > 0 };
  });
  return state;
}

export type Disk = KeyValue & { map: Map<string, unknown>; fails: boolean };
export const storage = (): Disk => {
  const disk: Disk = {
    map: new Map(), fails: false,
    get: async (key) => structuredClone(disk.map.get(key)),
    async set(key, value) { if (disk.fails) throw new Error('full'); disk.map.set(key, structuredClone(value)); },
    remove: async (key) => { disk.map.delete(key); },
    values: async (prefix) => [...disk.map].filter(([key]) => key.startsWith(prefix)).map(([, value]) => structuredClone(value)),
    async batch(changes) { // one transaction: all of it or nothing
      if (disk.fails) throw new Error('full');
      for (const { key, value } of structuredClone(changes)) if (value === undefined) disk.map.delete(key); else disk.map.set(key, value);
    },
  };
  return disk;
};

/** Where the bytes of picked files are. */
export const bytes = storage();
Object.assign(pageStorage!, bytes);
export const connected = async () => {
  rpc.status.value = 'open';
  await loadSession(async () => ({ kind: 'owner', secure: true, allowedMethods: [] }));
};
await connected();

/** The next page has the saved bytes, not a live picker or upload result. */
export async function cold(fileId: string) {
  const blob = await bytes.get(fileId);
  assert.ok(blob);
  await dropLocalFile(fileId);
  assert.equal(await localFileBlob(fileId), undefined);
  await bytes.set(fileId, blob);
}

let seq = 0;
export interface Setup { kv?: Disk | null; open?: boolean; server?: ReturnType<typeof pc>; scope?: string; legacy?: boolean; early?: string }
/** One page: its field, its storage (a restart gets the same one), its link. */
export async function side({ kv = storage(), open = true, server, scope = 'owner', legacy, early = '' }: Setup = {}) {
  const line = {
    text: signal(early), choice: signal<PhraseChoice>(NO_CHOICE), files: signal<Attachment[]>([]), giving: signal(false),
    onPc: signal<TaskDraft | undefined>(undefined), told: signal<readonly Task[]>([]),
  };
  const state = { open, loseEmpty: 0 };
  waitingLines.value = [];
  const sync = new LineSync({
    line, scope, kv, open: () => state.open, id: () => `give${++seq}`, zone: () => 'UTC',
    ...(legacy ? { legacy: new Outbox<KeptLine>({ prefix: 'taskdraft:', key: (entry) => entry.key, at: (entry) => entry.at, valid: isKeptLine }, kv) } : {}),
    ...(server ? {
      read: async () => structuredClone(server.line),
      empty: async (from: DraftState) => {
        if (!state.open) throw lost();
        const answer = structuredClone(server.empty(from));
        if (state.loseEmpty > 0) { state.loseEmpty -= 1; throw lost(); }
        return answer;
      },
    } : {}),
  });
  const queued = () => [...kv?.map ?? []].filter(([key]) => key.startsWith('taskgive:')).map(([, value]) => value as PendingLine).sort((a, b) => a.at - b.at);
  await sync.begin();
  await wait();
  return {
    line, state, sync, kv: kv as Disk, queued,
    text: () => line.text.peek(),
    files: () => line.files.peek().map((file) => file.fileId),
    /** What this device has of the field. */
    kept: () => ([...kv?.map ?? []].find(([key]) => key === `taskdraft:${scope}:line`)?.[1] as KeptLine | undefined)?.body,
    rows: () => waitingLines.peek().map((entry) => entry.text),
    async type(text: string, files = line.files.peek()) { line.files.value = files; line.text.value = text; await wait(); },
    /** Given, as the field does it: free at once. The promise ends with the round. */
    async give(sound: PendingLine['sound'] = { files: [] }) { const round = sync.give(sound); assert.equal(line.text.peek(), ''); await round; await wait(); },
    async online(on: boolean) { state.open = on; if (on) { await sync.begin(); await wait(); } },
    async tap(text: string) { await sync.recall(waitingLines.peek().find((entry) => entry.text === text)!.id); await wait(); },
    /** The page is gone (crash, close): it hears and does nothing any more. */
    crash: () => { sync.stop(); state.open = false; },
  };
}
