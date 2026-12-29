// Two windows (or tabs) of one device show the same chat (ui/chat/composer/draft.ts, draft-rows.ts): they share the drafts this device
// keeps, and neither sees the other's field. What one window sends, or an answer that comes late, never takes away what the
// other wrote after it – words come back with a restart, an ordinary file does not. Also: saving a draft on this device alone
// (saveDraftLocally), and when a chat's saved draft counts as loaded (draftsSeeded).
// Owns: these assertions only. Never: a real runtime or browser storage (rpc.call and IndexedDB are fakes).

import { test } from 'node:test';
import { plainKey, ref, refs, showChats, summary } from './bound-draft-chats.ts';
import assert from 'node:assert/strict';
import type { SessionInfo } from '../../../src/shared/api/methods.ts';
import type { Attachment } from '../../../src/shared/model/chat.ts';
import { installFakeIdb } from '../../helpers/fake-idb.ts';

const idb = installFakeIdb(); // before the first import that asks whether this page has storage
const { RpcError, rpc } = await import('../../../src/ui/lib/rpc.ts');
const { loadSession, sessionDisconnected } = await import('../../../src/ui/lib/session.ts');

interface Save { conversationId: string; chatRef: string; text: string; attachments: Attachment[] }
/** Every draft save that went out, and the one the PC holds for each chat. */
const saves: Save[] = [];
const pc = new Map<string, Save>();
/** What the PC answers to anything else. */
const answers: Record<string, () => unknown> = {};
let stateRequest: unknown;
let held: Promise<void> | undefined;
/** The PC takes the next save at once, but its answer arrives only when the returned function is called. */
function holdAnswer(): () => void {
  let release!: () => void;
  held = new Promise<void>((resolve) => { release = resolve; });
  return release;
}
(rpc as unknown as { call: unknown }).call = async (method: string, params: unknown) => {
  if (method === 'ui.state') stateRequest = params;
  if (method === 'ui.saveDraft') {
    const save = structuredClone(params) as Save, late = held;
    held = undefined;
    saves.push(save);
    pc.set(save.conversationId, save);
    await late;
    return { ok: true };
  }
  if (!answers[method]) throw new RpcError({ code: 'not_found', message: `unexpected call ${method}` });
  return answers[method]();
};

const OWNER = { kind: 'owner', secure: true, chatRefs: true, allowedMethods: [] } as unknown as SessionInfo;
const member = (id: string) => ({ kind: 'person', secure: true, chatRefs: true, allowedMethods: ['chats.list'], person: { id } }) as unknown as SessionInfo;
const PLAN: Attachment = { fileId: 'b'.repeat(64), name: 'Site plan.pdf', mime: 'application/pdf', size: 9 };

/** The link is up and the PC said who this is: what waits goes out. */
async function online(as = OWNER): Promise<void> {
  rpc.status.value = 'open';
  await loadSession(async () => ({ ...as }));
  await idb.idle();
}
function offline(): void {
  rpc.status.value = 'closed';
  sessionDisconnected();
}

type Page = typeof import('../../../src/ui/chat/composer/draft.ts');
let opened = 0;
/** One more window on this device: fields and timers of its own, the same stored rows. */
async function openWindow(): Promise<Page> {
  const page = await import(new URL(`../../../src/ui/chat/composer/draft.ts?window-${++opened}`, import.meta.url).href) as Page;
  page.startDraftSaves();
  await page.draftsReady();
  return page;
}

let chats = 0;
/** An empty device, connected as its owner, and a chat no test used before. */
async function fresh(): Promise<string> {
  idb.full = false;
  await online();
  idb.data.clear();
  saves.length = 0;
  const chat = `cv_windows_${++chats}`;
  await showChats(chat, 'cv_never_opened');
  return chat;
}

const shown = (page: Page, chat: string) => {
  const { text, attachments } = page.draftFor(chat).peek();
  return { text, files: attachments.map((file) => file.name) };
};
const onPc = (chat: string) => ({ text: pc.get(chat)?.text, files: pc.get(chat)?.attachments.map((file) => file.name) });
const sent = (chat: string) => saves.filter((save) => save.conversationId === chat).map((save) => save.text);
const rowOf = (chat: string, scope = 'owner') => idb.data.get(plainKey(scope, chat)) as (Save & { rev?: string }) | undefined;
const NEWER = { text: 'Call Anna at nine', files: ['Site plan.pdf'] };

/** Writes in a window and saves it now, as leaving the field does. */
async function write(page: Page, chat: string, text: string, attachments: Attachment[] = []): Promise<void> {
  page.updateDraft(chat, { text, attachments });
  page.flushDraft(chat);
  await idb.idle();
}
/** What a Send does to the draft once the chat outbox holds the line. */
async function send(page: Page, chat: string): Promise<void> {
  page.emptyForSend(chat)();
  await idb.idle();
}

// ------------------------------------------------------------------ what the other window wrote stays

test('an answer that comes late does not remove the words and the file another window wrote meanwhile', async () => {
  const chat = await fresh();
  const one = await openWindow(), two = await openWindow();
  const release = holdAnswer();
  one.updateDraft(chat, { text: 'Call Anna' });
  const saved = one.saveDraftNow(chat);
  await idb.idle();
  offline();
  await write(two, chat, NEWER.text, [PLAN]);
  assert.equal(onPc(chat).text, 'Call Anna');
  release();
  assert.equal(await saved, false, 'a receipt after disconnect cannot confirm Attach, even though the PC took the first words');
  await idb.idle();
  assert.deepEqual(shown(await openWindow(), chat), NEWER, 'the app opened again without a connection shows what was written last');
  await online();
  assert.deepEqual(onPc(chat), NEWER);
});

test('a Send leaves the newer draft another window keeps for the next connection', async () => {
  const chat = await fresh();
  const one = await openWindow(), two = await openWindow();
  await write(one, chat, 'Call Anna');
  offline();
  await write(two, chat, NEWER.text, [PLAN]);
  await send(one, chat);
  assert.deepEqual(shown(one, chat), { text: '', files: [] }, 'the window that sent is empty');
  assert.deepEqual(shown(await openWindow(), chat), NEWER, 'the other draft survives a restart');
  await online();
  assert.ok(!sent(chat).includes(''), 'no empty draft went out');
  assert.deepEqual(onPc(chat), NEWER);
});

test('a Send leaves the newer draft another window has already saved on the PC', async () => {
  const chat = await fresh();
  const one = await openWindow(), two = await openWindow();
  await write(one, chat, 'Call Anna');
  await write(two, chat, NEWER.text, [PLAN]);
  await send(one, chat);
  assert.deepEqual(onPc(chat), NEWER);
  assert.ok(!sent(chat).includes(''));
});

test('an answer that comes after the other window was answered does not make the Send clear the newer draft', async () => {
  const chat = await fresh();
  const one = await openWindow(), two = await openWindow();
  const release = holdAnswer();
  one.updateDraft(chat, { text: 'Call Anna' });
  const saved = one.saveDraftNow(chat);
  await idb.idle();
  await write(two, chat, NEWER.text, [PLAN]);
  release();
  await saved;
  await idb.idle();
  await send(one, chat);
  assert.deepEqual(onPc(chat), NEWER);
});

test('a Send leaves the newer draft the PC took from another window before its older answer arrived here', async () => {
  const chat = await fresh();
  const two = await openWindow();
  await write(two, chat, 'Call Anna');
  const one = await openWindow(); // it asks for the PC's drafts now (store.loadAll), and the answer is slow
  await write(two, chat, NEWER.text, [PLAN]);
  await new Promise((resolve) => setTimeout(resolve, 5)); // the answer arrives after the other window's save, and says nothing of it
  one.seedDrafts({ draftRefs: refs(chat), drafts: { [chat]: 'Call Anna' } });
  assert.equal(shown(one, chat).text, 'Call Anna');
  await send(one, chat);
  assert.deepEqual(onPc(chat), NEWER);
  assert.ok(!sent(chat).includes(''));
});

test('a Send without a connection does not clear, once both windows are connected again, what the other wrote after it', async () => {
  const chat = await fresh();
  const two = await openWindow(), one = await openWindow(); // the other window's saves go out first
  await write(one, chat, 'Call Anna');
  offline();
  await send(one, chat);
  await write(two, chat, NEWER.text, [PLAN]);
  await online();
  assert.deepEqual(onPc(chat), NEWER);
  assert.ok(!sent(chat).includes(''));
});

// ------------------------------------------------------------------ what was sent is gone

test('a Send clears the words this window saved, on the PC and on this device', async () => {
  const chat = await fresh();
  const one = await openWindow();
  await write(one, chat, 'Call Anna', [PLAN]);
  assert.equal(rowOf(chat), undefined, 'the PC has it');
  await send(one, chat);
  assert.deepEqual(onPc(chat), { text: '', files: [] });
  assert.equal(rowOf(chat), undefined);
  assert.deepEqual(shown(await openWindow(), chat), { text: '', files: [] });
});

test('a Send clears words another window wrote and the PC then showed in this one', async () => {
  const chat = await fresh();
  await write(await openWindow(), chat, 'Call Anna');
  await new Promise((resolve) => setTimeout(resolve, 5)); // the connection of the next window is a later one
  const two = await openWindow();
  two.seedDrafts({ draftRefs: refs(chat), drafts: { [chat]: 'Call Anna' } }); // its load (store.loadAll)
  assert.equal(shown(two, chat).text, 'Call Anna');
  await send(two, chat);
  assert.equal(onPc(chat).text, '');
});

test('a Send clears the draft that came back after a restart', async () => {
  const chat = await fresh();
  offline();
  await write(await openWindow(), chat, 'Call Anna', [PLAN]);
  const again = await openWindow();
  assert.deepEqual(shown(again, chat), { text: 'Call Anna', files: ['Site plan.pdf'] });
  await online();
  await send(again, chat);
  assert.deepEqual(onPc(chat), { text: '', files: [] });
  assert.equal(rowOf(chat), undefined);
});

// ------------------------------------------------------------------ saveDraftLocally

test('a draft saved on this device alone waits for no PC and goes to it with the next connection', async () => {
  const chat = await fresh();
  offline();
  const one = await openWindow();
  one.updateDraft(chat, { text: 'Not sent, given back', attachments: [PLAN] });
  assert.equal(await one.saveDraftLocally(chat), true);
  const row = rowOf(chat);
  assert.equal(row?.chatRef, ref(chat));
  assert.equal(row?.text, 'Not sent, given back');
  one.flushDraft(chat);
  await idb.idle();
  assert.equal(rowOf(chat)?.rev, row?.rev, 'the pending save of the same words is done with it');
  rpc.status.value = 'open'; // a new link that has not said yet who this is
  assert.equal(await one.saveDraftLocally(chat), true);
  await idb.idle();
  assert.deepEqual(sent(chat), [], 'nothing goes to a connection nobody knows');
  assert.deepEqual(shown(await openWindow(), chat), { text: 'Not sent, given back', files: ['Site plan.pdf'] });
  await online();
  assert.deepEqual(onPc(chat), { text: 'Not sent, given back', files: ['Site plan.pdf'] });
  assert.equal(rowOf(chat), undefined);

  const release = holdAnswer();
  one.updateDraft(chat, { text: 'Second' });
  assert.equal(await one.saveDraftLocally(chat), true, 'it does not wait for the answer');
  await idb.idle();
  assert.equal(rowOf(chat)?.text, 'Second', 'kept until the PC answered');
  release();
  await idb.idle();
  assert.equal(rowOf(chat), undefined);
});

test('a draft this device could not keep is not reported as saved', async () => {
  const chat = await fresh();
  offline();
  const one = await openWindow();
  one.updateDraft(chat, { text: 'No room' });
  idb.full = true;
  assert.equal(await one.saveDraftLocally(chat), false);
  assert.equal(rowOf(chat), undefined);
  idb.full = false;
  assert.equal(await one.saveDraftLocally(chat), true);
  assert.equal(rowOf(chat)?.text, 'No room');
  one.updateDraft('local:quick', { text: 'Belongs to no chat' });
  assert.equal(await one.saveDraftLocally('local:quick'), false);
  assert.equal(await one.saveDraftLocally('cv_never_opened'), false);

  await loadSession(async () => null as unknown as SessionInfo); // nobody knows who is here
  one.updateDraft(chat, { text: 'From somebody' });
  assert.equal(await one.saveDraftLocally(chat), false);
  assert.ok(![...idb.data.values()].some((value) => (value as Partial<Save>).text === 'From somebody'));
});

test('an emptied field saved on this device alone leaves the newer draft of another window', async () => {
  const chat = await fresh();
  const one = await openWindow(), two = await openWindow();
  await write(one, chat, 'Call Anna');
  await write(two, chat, NEWER.text, [PLAN]);
  one.updateDraft(chat, { text: '' });
  assert.equal(await one.saveDraftLocally(chat), true, 'nothing of this field is lost');
  await idb.idle();
  assert.deepEqual(onPc(chat), NEWER);
  assert.ok(!sent(chat).includes(''));
});

test("a member's draft is saved under their name, and never as the owner's", async () => {
  const chat = await fresh();
  await online(member('per_1'));
  const one = await openWindow();
  one.updateDraft(chat, { text: 'From the member' });
  assert.equal(await one.saveDraftLocally(chat), true);
  assert.equal(rowOf(chat, 'person:per_1:')?.text, 'From the member');
  assert.equal(shown(await openWindow(), chat).text, 'From the member');
  await online();
  assert.deepEqual(sent(chat), []);
  assert.equal(shown(await openWindow(), chat).text, '', 'the owner sees nothing of it');
});

// ------------------------------------------------------------------ draftOutlivesRestart (boot/desktop.ts saveDraftsNow)

test('an empty field never holds back a restart, and the newer draft of another window stays', async () => {
  const chat = await fresh();
  const one = await openWindow(), two = await openWindow();
  await write(two, chat, NEWER.text, [PLAN]);
  assert.equal(await one.saveDraftNow(chat), false, 'the empty field is not saved over the newer draft');
  assert.equal(await one.draftOutlivesRestart(chat), true);
  await idb.idle();
  assert.deepEqual(onPc(chat), NEWER);
  assert.ok(!sent(chat).includes(''));
  offline();
  idb.full = true;
  assert.equal(await one.draftOutlivesRestart(chat), true, 'nor without a PC and without room on this device');
  assert.equal(await one.draftOutlivesRestart('cv_unknown'), true, 'nor in a task that has no chat yet');
});

test('words the PC did not take hold back a restart only when this device cannot keep them either', async () => {
  const chat = await fresh();
  offline();
  const one = await openWindow();
  one.updateDraft(chat, { text: 'Call Anna' });
  idb.full = true;
  assert.equal(await one.draftOutlivesRestart(chat), false, 'the words would be lost');
  idb.full = false;
  assert.equal(await one.draftOutlivesRestart(chat), true);
  assert.equal(shown(await openWindow(), chat).text, 'Call Anna', 'they are there after the start');
  await online();
  assert.equal(onPc(chat).text, 'Call Anna', 'and go to the PC with the next connection');
  one.updateDraft('cv_unknown', { text: 'Belongs to no chat' });
  assert.equal(await one.draftOutlivesRestart('cv_unknown'), false);
});

test('a PC that is slow to answer does not hold back a restart: the words are kept on this device', async () => {
  const chat = await fresh();
  const one = await openWindow();
  const release = holdAnswer();
  one.updateDraft(chat, { text: 'Call Anna' });
  let outlives: boolean | undefined;
  const asked = one.draftOutlivesRestart(chat).then((kept) => { outlives = kept; });
  await idb.idle();
  assert.equal(outlives, true, 'answered while the PC still thinks');
  assert.equal(rowOf(chat)?.text, 'Call Anna');
  assert.deepEqual(sent(chat), ['Call Anna'], 'and they are on their way to the PC');
  release();
  await asked;
  await idb.idle();
  assert.equal(rowOf(chat), undefined, 'the PC has them: nothing is sent again after the start');
});

// ------------------------------------------------------------------ draftsSeeded

test('saved drafts count as loaded only for the person and the connection that asked for them', async () => {
  const chat = await fresh();
  const { draftFor, draftsSeeded, seedDrafts } = await import('../../../src/ui/chat/composer/draft.ts');
  const { loadAll } = await import('../../../src/ui/lib/store.ts');
  let who = OWNER;
  const asked: Array<(state: unknown) => void> = [];
  Object.assign(answers, {
    'session.info': () => ({ ...who }), 'settings.get': () => ({ profile: { name: 'Alex' } }), 'chats.list': () => [summary(chat)], 'agents.list': () => [],
    'agents.activity': () => [], 'todos.list': () => [], 'tasks.list': () => [], 'accounts.list': () => [], 'usage.list': () => [],
    'ui.state': () => new Promise((resolve) => { asked.push(resolve); }),
  });
  /** Loads as the app does after a connect or a switch of person; its saved drafts arrive when the test says so. */
  const load = async () => {
    const count = asked.length, done = loadAll();
    for (let turn = 0; asked.length === count && turn < 200; turn++) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(asked.length, count + 1, 'the PC is asked for the saved drafts');
    return { arrives: async (drafts: Record<string, string>) => { asked[count]({ drafts, draftRefs: refs(...Object.keys(drafts)) }); await done; } };
  };

  const asOwner = await load();
  assert.deepEqual(stateRequest, { boundDrafts: true }, 'ask a reference-aware PC for a complete bound view');
  seedDrafts({ draftScope: 'owner', draftRefs: refs(chat), drafts: { [chat]: 'Kept on this device' } });
  assert.equal(draftFor(chat).peek().text, 'Kept on this device');
  assert.equal(draftsSeeded.peek(), false, "this device's copy is not the PC's answer");

  seedDrafts({ drafts: { [chat]: 'No reference' } });
  assert.equal(draftsSeeded.peek(), false);
  assert.equal(draftFor(chat).peek().text, 'Kept on this device', 'a number alone cannot replace a bound draft');

  who = member('per_2');
  const asMember = await load();
  assert.equal(draftsSeeded.peek(), false, 'the person changed');
  await asOwner.arrives({ [chat]: "The owner's words" });
  assert.equal(draftsSeeded.peek(), false, "a late answer to the owner says nothing about the member's drafts");
  assert.equal(draftFor(chat).peek().text, '', 'and does not show in their field');
  await asMember.arrives({});
  assert.equal(draftsSeeded.peek(), true);

  offline();
  assert.equal(draftsSeeded.peek(), false, 'without a connection nobody knows what the PC holds now');
  rpc.status.value = 'open';
  who = OWNER;
  const back = await load();
  assert.equal(draftsSeeded.peek(), false);
  await back.arrives({ [chat]: 'Saved on the PC' });
  assert.equal(draftsSeeded.peek(), true);
  assert.equal(draftFor(chat).peek().text, 'Saved on the PC');

  who = { ...OWNER };
  delete who.chatRefs;
  const legacy = await load();
  assert.equal(stateRequest, undefined, 'an older PC does not know the new parameter');
  await legacy.arrives({});
  assert.equal(draftsSeeded.peek(), false);
  assert.equal(draftFor(chat).peek().text, 'Saved on the PC', 'an old PC cannot clear the reference-bound field');
});

test('a restart follows the original chat to its new number, not the new chat at the old number', async () => {
  const chat = await fresh(), moved = chat + '_moved';
  offline();
  await write(await openWindow(), chat, 'Carry this', [PLAN]);
  const { conversations } = await import('../../../src/ui/lib/store.ts');
  conversations.value = [summary(chat, ref('replacement')), summary(moved, ref(chat))];
  const again = await openWindow();
  assert.deepEqual(shown(again, chat), { text: '', files: [] });
  assert.deepEqual(shown(again, moved), { text: 'Carry this', files: ['Site plan.pdf'] });
  await online();
  assert.deepEqual(sent(chat), []);
  assert.equal(pc.get(moved)?.chatRef, ref(chat));
  assert.deepEqual(onPc(moved), { text: 'Carry this', files: ['Site plan.pdf'] });
});
