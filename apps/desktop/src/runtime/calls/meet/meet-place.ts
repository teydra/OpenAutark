// F4 (meetings, PR 2): the Google Meet PLACE – the seat joins ONE call as one more client of the Audio Port, the way `wf call pipe` does:
// the meeting's audio goes into the call as a leg named "Google Meet", the agent's voice comes out through the seat page's microphone.
// An isolated off-screen Chrome (seat-browser.ts) opens the link, names itself, knocks ONCE and waits; when the host lets it in, the
// pump (seat-audio.ts) and the port link (memoryWire, audio-port/wire.ts) carry the audio both ways. Everything the meeting says is
// `caller:Google Meet`: outside audio, never the person – it cannot stop work, give orders or get private context, also when the
// person sits in that meeting. The voice starts quiet (it answers when it is addressed).
// The seat leaves when: the host does not admit it (denied: one line, no second try, no other identity), nobody admits it within
// 10 minutes, the call is cancelled, the tab leaves meet.google.com, the call ends or the agent steps out, or the meeting ends. At
// most one seat per chat, and none while a call already runs there. The voice is checked BEFORE anything a host could see happens.
// Owns: the visit's steps and its end. Never: the call's rules (the port and the hub), Meet's page (meet-dom.ts), the entry or the
// disclosure (PR 3: chat.call {meeting}), a second list of meeting links (isMeetingUrl) or a setting.

import { WorkforceError } from '../../../shared/errors.ts';
import { AUDIO_PORT_FRAME_BYTES, type AudioPortServerFrame } from '../../../shared/model/call-live.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { isMeetingUrl } from '../../calendar/sources/ics.ts';
import type { AudioPortServer } from '../audio-port/server.ts';
import { portOf } from '../audio-port/wiring.ts';
import { memoryWire } from '../audio-port/wire.ts';
import { callHub } from '../live/hub-of.ts';
import { askToJoin, continueAsGuest, leaveCall, MEET_HOST, meetState, onMeet, readMeet, typeName, type MeetPage, type MeetSnapshot } from './meet-dom.ts';
import { openSeatBrowser, type SeatBrowser } from './seat-browser.ts';
import { pageEval, SeatPump, type PageEval } from './seat-audio.ts';
import { seatPageScript } from './seat-page.ts';

/** The leg's name in the call row, and the label of everything the meeting says. */
export const MEET_PLACE = 'Google Meet';
export const MEET_SOURCE = 'caller:Google Meet' as const;
/** How long a knock waits for the host (DESIGN: 10 minutes). */
export const LOBBY_MAX_MS = 10 * 60_000;
/** How long the prejoin page may take to show its name field and its join button. */
export const PREJOIN_MAX_MS = 60_000;
const POLL_MS = 1_000;
/** The seat is named for what it is. */
export const SEAT_NAME_SUFFIX = ' (AI)';

/** What the place needs of the seat's browser; a test brings a fake page. */
export interface SeatHandle extends MeetPage { profile: string; close(): Promise<void> }

export interface MeetPlaceDeps {
  /** Tests: the port to link into (default: the runtime's, portOf). */
  port?: AudioPortServer;
  openSeat?: (services: RuntimeServices, seatId: string) => Promise<SeatHandle>;
  /** Fake time for the lobby wait. */
  clock?: { now(): number; sleep(ms: number): Promise<void> };
}

export interface JoinMeetOptions { url: string; chatId: string; agentId: string }

export interface MeetSeat {
  /** Leaves the meeting and closes the seat (also while it still knocks). */
  cancel(): void;
  /** Resolves when the seat is gone: browser closed, profile deleted. */
  readonly closed: Promise<void>;
}

const realClock = { now: () => Date.now(), sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)) };

const seatsOf = new WeakMap<object, Map<string, MeetSeat>>();

/** Shutdown of the runtime: every seat leaves its meeting and closes its browser (also one that still knocks). */
export function stopMeetSeats(services: object): Promise<void> {
  const seats = seatsOf.get(services);
  if (!seats) return Promise.resolve();
  const all = [...seats.values()];
  for (const seat of all) seat.cancel();
  return Promise.all(all.map((seat) => seat.closed)).then(() => undefined);
}

const LINES = {
  denied: { en: 'The host did not let the seat into the Google Meet. It did not try again.', de: 'Der Gastgeber hat den Sitz nicht ins Google Meet gelassen. Es gab keinen zweiten Versuch.' },
  lobby: { en: 'Nobody let the seat into the Google Meet within 10 minutes, so it left.', de: 'Niemand hat den Sitz innerhalb von 10 Minuten ins Google Meet gelassen. Er ist wieder gegangen.' },
  elsewhere: { en: 'The link led away from Google Meet, so the seat left.', de: 'Der Link hat von Google Meet weggeführt. Der Sitz ist wieder gegangen.' },
  join: { en: 'The seat could not join the Google Meet', de: 'Der Sitz konnte dem Google Meet nicht beitreten' },
} as const;

function language(s: RuntimeServices): 'en' | 'de' {
  try { return s.settings.get().profile?.language?.trim().toLowerCase().startsWith('de') ? 'de' : 'en'; } catch { return 'en'; }
}

function note(s: RuntimeServices, chatId: string, agentId: string, text: string): void {
  try { s.chats.status(chatId, { type: 'note', text }, { authorId: agentId }); } catch (error) { try { s.log.warn('meet seat note not stored', { chatId, error: String(error) }); } catch { /* no log */ } }
}

async function defaultOpen(s: RuntimeServices, seatId: string): Promise<SeatHandle> {
  const dataDir = s.paths?.data;
  if (!dataDir) throw new WorkforceError('unavailable', 'This runtime has no data folder for a seat.');
  let lang: string | undefined;
  try { lang = s.settings.get().profile?.language?.trim() || undefined; } catch { lang = undefined; }
  const browser: SeatBrowser = await openSeatBrowser({ dataDir, callId: seatId, ...(lang ? { lang } : {}) });
  return { profile: browser.profile, eval: pageEval(browser.cdp, browser.sessionId), send: (method, params = {}) => browser.cdp.send(method, params, browser.sessionId), close: () => browser.close() };
}

/**
 * The seat joins `url` for `agentId` in the chat `chatId`. Returns at once with a handle; the visit goes on in the background and
 * writes its news into the chat. Throws (nothing started, no knock) when the link is no Google Meet link, a seat or a call is
 * already there, or no live voice is free.
 */
export async function joinMeet(services: object, options: JoinMeetOptions, deps: MeetPlaceDeps = {}): Promise<MeetSeat> {
  const s = services as RuntimeServices;
  const { url, chatId, agentId } = options;
  let host = '';
  try { host = new URL(url).hostname; } catch { /* not a link */ }
  if (!isMeetingUrl(url) || host !== MEET_HOST) throw new WorkforceError('bad_request', 'The seat joins Google Meet links only.');
  const agent = s.org.get(agentId);
  if (!agent) throw new WorkforceError('not_found', 'Agent not found.');
  if (!s.chats.get(chatId)) throw new WorkforceError('not_found', 'Chat not found.');
  const seats = seatsOf.get(services) ?? seatsOf.set(services, new Map()).get(services)!;
  if (seats.has(chatId)) throw new WorkforceError('conflict', 'A seat already knocks or sits in a Google Meet from this chat.');
  if (callHub(services)?.byChat(chatId)) throw new WorkforceError('conflict', 'A call already runs in this chat.');
  const port = deps.port ?? portOf(services);
  if (!port) throw new WorkforceError('unavailable', 'The Audio Port is not running.');
  // before anything a host can see: a seat that cannot speak is never knocked in
  const problem = port.callerVoiceProblem();
  if (problem) { note(s, chatId, agentId, problem); throw new WorkforceError('unavailable', problem); }

  const clock = deps.clock ?? realClock;
  const words = (key: keyof typeof LINES) => LINES[key][language(s)];
  const seatId = `meet-${chatId}-${clock.now().toString(36)}`;
  let cancelled = false;
  let finish: () => void = () => undefined;
  let leave: () => void = () => { cancelled = true; };
  const closed = new Promise<void>((resolve) => { finish = resolve; });
  const seat: MeetSeat = { cancel: () => leave(), closed };
  seats.set(chatId, seat);
  void (async () => {
    let handle: SeatHandle | undefined;
    let pump: SeatPump | undefined;
    let offBus: (() => void) | undefined;
    let end: ReturnType<typeof memoryWire>['end'] | undefined;
    let over = false;
    let wake: () => void = () => undefined;
    // one end for every way out: the meeting is left once, the pump and the link stop, the browser closes and its profile goes
    const shutdown = async (line?: string): Promise<void> => {
      if (over) return;
      over = true;
      if (line) note(s, chatId, agentId, line);
      pump?.stop();
      offBus?.();
      if (handle) {
        try { await leaveCall(handle, await readMeet(handle)); } catch { /* the page is gone or already left */ }
        try { if (end?.open) end.control({ t: 'end' }); } catch { /* ended */ }
        try { await handle.close(); } catch (error) { try { s.log.warn('meet seat did not close cleanly', { chatId, error: String(error) }); } catch { /* no log */ } }
      } else try { if (end?.open) end.control({ t: 'end' }); } catch { /* ended */ }
      if (seats.get(chatId) === seat) seats.delete(chatId);
      wake();
      finish();
    };
    leave = () => { cancelled = true; wake(); };
    try {
      handle = await (deps.openSeat ?? defaultOpen)(s, seatId);
      await handle.send('Page.enable');
      await handle.send('Page.addScriptToEvaluateOnNewDocument', { source: seatPageScript() });
      await handle.send('Browser.grantPermissions', { origin: `https://${MEET_HOST}`, permissions: ['audioCapture'] });
      await handle.send('Page.navigate', { url });
      const name = `${agent.name}${SEAT_NAME_SUFFIX}`;
      const began = clock.now();
      let named = false;
      let knockedAt = 0;
      let callId: string | undefined;
      let snapshot: MeetSnapshot | undefined;
      for (;;) {
        if (cancelled) { await shutdown(); return; }
        try { snapshot = await readMeet(handle); } catch (error) { if (over) return; snapshot = undefined; if (clock.now() - began > PREJOIN_MAX_MS && !knockedAt) throw error; }
        if (snapshot) {
          if (snapshot.url && !onMeet(snapshot)) { await shutdown(words('elsewhere')); return; }
          const state = meetState(snapshot);
          if (state === 'denied') { await shutdown(words('denied')); return; }
          if (state === 'ended') { await shutdown(); return; }
          if (state === 'prejoin' && !knockedAt) {
            if (await continueAsGuest(handle, snapshot)) { /* the first step of a visitor who is not signed in; the name field comes next */ }
            else if (!named) named = await typeName(handle, snapshot, name);
            else if (await askToJoin(handle, snapshot)) knockedAt = clock.now(); // once: this seat never knocks a second time
          }
          if (state === 'in-call') break;
        }
        const waited = clock.now() - (knockedAt || began);
        if (knockedAt && waited > LOBBY_MAX_MS) { await shutdown(words('lobby')); return; }
        if (!knockedAt && waited > PREJOIN_MAX_MS) throw new WorkforceError('unavailable', 'The page showed no way to ask to join.');
        await Promise.race([clock.sleep(POLL_MS), new Promise<void>((resolve) => { wake = resolve; })]);
      }

      // admitted: one more client of the Audio Port, the meeting's audio is outside audio
      const page: PageEval = handle.eval;
      const running = new SeatPump(page);
      pump = running;
      const onFrame = (frame: AudioPortServerFrame): void => {
        if (frame.t === 'attached') callId = frame.callId;
        else if (frame.t === 'error') { void shutdown(`${words('join')}: ${frame.message}`); }
        else if (frame.t === 'ended') { void shutdown(); }
      };
      const link = memoryWire({ frame: onFrame, audio: (pcm) => running.push(pcm), closed: () => { void shutdown(); } });
      end = link.end;
      port.link(link.wire, { agentId, place: MEET_PLACE, quiet: true });
      link.end.control({ t: 'attach', chatId, source: MEET_SOURCE });
      running.start((frame) => { if (frame.byteLength === AUDIO_PORT_FRAME_BYTES) link.end.audio(frame); });
      try {
        offBus = s.bus.on('calls.state', (state) => {
          if (state.callId === callId && state.agents.find((one) => one.agentId === agentId)?.role === 'out') { leave(); }
        });
      } catch { /* no bus in tests */ }
      // stays in the meeting: watch the page – it ends the call when the meeting ends
      while (!over) {
        if (cancelled) { await shutdown(); return; }
        let page2: MeetSnapshot | undefined;
        try { page2 = await readMeet(handle); } catch { page2 = undefined; }
        if (page2) {
          if (page2.url && !onMeet(page2)) { await shutdown(words('elsewhere')); return; }
          if (meetState(page2) === 'ended') { await shutdown(); return; }
        }
        await Promise.race([clock.sleep(POLL_MS), new Promise<void>((resolve) => { wake = resolve; })]);
      }
    } catch (error) {
      await shutdown(`${words('join')}: ${error instanceof Error ? error.message : String(error)}`);
    }
  })();
  return seat;
}
