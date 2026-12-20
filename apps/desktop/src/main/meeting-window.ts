// An agent's own browser window in a meeting of another service (19.12.2026, host op 'meeting'): hidden, muted, one per
// seat, each with a session in memory only, so several agents sit in one meeting under their own names. The page's
// microphone and screen are the seat's (preload/meeting-page.ts); main picks the picture and presses the service's buttons.
// A whole call's seat (19.12.2026) is the same window with a camera that shows who is in the call, and a second one beside
// it for the sound (bridge-window.ts); main carries the one offer and answer between them. An agent's own seat with a portrait
// has a camera too: its portrait and name (owner's wish: the team looks the same in Meet and Teams as in Autark).
// Owns: those windows, where they may go, what they may reach – this PC's screen and microphone only in the moment an agent
// shares them –, and the choice of screen, window or area. Never: signs in, answers a test for humans, hosts a meeting,
// or imports electron values (desktop.ts injects them).

import type { BrowserWindow, DesktopCapturerSource, SourcesOptions } from 'electron';
import { WorkforceError } from '../shared/errors.ts';
import type { ScreenRect } from '../shared/api/host-bridge.ts';
import { MEETING_NAMES, meetingLink, onMeetingSite, type MeetingAsk, type MeetingCrop, type MeetingPage, type MeetingPhase, type MeetingPicture, type MeetingService, type MeetingSound, type MeetingTell } from '../shared/model/outside-meeting.ts';
import { BridgeWindow, type BridgeWindowDeps } from './bridge-window.ts';
import type { Placed } from './capture.ts';
import { MEETING_WORDS, ROBOT, lookAtMeeting, pressInMeeting, sharingRefused } from './meeting-steps.ts';
import { chromeUserAgent } from './workspace-session.ts';

export interface MeetingWindowDeps extends BridgeWindowDeps {
  preload: string;
  platform: NodeJS.Platform;
  /** Capture.screens(): the displays by number, in computer.act's pixels. */
  screens(): Placed[];
  /** desktopCapturer.getSources */
  getSources(options: SourcesOptions): Promise<DesktopCapturerSource[]>;
}

interface OpenSeat {
  window: BrowserWindow; service: MeetingService; name: string; entered: boolean; failed?: string; sharing: boolean;
  /** A whole call's seat: its sound, who its camera shows, and how often the service was asked to turn the camera on. */
  bridge?: BridgeWindow; roster: string[]; filming: number;
  /** An agent's own seat: its portrait (data: URL), drawn as its camera picture. */
  face?: string;
  /** Closes a window no runtime looks at any more (it restarted). */
  forgotten?: ReturnType<typeof setTimeout>;
  /** Set only while the page takes what this agent shares. */
  armed: { source: DesktopCapturerSource; sound: MeetingSound } | null;
}

const PAGE_MS = 8_000;
const FORGOTTEN_MS = 60_000;
const SMALLEST = 16;
const CAMERA_TRIES = 3;
const wait = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });
const refuse = (text: string) => new WorkforceError('bad_request', text);
const rect = ({ x, y, width, height }: ScreenRect) => `${width}×${height} at ${x},${y}`;

/** The screen an area lies on and the part of its picture to show. An area over an edge is cut there. */
export function cropOf(area: ScreenRect, screens: readonly ScreenRect[]): { screen: number; crop: MeetingCrop } {
  const cut = screens.map((screen) => {
    const x = Math.max(area.x, screen.x);
    const y = Math.max(area.y, screen.y);
    return { x, y, width: Math.min(area.x + area.width, screen.x + screen.width) - x, height: Math.min(area.y + area.height, screen.y + screen.height) - y };
  });
  const size = (one: ScreenRect) => (one.width >= SMALLEST && one.height >= SMALLEST ? one.width * one.height : 0);
  const screen = cut.reduce((best, one, index) => (size(one) > size(cut[best]) ? index : best), 0);
  if (!cut[screen] || !size(cut[screen])) throw refuse(`That area is on no screen or smaller than ${SMALLEST} pixels. Screens: ${screens.map((one, index) => `${index}: ${rect(one)}`).join('; ')}.`);
  const whole = screens[screen];
  const part = cut[screen];
  return { screen, crop: { x: (part.x - whole.x) / whole.width, y: (part.y - whole.y) / whole.height, width: part.width / whole.width, height: part.height / whole.height } };
}

export class MeetingWindows {
  private readonly deps: MeetingWindowDeps;
  private readonly seats = new Map<string, OpenSeat>();

  constructor(deps: MeetingWindowDeps) { this.deps = deps; }

  async ask(ask: MeetingAsk): Promise<MeetingTell> {
    if (ask.do === 'open') return this.open(ask.seat, ask.link, ask.name, ask.camera === true || ask.face !== undefined, ask.face);
    const seat = this.seats.get(ask.seat);
    if (ask.do === 'close') { if (seat) await this.close(ask.seat, seat); return {}; }
    if (!seat || seat.window.isDestroyed()) return ask.do === 'look' ? { phase: 'ended', words: 'the window is gone' } : Promise.reject(new WorkforceError('unavailable', 'This meeting window is closed.'));
    switch (ask.do) {
      case 'look': this.watched(ask.seat, seat); return this.look(seat);
      case 'offer': return { sdp: await this.page<string>(seat, 'offer') };
      case 'answer': await this.page(seat, 'answer', ask.sdp); return {};
      case 'voice': await this.page(seat, 'voice', ask.on); return {};
      case 'share': return this.share(seat, ask.picture, ask.sound);
      case 'people': {
        const { me, peers, ice, signals, names } = ask;
        seat.bridge ??= new BridgeWindow(this.deps, ask.seat);
        const { sends, guests } = await seat.bridge.exchange({ me, peers, ice, signals });
        seat.roster = [...new Set([...names, ...guests])];
        return { sends };
      }
      case 'unshare': seat.sharing = false; await this.page(seat, 'unshare'); return {};
    }
  }

  dispose(): void {
    for (const { window, forgotten, bridge } of this.seats.values()) { clearTimeout(forgotten); bridge?.destroy(); if (!window.isDestroyed()) window.destroy(); }
    this.seats.clear();
  }

  private watched(id: string, seat: OpenSeat): void {
    clearTimeout(seat.forgotten);
    seat.forgotten = setTimeout(() => { void this.close(id, seat); }, FORGOTTEN_MS);
  }

  private open(id: string, link: string, name: string, camera: boolean, face?: string): MeetingTell {
    const meeting = meetingLink(link); // checked again here: the window opens nothing else
    if (!meeting) throw refuse('This is no Google Meet, Microsoft Teams or Zoom meeting link.');
    if (this.seats.has(id)) throw refuse('This seat is taken.');
    const { service, url } = meeting;
    const session = this.deps.fromPartition(`meeting-${id}`, { cache: false });
    session.setUserAgent(chromeUserAgent(session.getUserAgent()), 'en-US'); // English pages: meeting-steps.ts reads their words
    const window = new this.deps.BrowserWindow({
      width: 1280, height: 800, show: false, skipTaskbar: true, focusable: false,
      webPreferences: {
        session, preload: this.deps.preload, additionalArguments: camera ? ['--autark-camera'] : [], sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, // Zoom joins in a frame
        webSecurity: true, webviewTag: false, backgroundThrottling: false, spellcheck: false, safeDialogs: true, navigateOnDragDrop: false, autoplayPolicy: 'no-user-gesture-required',
      },
    });
    const seat: OpenSeat = { window, service, name, entered: false, sharing: false, armed: null, roster: [], filming: 0, ...(face ? { face } : {}) };
    this.seats.set(id, seat);
    this.watched(id, seat);
    const contents = window.webContents;
    session.setPermissionCheckHandler((_contents, permission) => permission === 'media');
    session.setPermissionRequestHandler((_contents, permission, answer, details) => answer(details.isMainFrame && seat.armed !== null
      && (String(permission) === 'display-capture' || (permission === 'media' && seat.armed.sound.mic && 'mediaTypes' in details && details.mediaTypes?.join() === 'audio'))));
    session.setDevicePermissionHandler(() => false);
    session.setDisplayMediaRequestHandler((request, answer) => answer(seat.armed && request.frame === contents.mainFrame ? { video: seat.armed.source, ...(seat.armed.sound.pc ? { audio: 'loopback' } : {}) } : {}));
    session.on('will-download', (event) => event.preventDefault());
    contents.setAudioMuted(true); // the agent hears it through its voice, this PC stays quiet
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const stay = (event: Electron.Event, to: string) => { if (!onMeetingSite(service, to)) event.preventDefault(); };
    contents.on('will-navigate', (event) => stay(event, event.url));
    contents.on('will-redirect', (event) => { if (event.isMainFrame) stay(event, event.url); });
    contents.on('render-process-gone', () => { if (!window.isDestroyed()) window.destroy(); });
    contents.on('did-fail-load', (_event, code, text, _url, isMainFrame) => { if (isMainFrame && code !== -3) seat.failed = text || `error ${code}`; }); // -3: replaced by the next page
    contents.on('did-start-navigation', (event) => { if (event.isMainFrame && !event.isSameDocument) seat.failed = undefined; });
    void window.loadURL(url).catch(() => undefined); // did-fail-load says it
    return { phase: 'joining' };
  }

  private async look(seat: OpenSeat): Promise<MeetingTell> {
    if (seat.failed) return { phase: seat.entered ? 'ended' : 'refused', words: `the page did not load (${seat.failed})` };
    const args = [MEETING_WORDS[seat.service], ROBOT, seat.name, seat.entered];
    const seen = await this.run<{ phase: MeetingPhase; words?: string }>(seat, `(${lookAtMeeting})(${args.map((one) => JSON.stringify(one)).join(',')})`).catch(() => null);
    if (!seen) {
      if (seat.entered) throw new WorkforceError('unavailable', 'The meeting page does not answer.'); // the seat gives up after a few of these
      return { phase: 'joining' }; // between two pages
    }
    if (seen.phase === 'in') seat.entered = true;
    if (seat.bridge) await this.bridged(seat, seen.phase === 'in');
    else if (seat.face) await this.faced(seat, seen.phase === 'in').catch(() => undefined); // between two pages; the next look draws it
    if (!seat.sharing || (await this.page<ReturnType<MeetingPage['state']>>(seat, 'state')).sharing) return seen;
    seat.sharing = false;
    return { ...seen, stopped: true };
  }

  /** A whole call's seat: the names on its camera and, once in, the sound between the two windows. */
  private async bridged(seat: OpenSeat, inside: boolean): Promise<void> {
    await this.page(seat, 'roster', seat.roster).catch(() => undefined); // between two pages; the next look draws it
    if (!inside) return;
    const { leg, filmed } = await this.page<ReturnType<MeetingPage['state']>>(seat, 'state');
    if (['none', 'failed', 'closed'].includes(leg)) await this.page(seat, 'answer', await seat.bridge!.answer(await this.page<string>(seat, 'offer')));
    if (!filmed && seat.filming < CAMERA_TRIES && await this.run<boolean>(seat, `(${pressInMeeting})(${JSON.stringify(MEETING_WORDS[seat.service].camera)})`)) seat.filming++;
  }

  /** An agent's own seat with a portrait: the page draws it (again after it loaded anew), and once in, the camera goes on. */
  private async faced(seat: OpenSeat, inside: boolean): Promise<void> {
    const { faced, filmed } = await this.page<ReturnType<MeetingPage['state']>>(seat, 'state');
    if (!faced) await this.page(seat, 'face', seat.face, seat.name);
    if (inside && !filmed && seat.filming < CAMERA_TRIES && await this.run<boolean>(seat, `(${pressInMeeting})(${JSON.stringify(MEETING_WORDS[seat.service].camera)})`)) seat.filming++;
  }

  private async share(seat: OpenSeat, picture: MeetingPicture, sound: MeetingSound): Promise<MeetingTell> {
    if (!seat.entered) throw refuse('Not in the meeting yet.');
    if (sound.pc && this.deps.platform !== 'win32') throw refuse("This PC's sound can be shared on Windows only; share without it.");
    const { source, crop, shown } = await this.pick(picture);
    seat.sharing = false;
    try { return await this.show(seat, source, crop, shown, sound); } catch (error) {
      await this.page(seat, 'unshare').catch(() => undefined); // nothing stays captured that nobody was told of
      throw error;
    }
  }

  private async show(seat: OpenSeat, source: DesktopCapturerSource, crop: MeetingCrop | null, shown: string, sound: MeetingSound): Promise<MeetingTell> {
    seat.armed = { source, sound };
    const size = await this.page<{ width: number; height: number }>(seat, 'share', crop, sound).finally(() => { seat.armed = null; });
    const words = MEETING_WORDS[seat.service];
    let step = 0;
    for (const until = Date.now() + PAGE_MS; Date.now() < until; await wait(500)) {
      if ((await this.page<ReturnType<MeetingPage['state']>>(seat, 'state')).taken) { seat.sharing = true; return { shown: `${shown} (${size.width}×${size.height})` }; }
      if (step < words.present.length && await this.run<boolean>(seat, `(${pressInMeeting})(${JSON.stringify(words.present[step])})`)) step++;
    }
    const why = await this.run<string | null>(seat, `(${sharingRefused})(${JSON.stringify(words.noShare)})`).catch(() => null);
    throw new WorkforceError('unavailable', `${MEETING_NAMES[seat.service]} did not take the picture${why ? `: "${why}"` : step ? '; the host may not let guests share' : '; this seat has no share button'}.`);
  }

  private async pick(picture: MeetingPicture): Promise<{ source: DesktopCapturerSource; crop: MeetingCrop | null; shown: string }> {
    const thumbnailSize = { width: 0, height: 0 };
    if (picture.window !== undefined) {
      const open = (await this.deps.getSources({ types: ['window'], thumbnailSize })).filter((one) => one.name.trim());
      const wanted = picture.window.trim().toLowerCase();
      const source = open.find((one) => one.name.toLowerCase() === wanted) ?? open.find((one) => one.name.toLowerCase().includes(wanted));
      if (!wanted || !source) throw refuse(`No open window has "${picture.window}" in its title (a minimized one cannot be shown). Open: ${open.slice(0, 15).map((one) => one.name.slice(0, 60)).join(' | ') || 'none'}.`);
      return { source, crop: null, shown: `the window "${source.name.slice(0, 80)}"` };
    }
    const screens = this.deps.screens();
    const part = picture.area ? cropOf(picture.area, screens.map(({ area }) => area)) : null;
    const index = part?.screen ?? picture.screen ?? 0;
    const screen = screens[index];
    if (!screen) throw refuse(`There is no screen ${index} (this PC has ${screens.length}, counted from 0).`);
    const sources = await this.deps.getSources({ types: ['screen'], thumbnailSize });
    const source = sources.find((one) => one.display_id === String(screen.display.id)) ?? (screens.length === 1 ? sources[0] : undefined);
    if (!source) throw new WorkforceError('unavailable', 'This screen could not be captured.');
    return { source, crop: part?.crop ?? null, shown: `${part ? 'an area of ' : ''}screen ${index}` };
  }

  /** Through the service's own button, so the others see the agent leave at once. */
  private async close(id: string, seat: OpenSeat): Promise<void> {
    this.seats.delete(id);
    clearTimeout(seat.forgotten);
    seat.bridge?.destroy(); // silent at once, also while the page still leaves
    if (seat.window.isDestroyed()) return;
    if (seat.entered) {
      for (const pattern of [MEETING_WORDS[seat.service].leave, MEETING_WORDS[seat.service].confirm]) {
        await this.run(seat, `(${pressInMeeting})(${JSON.stringify(pattern)})`).catch(() => undefined);
        await wait(700);
      }
    }
    if (!seat.window.isDestroyed()) seat.window.destroy();
  }

  /** Calls the page's seat (preload/meeting-page.ts). */
  private async page<T>(seat: OpenSeat, call: keyof MeetingPage, ...args: unknown[]): Promise<T> {
    const done = await this.run<{ value: T } | { error: string }>(seat, `(async () => { try { return { value: await window.autarkSeat.${call}(${args.map((one) => JSON.stringify(one)).join(',')}) }; } catch (error) { return { error: String(error?.message ?? error) }; } })()`);
    if ('error' in done) throw new WorkforceError('unavailable', `The meeting page could not do this (${call}): ${done.error}`);
    return done.value;
  }

  /** Runs as if a person had clicked: sound and sharing need that. */
  private run<T>(seat: OpenSeat, code: string): Promise<T> {
    let late: ReturnType<typeof setTimeout>;
    return Promise.race([
      seat.window.webContents.mainFrame.executeJavaScript(code, true) as Promise<T>,
      new Promise<never>((_done, fail) => { late = setTimeout(() => fail(new WorkforceError('unavailable', 'The meeting page does not answer.')), PAGE_MS); }),
    ]).finally(() => clearTimeout(late));
  }
}
