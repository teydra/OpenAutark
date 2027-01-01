// What the app shows about a meeting's time controls and guests (ui/meeting/guest-host.ts with MeetingGuests.tsx and MeetingSettings.tsx):
// the way guests come in is the one really in force – after a removal they ask, whatever the setting says, until the person
// chooses again –, and the guests' chat counts as read while it is open, also once its log is full.
// The real components and the real host side run here (bundled with esbuild, in node:vm over a small DOM stand-in); the
// link itself, the call and the stores are stubbed.
// Owns: these assertions. Never: what the link lets through (guest-link.test.ts), sound or pictures.

import { test } from 'node:test';
import { build } from '../../../scripts/esbuild-api.mjs';
import assert from 'node:assert/strict';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { Node, tinyDocument } from '../../helpers/dom-node.ts';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');

/** The modules replaced, by their path under src/ui. `lab` is this test's side of them. */
const STUBS: Record<string, string> = {
  'lib/store.ts': `import { computed, signal } from '@preact/signals';
    lab.chat = signal({ id: 'c1', title: 'Standup', settings: { room: true, guests: 'direct' } });
    lab.present = signal(true);
    export const conversationMap = computed(() => new Map(lab.present.value ? [['c1', lab.chat.value]] : []));
    export const settings = signal({ profile: {} }); export const ensureConversation = async () => undefined; export const agentName = (id) => id;`,
  'lib/self-identity.ts': `export const selfIdentity = () => ({ name: 'Ada' });`,
  'lib/avatar.tsx': 'export const Avatar = () => null;',
  'lib/panel.tsx': 'export const Panel = (props) => props.children;',
  'lib/router.ts': `import { signal } from '@preact/signals'; export const route = signal({ view: 'meeting', chat: 'c1' }); export const navigate = () => {}; export const closeMeetingSettings = () => {}; export const back = () => {};
    export const leaveGone = () => {}; export const showsChat = (id) => (at) => at.chat === id;`,
  'lib/session.ts': `import { signal } from '@preact/signals';
    export const session = lab.session = signal({ kind: 'owner' });
    export const negotiated = session, sessionConfirmed = () => true;
    export const can = (method) => !lab.allowed || lab.allowed.includes(method);`,
  'lib/rpc.ts': 'export const rpc = { call: async (method, params) => { if (method === "guests.links") { lab.asked += 1; return { doors: [] }; } if (method === "guests.waiting") return { asks: [] }; lab.requests.push([method, params]); return {}; }, on: () => () => {}, onOpen: () => () => {} };',
  'lib/toasts.ts': 'export const pushToast = () => {}; export const toastError = () => {};',
  'lib/ui.tsx': 'export const Icon = () => null;',
  'settings/controls.tsx': `import { h } from 'preact';
    export const Segmented = (props) => h('segmented', { 'aria-label': props.label, onChoose: (event) => { if (event.value !== props.value) props.onChange(event.value); } }, props.value);
    export const Group = (props) => props.children; export const ActionButton = (props) => h('action', { onChoose: props.onClick }, props.label); export const Toggle = () => null; export const TextField = () => null;
    export const Row = (props) => h('row', { 'aria-label': props.label }, props.hint && h('small', null, props.hint), props.children);`,
  'shell/notices.ts': 'export const NOTICE_PRIORITY = {};',
  'calls/CallSheet.tsx': 'export const SheetFrame = (props) => props.children;',
  'calls/call-live-store.ts': 'export const liveInChat = () => undefined;',
  'chat/call/CallHeader.tsx': 'export const inCallHere = () => true; export const hangUp = () => {};',
  'chat/call/media-relay.ts': 'export const keepMediaRelay = () => {}; export const mediaRelayServers = () => []; export const guestRelays = async () => undefined;',
  'chat/call/people-call.ts': `export const onMemberLines = () => {}; export const peopleCalls = (calls) => calls;
    export const peopleCircle = () => ({ audio: { update() {}, receive() {} }, stop() {} });`,
  'chat/chat-actions.ts': `export const setGuests = async (chat, guests) => { lab.saved.push(guests); lab.chat.value = { ...chat, settings: { ...chat.settings, guests } }; };
    export const archive = () => {}; export const changeImage = () => {}; export const remove = () => {}; export const rename = () => {}; export const setEveryone = async () => {}; export const setMuted = () => {}; export const setOutsideAgents = async () => {}; export const setOutsideLink = () => {};`,
  'chat/details/Members.tsx': 'export const Members = () => null; export const visibleMemberRows = () => [];',
  'meeting/NewMeeting.tsx': 'export const newMeeting = { value: false };',
  'meeting/open-meeting.ts': `export const meetingName = (chat) => chat.title; export const canInvite = () => true; export const inviteTo = () => {};
    export const joinMeeting = async () => undefined; export const openMeeting = () => {}; export const runningMeeting = () => undefined;`,
  'meeting/guest-link.ts': `let ids = 0;
    export const MAX_GUEST_TEXT = 1000; export const cleanGuestName = (name) => name ?? ''; export const guestId = () => 'person-' + ++ids; export const guestPeople = () => [];
    let made = 0; // lab.link is the meeting's link as the runtime keeps it, each of lab.links one time this window answered it
    export const hostGuests = async (events, rpc, { make }) => {
      const link = { events, direct: [], removed: [], recorded: [] };
      if (lab.link || make) {
        lab.link ||= 'https://openautark.com/meet/#' + ++made;
        lab.links.push(link);
        queueMicrotask(() => events.ready(lab.link));
      } else queueMicrotask(() => events.ended());
      return { direct: (on) => link.direct.push(on), admit() {}, decline() {}, remove: (id) => link.removed.push(id), people() {}, recording: (name) => link.recorded.push(name), signal: () => true, say: () => true, inCall() {}, callEnded() {}, close: async (end) => { link.closed = true; if (end) lab.link = ''; return true; } };
    };`,
};

const bundle = await build({
  stdin: { resolveDir: UI, loader: 'ts', contents: `export { h, render } from 'preact'; export { signal } from '@preact/signals'; export { CopyGuestLink, GuestChat, GuestSheet, MeetingLink } from './meeting/MeetingGuests.tsx';
    export { GUEST_HINT, MeetingSettings } from './meeting/MeetingSettings.tsx'; export { endGuests, guestRoom, removeGuest, startGuests, watchGuests } from './meeting/guest-host.ts';` },
  bundle: true, write: false, format: 'iife', globalName: 'page', jsx: 'automatic', jsxImportSource: 'preact', logLevel: 'silent',
  plugins: [{
    name: 'stubs',
    setup(esbuild) {
      esbuild.onResolve({ filter: /^\.\.?\/.*\.tsx?$/ }, (args) => {
        const file = path.resolve(args.resolveDir, args.path);
        const name = path.relative(UI, file).split(path.sep).join('/');
        return name in STUBS ? { path: name, namespace: 'stub' } : { path: file };
      });
      esbuild.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => ({ contents: STUBS[args.path]!, loader: 'js', resolveDir: path.join(UI, path.dirname(args.path)) }));
    },
  }],
});

/** Waits for the state itself, not for a time. */
async function until(what: string, holds: () => boolean): Promise<void> {
  const end = Date.now() + 3_000;
  while (!holds()) {
    if (Date.now() > end) assert.fail(`never: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

interface Link { closed?: boolean; events: { line(line: object): void }; direct: boolean[]; removed: string[]; recorded: string[] }
/** A window in the call of the meeting "Standup", whose setting lets guests join directly. */
function app(rtc = true) {
  const lab = { allowed: undefined as string[] | undefined, requests: [] as unknown[], saved: [] as string[], copied: [] as string[], link: '', asked: 0, links: [] as Link[],
    present: undefined as unknown as { value: boolean }, session: undefined as unknown as { value: { kind: string; secure?: boolean } | null },
    chat: undefined as unknown as { value: { settings: object; createdBy?: string; members?: object[]; archivedAt?: number } } };
  const context = vm.createContext({ lab, document: tinyDocument, RTCPeerConnection: rtc ? class {} : undefined, setTimeout, clearTimeout, queueMicrotask, console, navigator: { clipboard: { writeText: async (text: string) => { lab.copied.push(text); } } } });
  vm.runInContext(`${bundle.outputFiles[0]!.text}\nglobalThis.page = page;`, context);
  const { page } = context as unknown as { page: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any
  const calls = page.signal([{ conversationId: 'c1', callId: 'k1', members: [] }]);
  page.watchGuests(calls, () => true);
  const draw = (component: string, props: object) => { const root = new Node('main'); page.render(page.h(page[component], props), root); return root; };
  return { lab, page, draw, calls };
}

test('only a page that can hold a guest link asks for the earlier ones, and once', () => {
  const { lab } = app();
  assert.equal(lab.asked, 0, "the PC's own page in a browser would be refused");
  lab.session.value = null;
  lab.session.value = { kind: 'device', secure: false };
  assert.equal(lab.asked, 0, 'nor a device without a secure link');
  lab.session.value = { kind: 'device', secure: true };
  lab.session.value = { kind: 'device', secure: true };
  assert.equal(lab.asked, 1);
});

test('a window without a guest watcher cannot open a link that would outlive withdrawal', async () => {
  const { lab, page } = app(false);
  await page.startGuests('c1');
  lab.present.value = false;
  assert.equal(lab.links.length, 0);
});

test('only the active employee creator gets time controls, not the other settings', () => {
  const { lab, draw } = app();
  lab.allowed = ['meetings.reschedule'];
  const actions = (createdBy: string, leftAt?: number) => {
    lab.chat.value = { ...lab.chat.value, createdBy, members: [{ memberId: 'human', leftAt }],
      settings: { meeting: 'restricted', guests: 'off', when: { start: Date.now() + 60_000, end: Date.now() + 120_000 } } };
    return draw('MeetingSettings', { conversationId: 'c1' }).all('action');
  };
  assert.deepEqual(actions('owner'), []);
  assert.deepEqual(actions('human', 100), []);
  const mine = actions('human');
  assert.deepEqual(mine.map((action) => action.textContent), ['Change', 'Remove']);
  mine[1]!.fire('Choose');
  assert.deepEqual(JSON.parse(JSON.stringify(lab.requests)), [['meetings.reschedule', { id: 'c1', when: null }]]);
});

test('after a removal guests ask, and both settings say so; choosing "Join directly" again opens the link again', async () => {
  const { lab, page, draw } = app();
  const sheet = draw('GuestSheet', { conversationId: 'c1', open: true, onClose() {} });
  const settings = draw('MeetingSettings', { conversationId: 'c1' });
  const shown = () => [sheet, settings].map((root) => root.all('segmented')[0]!.textContent);
  const hints = (access: string) => [sheet, settings].every((root) => root.textContent.includes(page.GUEST_HINT[access]));
  await until('the link is open to everyone', () => lab.links[0]?.direct.at(-1) === true && !!page.guestRoom('c1').link);
  assert.deepEqual([shown(), hints('direct')], [['direct', 'direct'], true]);

  page.removeGuest('c1', 'guest:jo-id-1');
  assert.deepEqual([...lab.links[0]!.removed], ['jo-id-1']);
  await until('both show that guests ask now', () => shown().join() === 'ask,ask');
  assert.ok(hints('ask') && !hints('direct'));
  assert.match(sheet.textContent, /now ask to join/);

  const before = lab.links[0]!.direct.length;
  settings.all('segmented')[0]!.fire('Choose', { value: 'direct' });
  await until('open again', () => shown().join() === 'direct,direct');
  assert.deepEqual([...lab.links[0]!.direct].slice(before), [true]);
  assert.doesNotMatch(sheet.textContent, /now ask to join/);
});

test('switched off after a removal nobody is heard, without opening for a moment; allowed again the same link follows the setting, an ended one does not come back', async () => {
  const { lab, page, draw } = app();
  const sheet = draw('GuestSheet', { conversationId: 'c1', open: true, onClose() {} });
  const shown = () => sheet.all('segmented')[0]!.textContent;
  const open = () => !lab.links.at(-1)!.closed && lab.links.at(-1)!.direct.at(-1) === true && shown() === 'direct';
  await until('the link is open to everyone', () => lab.links[0]?.direct.at(-1) === true && !!page.guestRoom('c1').link);
  page.removeGuest('c1', 'guest:jo-id-1');
  await until('guests ask now', () => shown() === 'ask');
  const before = lab.links[0]!.direct.length;
  sheet.all('segmented')[0]!.fire('Choose', { value: 'off' });
  await until('off', () => shown() === 'off' && !page.guestRoom('c1').hosting);
  assert.deepEqual([lab.saved, [...lab.links[0]!.direct].slice(before)], [['off'], []]);
  sheet.all('segmented')[0]!.fire('Choose', { value: 'direct' });
  await until('answered again, open', open);
  assert.match(page.guestRoom('c1').link, /#1$/);

  page.removeGuest('c1', 'guest:kim-id-1');
  await until('guests ask again', () => shown() === 'ask');
  await page.endGuests('c1');
  await page.startGuests('c1');
  await until('the next link follows the setting', open);
  assert.match(page.guestRoom('c1').link, /#2$/);
});

test('an invite-only meeting asks every guest, also where "Join directly" is stored, and offers no such choice', async () => {
  const { lab, page, draw } = app();
  lab.chat.value = { ...lab.chat.value, settings: { meeting: 'restricted', guests: 'direct' } };
  const sheet = draw('GuestSheet', { conversationId: 'c1', open: true, onClose() {} });
  await until('the link is open', () => !!page.guestRoom('c1').link);
  assert.ok(!lab.links[0]!.direct.includes(true));
  assert.equal(sheet.all('segmented')[0]!.textContent, 'ask');
  assert.ok(sheet.textContent.includes(page.GUEST_HINT.ask));
});

test('a live call cannot keep a link open or reopen it after its meeting disappears, is archived or stops being a meeting', async () => {
  for (const change of ['removed', 'archived', 'ordinary chat']) {
    const { lab, page, calls } = app();
    await page.startGuests('c1');
    assert.ok(page.guestRoom('c1').link);
    if (change === 'removed') lab.present.value = false;
    else if (change === 'archived') lab.chat.value = { ...lab.chat.value, archivedAt: 123 };
    else lab.chat.value = { ...lab.chat.value, settings: { guests: 'direct' } };
    assert.equal(calls.value.length, 1);
    assert.equal(lab.links[0]!.closed, true, change);
    assert.equal(page.guestRoom('c1').link, '');
    await page.startGuests('c1');
    assert.equal(lab.links.length, 1, change);
  }
});

test('a restricted meeting waits for identity, respects a runtime-visible CEO and closes when the projected person leaves', async () => {
  const { lab, page } = app();
  lab.session.value = null;
  lab.chat.value = { ...lab.chat.value, settings: { meeting: 'restricted' }, members: [{ memberId: 'per_second' }] };
  await page.startGuests('c1');
  assert.equal(lab.links.length, 0);
  lab.session.value = { kind: 'owner' };
  await page.startGuests('c1');
  assert.ok(page.guestRoom('c1').link, 'an invited CEO need not be the human row');
  page.endGuests('c1');
  lab.session.value = { kind: 'person' };
  const others = [{ memberId: 'owner' }, { memberId: 'per_second' }];
  lab.chat.value = { ...lab.chat.value, members: [...others, { memberId: 'human' }] };
  await page.startGuests('c1');
  assert.ok(page.guestRoom('c1').link);
  lab.chat.value = { ...lab.chat.value, members: [...others, { memberId: 'human', leftAt: 123 }] };
  assert.equal(lab.links[1]!.closed, true);
  assert.equal(page.guestRoom('c1').hosting, false);
  await page.startGuests('c1');
  assert.equal(lab.links.length, 2);
});

test('withdrawal while opening stops this window even if the chat returns before the link is there', async () => {
  const { lab, page } = app();
  const opening = page.startGuests('c1');
  lab.present.value = false;
  lab.present.value = true;
  await opening;
  assert.equal(lab.links[0]!.closed, true);
  assert.equal(page.guestRoom('c1').busy, false);
  await page.startGuests('c1');
  assert.ok(page.guestRoom('c1').link);
  assert.deepEqual(lab.links.filter((link) => !link.closed).length, 1);
});

test('the guests are told who records the meeting, and when it ended', async () => {
  const { lab, page, calls } = app();
  await page.startGuests('c1');
  const told = () => lab.links[0]?.recorded.at(-1);
  await until('nobody records yet', () => told() === '');
  const [call] = calls.value;
  calls.value = [{ ...call, recording: { id: 'r1', by: 'ada', name: 'Ada', startedAt: '2026-12-19T10:00:00.000Z' } }];
  await until('the guests know that Ada records', () => told() === 'Ada');
  calls.value = [call];
  await until('the guests know that it ended', () => told() === '');
});

test('the open guest chat counts as read, also when its log is full and every line drops an old one', async () => {
  const { lab, page, draw } = app();
  await page.startGuests('c1');
  const say = (n: number) => lab.links[0]!.events.line({ from: 'jo-id-1', name: 'Ada', text: `line ${n}`, guest: true });
  const root = draw('GuestChat', { conversationId: 'c1' });
  const read = () => { const room = page.guestRoom('c1'); return room.seen === room.lines.length; };
  for (let n = 0; n < 200; n++) say(n);
  await until('all of them read', read);
  assert.equal(page.guestRoom('c1').lines.length, 200);
  for (let n = 200; n < 204; n++) { // more than one: the first may still meet an effect that was due anyway
    say(n);
    assert.ok(!read());
    await until(`line ${n} read`, read);
  }
  assert.deepEqual(root.all('b').map((node) => node.textContent), ['Ada · Guest'], 'one group of one guest, marked once');
});

test('a meeting card’s "Copy link" makes the guest link at the first press, not before; a meeting’s own link is copied as it is', async () => {
  const { lab, draw } = app();
  const chat = { id: 'c1', title: 'Standup', settings: { room: true } };
  const press = draw('CopyGuestLink', { chat });
  assert.equal(draw('MeetingLink', { chat }).textContent, '', 'no row before there is a link');
  assert.equal(lab.links.length, 0, 'showing the card makes no link');
  press.all('button')[0]!.fire('Click');
  await until('copied', () => lab.copied.length === 1);
  assert.deepEqual([...lab.copied], ['https://openautark.com/meet/#1']);
  const card = draw('MeetingLink', { chat });
  await until('shown', () => card.textContent.includes('https://openautark.com/meet/#1') && card.textContent.includes('Works while Autark is open on this PC.'));

  const own = 'https://meet.google.com/abc-defg-hij';
  const other = draw('MeetingLink', { chat: { id: 'c2', title: 'Sales', settings: { room: true, outsideLink: own } } });
  assert.ok(other.textContent.includes(own));
  assert.equal(draw('CopyGuestLink', { chat: { id: 'c2', title: 'Sales', settings: { room: true, outsideLink: own } } }).all('button').length, 0, 'one Copy link, in that link\'s row');
  other.all('button')[0]!.fire('Click');
  await until('its own link copied', () => lab.copied.length === 2);
  assert.deepEqual([lab.copied[1], lab.links.length], [own, 1]);
});
