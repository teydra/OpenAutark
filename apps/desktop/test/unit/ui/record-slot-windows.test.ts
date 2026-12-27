// Two windows (or tabs) of one device show the same chat, and the recording bar of one meets what the other did (ui/chat/composer/
// RecordBar.tsx, record-take.ts, ui/pwa/takes.ts): a recording sent or discarded in one is not offered again in the other, the
// microphone opens on a person's click only, and a recording that lost its chip is offered once the PC's drafts are here – never in
// place of another one. "The other window" is a second copy of pwa/takes.ts on the same storage; the bar is the real one on a small DOM.
// Owns: these assertions only. Never: a real runtime, device or browser storage (rpc.call, the camera and IndexedDB are fakes).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import type { StoredTake } from '../../../src/ui/pwa/takes.ts';
import { build } from '../../../scripts/esbuild-api.mjs';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';
import { installFakeIdb } from '../../helpers/fake-idb.ts';

const idb = installFakeIdb(); // before the first import that asks whether this page has storage

// Node strips types from .ts only: RecordBar.tsx is built in one piece with its .tsx parts, its .ts modules stay the ones used here.
const slotUrl = new URL('../../../src/ui/chat/composer/RecordBar.tsx', import.meta.url);
const built = await build({
  entryPoints: [fileURLToPath(slotUrl)], bundle: true, write: false, format: 'esm', packages: 'external', jsx: 'automatic', jsxImportSource: 'preact',
  plugins: [{ name: 'shared-ts', setup(on) { on.onResolve({ filter: /\.ts$/ }, (from) => ({ path: pathToFileURL(path.resolve(from.resolveDir, from.path)).href, external: true })); } }],
});
registerHooks({ load: (url, context, next) => (url === slotUrl.href ? { format: 'module', shortCircuit: true, source: built.outputFiles[0].text } : next(url, context)) });

const NEW_FILE = 'c'.repeat(64), LOST_FILE = 'd'.repeat(64);
let failUpload = false;
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
(rpc as unknown as { call: unknown }).call = async (method: string, params: Record<string, unknown>) => {
  if (method !== 'files.uploadChunk') return { ok: true };
  if (failUpload) throw new Error('The connection to the PC was lost.');
  return { received: 1, ...(params.final ? { file: { id: NEW_FILE, name: params.name, mime: params.mime, size: 5, createdAt: 1 } } : {}) };
};
const { conversations } = await import('../../../src/ui/lib/store.ts');
const refOf = (chat: string) => `ref/${chat}`;
const { loadSession, sessionDisconnected } = await import('../../../src/ui/lib/session.ts');
const { draftFor, saveDraftNow, seedDrafts, updateDraft } = await import('../../../src/ui/chat/composer/draft.ts');
const { attachTake, forgetChip, recordKey, recordingsOf } = await import('../../../src/ui/chat/composer/record-take.ts');
const { dismissToast, toasts } = await import('../../../src/ui/lib/toasts.ts');
type Storage = typeof import('../../../src/ui/pwa/takes.ts');
const here: Storage = await import('../../../src/ui/pwa/takes.ts');
const { idbDelete, idbSetOnly } = await import('../../../src/ui/pwa/idb.ts');
const other = await import(new URL('../../../src/ui/pwa/takes.ts?window-2', import.meta.url).href) as Storage;
const { useRecordSlot } = await import('../../../src/ui/chat/composer/RecordBar.tsx');

const OWNER = { kind: 'owner', secure: true, allowedMethods: [] } as unknown as SessionInfo;
const member = (id: string) => ({ kind: 'person', secure: true, allowedMethods: [], person: { id } }) as unknown as SessionInfo;

/** The link is up and the PC said who this is. The PC's drafts are not here yet: seedDrafts brings them. */
async function connect(as = OWNER): Promise<void> {
  rpc.status.value = 'open';
  await loadSession(async () => ({ ...as, chatRefs: true }));
}
/** The link broke and is back. */
async function reconnect(as = OWNER): Promise<void> {
  rpc.status.value = 'closed';
  sessionDisconnected();
  await connect(as);
}

let chats = 0;
/** An empty device whose owner is connected with every draft here, and a chat no test used before. */
async function newChat(): Promise<string> {
  await idb.idle();
  idb.data.clear();
  failUpload = false;
  await reconnect();
  const id = `cv_slot_${++chats}`;
  conversations.value = [{ id, chatRef: refOf(id), members: [] }] as never;
  seedDrafts({ draftRefs: {} });
  return id;
}

const pause = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms); });
/** The page draws and answers by itself; this waits until it did. */
async function until(what: string, holds: () => boolean): Promise<void> {
  for (let tries = 0; tries < 600; tries++) {
    if (holds()) return;
    await pause(5);
  }
  assert.fail(`did not happen: ${what}`);
}
/** Nothing is under way any more: for what must NOT happen. Preact runs effects about 35 ms after a change. */
async function settled(): Promise<void> {
  for (let round = 0; round < 3; round++) { await idb.idle(); await pause(45); }
}

const recorded = (text: string, mime = 'audio/webm') => here.newTake(new Blob([text], { type: mime }), mime, 3);
const heard = async (row: string) => (idb.data.get(row) as StoredTake | undefined)?.blob.text();
const rowsOf = (prefix: string) => [...idb.data.keys()].filter((name) => name.startsWith(prefix));
const chipOf = (chat: string) => draftFor(chat).peek().attachments;
const UNSENT = 'Unsent recording · 0:03';

class Camera {
  static isTypeSupported() { return true; }
  state = 'inactive';
  mimeType = 'video/webm';
  onstart: (() => void) | null = null;
  onstop: (() => void) | null = null;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  start() { this.state = 'recording'; this.onstart?.(); }
  stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['new take']) }); this.onstop?.(); }
}

interface Page {
  /** The chat opens. */
  draw(): void;
  leave(): void;
  text(): string;
  slot(): ReturnType<typeof useRecordSlot>;
  /** What a person can press right now. */
  ready(label: string): boolean;
  click(label: string): void;
  /** The person comes back to this window. */
  focus(): void;
  /** How often the camera or the microphone was opened. */
  opened(): number;
  /** Every bar that was drawn, each once. */
  bars: Set<string>;
}

/** Runs `check` with the chat's recording bar on a page with a camera. `barDrawn` runs while the first bar is drawn, before it looks into the storage itself. */
async function withPage(chat: string, check: (page: Page) => Promise<void>, barDrawn?: () => void): Promise<void> {
  const names = ['navigator', 'window', 'document', 'MediaRecorder'] as const;
  const before = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
  const put = (name: string, value: unknown) => Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  const listeners = new Map<string, Set<() => void>>();
  const events = {
    addEventListener: (type: string, listener: () => void) => { listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)); },
    removeEventListener: (type: string, listener: () => void) => { listeners.get(type)?.delete(listener); },
  };
  let opened = 0;
  const track = { stop() {}, addEventListener() {}, getSettings: () => ({}) };
  put('navigator', { userAgent: 'test', maxTouchPoints: 0, mediaDevices: { getUserMedia: async () => {
    opened++;
    return { getTracks: () => [track], getAudioTracks: () => [track], getVideoTracks: () => [track] };
  } } });
  put('window', events);
  put('document', {
    ...tinyDocument, ...events, visibilityState: 'visible',
    createElementNS: (_: string, name: string) => Object.assign(new Node(name), { style: { setProperty() {} } }, name === 'video' ? { play: async () => undefined } : {}),
  });
  put('MediaRecorder', Camera);

  const root = new Node('root');
  const bars = new Set<string>();
  let slot!: ReturnType<typeof useRecordSlot>;
  const Slot = () => {
    slot = useRecordSlot(chat, () => undefined);
    if (slot.bar) {
      if (!bars.size) barDrawn?.();
      bars.add(String(slot.bar.key));
    }
    return slot.bar;
  };
  const button = (label: string) => root.all('button').find((node) => node.textContent === label && !('disabled' in node.attributes));
  const leave = () => { act(() => render(null, root as unknown as Element)); };
  try {
    await check({
      draw() { act(() => render(h(Slot, {}), root as unknown as Element)); },
      leave, bars,
      text: () => root.textContent,
      slot: () => slot,
      ready: (label) => !!button(label),
      click(label) {
        const found = button(label);
        assert.ok(found, `no button "${label}" in: ${root.textContent}`);
        found.fire('Click');
      },
      focus() { for (const listener of listeners.get('focus') ?? []) listener(); },
      opened: () => opened,
    });
  } finally {
    leave();
    await settled(); // what a closing bar still stores belongs to this test
    for (const [name, was] of before) {
      if (was) Object.defineProperty(globalThis, name, was); else Reflect.deleteProperty(globalThis, name);
    }
  }
}

// ------------------------------------------------------------------ the other window was faster

for (const mime of ['audio/webm', 'video/webm']) {
  test(`a recording (${mime}) the other window discards while the chat brings it back opens no microphone and no camera`, async () => {
    const chat = await newChat(), key = recordKey(chat), take = recorded('mine', mime);
    await other.saveTake(key, take);
    await withPage(chat, async (page) => {
      page.draw();
      await until('the chat found the recording', () => page.bars.size > 0);
      await settled();
      assert.equal(page.opened(), 0, 'nobody clicked anything');
      assert.equal(page.slot().bar, null, 'the plain field is back');
      page.slot().actions.recordVideo();
      await until('a click opens the camera', () => page.opened() === 1);
    }, () => { idb.data.delete(`take:${key}`); }); // the other window, between the chat's look and the bar's own
  });
}

test('a recording the other window went on with is no longer offered when the person comes back to this one', async () => {
  const chat = await newChat(), key = recordKey(chat), take = recorded('mine');
  await other.saveTake(key, take);
  await withPage(chat, async (page) => {
    page.draw();
    await until('the recording is offered', () => page.text().includes(UNSENT));
    await settled();
    await other.dropTake(key, take);
    page.focus();
    await until('the bar is gone', () => page.slot().bar === null);
    assert.equal(page.opened(), 0);
  });
});

test('Attach on a recording the other window already sent adds nothing to the draft and says why', async () => {
  const chat = await newChat(), key = recordKey(chat), take = recorded('mine');
  await other.saveTake(key, take);
  await withPage(chat, async (page) => {
    page.draw();
    await until('the recording is offered', () => page.ready('Attach') && page.text().includes(UNSENT));
    await settled();
    await other.dropTake(key, take);
    page.click('Attach');
    await until('the bar is gone', () => page.slot().bar === null);
    await settled();
    assert.deepEqual(chipOf(chat), [], 'the next message must not carry it a second time');
    assert.ok(toasts.peek().some((toast) => toast.title === 'This recording is no longer here'));
  });
  for (const toast of toasts.peek()) dismissToast(toast.id);
});

// ------------------------------------------------------------------ this window's chip, taken for lost by the other one

for (const end of ['sent', 'discarded'] as const) {
  test(`a recording the other window took for unsent is not offered again once this window's chip is ${end}`, async () => {
    const chat = await newChat(), key = recordKey(chat), mine = recorded('mine');
    await here.saveTake(key, mine);
    await attachTake(chat, mine);
    const [chip] = chipOf(chat), [ref] = recordingsOf([chip], key);
    assert.equal(ref?.id, mine.id, 'the chip knows its recording');
    await other.recoverAttached(key, () => false); // the other window's draft is older and has no such chip
    assert.equal((await other.loadTake(key))?.id, mine.id, 'the other window offers it');

    if (end === 'sent') {
      const line = 'msg_slot_sent';
      await idbSetOnly(`chat-v2:${key}:${line}`, { id: line, chatRef: refOf(chat), recordKey: key, recordings: [ref] }); // as the outbox keeps it (lib/outbox.ts)
      assert.equal(await other.loadTake(key), undefined, 'the other window stops offering it with the Send, not only once the PC has it');
      assert.equal(rowsOf('take-attached:').length, 1, 'its copy is kept until then');
      await here.forgetAttached(key, ref); // the PC confirmed the message
      await idbDelete(`chat-v2:${key}:${line}`);
    } else {
      forgetChip(chat, chip);
    }
    updateDraft(chat, { attachments: [] });
    await saveDraftNow(chat);
    await idb.idle();

    assert.equal(await other.loadTake(key), undefined, 'nothing is left for the other window to offer');
    await withPage(chat, async (page) => {
      page.draw();
      await settled();
      assert.equal(page.bars.size, 0, 'and nothing here');
    });
  });
}

test('after a restart the chip takes its recording back, and the one the other window recorded is offered alone', async () => {
  const chat = await newChat(), key = recordKey(chat), mine = recorded('mine'), theirs = recorded('theirs');
  await here.saveTake(key, mine);
  await attachTake(chat, mine);
  await other.recoverAttached(key, () => false);
  await other.saveTake(key, theirs); // `mine` steps aside for it
  updateDraft(chat, { attachments: chipOf(chat).map((chip) => ({ ...chip })) }); // the chip as a restart reads it: it knows no recording yet
  await saveDraftNow(chat);
  assert.deepEqual(recordingsOf(chipOf(chat), key), []);

  await withPage(chat, async (page) => {
    page.draw();
    await until('the other recording is offered', () => page.text().includes(UNSENT));
    await settled();
    assert.equal(await heard(`take:${key}`), 'theirs');
    assert.deepEqual(recordingsOf(chipOf(chat), key).map((ref) => ref.id), [mine.id], 'the chip has its recording');
    assert.equal(rowsOf('take-attached:').length, 1, 'kept until the message is confirmed');
  });
  await other.dropTake(key, theirs);
  assert.equal(await other.loadTake(key), undefined, 'the recording in the draft is not offered beside its own chip');
});

// ------------------------------------------------------------------ a chip that seems to be missing

/** A recording whose message was never confirmed, on a device whose link is new: whether the draft holds its chip only the PC knows. */
async function lostBefore(chat: string, as = OWNER) {
  const lost = recorded('lost');
  await reconnect(as);
  await here.keepAttached(recordKey(chat), lost, LOST_FILE);
  return lost;
}

test("a recording is not offered while the PC's drafts are on their way, nor when its chip comes with them", async () => {
  const chat = await newChat(), lost = await lostBefore(chat);
  await withPage(chat, async (page) => {
    page.draw();
    await settled();
    assert.equal(page.bars.size, 0, 'nobody knows yet whether the chip is missing');
    const chip: Attachment = { fileId: LOST_FILE, name: 'Recording.webm', mime: 'audio/webm', size: 4 };
    seedDrafts({ draftRefs: { [chat]: refOf(chat) }, draftFiles: { [chat]: [chip] } });
    await settled();
    assert.equal(page.bars.size, 0, 'the chip is there: the recording is in the draft');
    assert.equal(rowsOf('take-attached:').length, 1, 'its copy waits until the message is confirmed');
    assert.deepEqual(recordingsOf(chipOf(chat), recordKey(chat)), [{ id: lost.id, at: lost.at, fileId: LOST_FILE }]);
  });
});

test("a recording whose chip is missing in the PC's drafts is offered once in the open chat", async () => {
  const chat = await newChat(), key = recordKey(chat);
  await lostBefore(chat);
  await withPage(chat, async (page) => {
    page.draw();
    await settled();
    assert.equal(page.bars.size, 0);
    seedDrafts({ draftRefs: {} });
    await until('it is offered without opening the chat again', () => page.text().includes(UNSENT));
    await reconnect();
    seedDrafts({ draftRefs: {} });
    await settled();
    assert.equal(page.bars.size, 1, 'the next connection brings no second bar');
    assert.ok(page.text().includes(UNSENT));
    assert.equal(await heard(`take:${key}`), 'lost');
    assert.equal(rowsOf('take').length, 1, 'one recording, one copy');
    assert.equal(page.opened(), 0);
  });
});

// Green before the drafts counted at all. It guards the second look: "not known yet" must not be read as "the chip is there".
test("a recording offered already stays offered while the PC's drafts are on their way again", async () => {
  const chat = await newChat(), key = recordKey(chat);
  await here.keepAttached(key, recorded('lost'), LOST_FILE);
  await withPage(chat, async (page) => {
    page.draw();
    await until('it is offered', () => page.text().includes(UNSENT));
    page.leave();
    await reconnect();
    page.draw();
    await until('it is offered still', () => page.text().includes(UNSENT));
    await settled();
    assert.ok(page.text().includes(UNSENT));
    assert.equal(await heard(`take:${key}`), 'lost');
  });
});

// Green before as well: a member's drafts lie on this device only, so there is nothing to wait for.
test("a member's recording that lost its chip is offered at once", async () => {
  const chat = await newChat();
  await lostBefore(chat, member('per_slot'));
  assert.equal(recordKey(chat), `composer-v2:person%3Aper_slot:${encodeURIComponent(refOf(chat))}`);
  await withPage(chat, async (page) => {
    page.draw();
    await until('it is offered', () => page.text().includes(UNSENT));
  });
});

test('a recording found while the person records waits behind the bar, and neither of the two is lost', async () => {
  const chat = await newChat(), key = recordKey(chat);
  await lostBefore(chat);
  await withPage(chat, async (page) => {
    page.draw();
    await settled();
    page.slot().actions.recordVideo();
    await until('the camera is ready', () => page.ready('Record'));
    page.click('Record');
    await until('it records', () => page.ready('Stop'));

    seedDrafts({ draftRefs: {} }); // now the PC says that the other recording has no chip
    await settled();
    assert.ok(page.ready('Stop'), 'the running recording goes on');
    assert.equal(page.bars.size, 1);

    failUpload = true;
    page.click('Stop');
    await until('the upload failed', () => page.text().includes('Not attached'));
    await settled();
    assert.equal(await heard(`take:${key}`), 'new take');
    const aside = rowsOf('take-older:');
    assert.equal(aside.length, 1);
    assert.equal(await heard(aside[0]), 'lost');

    failUpload = false;
    page.click('Attach');
    await until('the other recording is offered next', () => page.bars.size === 2 && page.text().includes(UNSENT));
    await settled();
    assert.deepEqual(chipOf(chat).map((chip) => chip.fileId), [NEW_FILE], 'the new recording is in the draft, once');
    assert.equal(await heard(`take:${key}`), 'lost');
    assert.equal(page.opened(), 1, 'the camera opened for the click alone');
  });
});
