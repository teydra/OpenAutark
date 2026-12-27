// An agent's own browser window in a meeting of another service (19.12.2026, host op 'meeting'): hidden, muted, one per
// seat, each with a session in memory only, so several agents sit in one meeting under their own names. The page's
// microphone and screen are the seat's (preload/meeting-page.ts); main picks the picture and presses the service's buttons.
// Any other https meeting page (27.12.2026, 'web') is held to its own site and kept out of this PC's network; where the common
// words miss a button, the runtime's model picks a step and pageControls (meeting-steps.ts) decides whether it is done.
// A whole call's seat (19.12.2026) is the same window with a camera that shows who is in the call, and a second one beside
// it for the sound (bridge-window.ts); main carries the one offer and answer between them.
// Owns: those windows, where they may go, what they may reach – this PC's screen and microphone only in the moment an agent
// shares them. Never: chooses the screen or window (capture-source.ts), signs in, answers a test for humans, hosts a meeting, or
// imports electron values (desktop.ts injects them).

import type { BrowserWindow, DesktopCapturerSource } from 'electron';
import { WorkforceError } from '../shared/errors.ts';
import { guestName, meetingName, onMeetingSite, privateAddress, privateHost, seatLink, ZOOM_PERSON, type MeetingAsk, type MeetingCrop, type MeetingLink, type MeetingPage, type MeetingPhase, type MeetingPicture, type MeetingSound, type MeetingTell } from '../shared/model/outside-meeting.ts';
import { BridgeWindow, type BridgeWindowDeps } from './bridge-window.ts';
import { pickSource, type CaptureSourceDeps } from './capture-source.ts';
import { CONTROL_RULES, MEETING_WORDS, ROBOT, inPage, lookAtMeeting, pageControls, pressInMeeting, sharingRefused, type MeetingWords } from './meeting-steps.ts';
import { chromeUserAgent } from './workspace-session.ts';

export interface MeetingWindowDeps extends BridgeWindowDeps, CaptureSourceDeps {
  preload: string;
  platform: NodeJS.Platform;
}

interface OpenSeat {
  window: BrowserWindow; meeting: MeetingLink; name: string; entered: boolean; failed?: string; sharing: boolean;
  /** A 'web' link's page tried to go to this other host before the seat was in. */
  elsewhere?: string;
  /** The way out assisted setup found, where the common words have none. */
  leave?: string;
  /** A whole call's seat: its sound, who its camera shows, and how often the service was asked to turn the camera on. */
  bridge?: BridgeWindow; roster: string[]; filming: number;
  /** Closes a window no runtime looks at any more (it restarted). */
  forgotten?: ReturnType<typeof setTimeout>;
  /** Set only while the page takes what this agent shares. */
  armed: { source: DesktopCapturerSource; sound: MeetingSound } | null;
  /** The first page is there: a script sent before is lost with the empty frame and never answers. */
  ready: Promise<void>;
}

const PAGE_MS = 8_000;
const FORGOTTEN_MS = 60_000;
const CAMERA_TRIES = 3;
const wait = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms); });
const refuse = (text: string) => new WorkforceError('bad_request', text);

export class MeetingWindows {
  private readonly deps: MeetingWindowDeps;
  private readonly seats = new Map<string, OpenSeat>();

  constructor(deps: MeetingWindowDeps) { this.deps = deps; }

  async ask(ask: MeetingAsk): Promise<MeetingTell> {
    if (ask.do === 'open') return this.open(ask.seat, ask.link, ask.name, ask.camera === true);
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
      case 'controls': return { view: (await this.controls(seat, null)).view };
      case 'act': {
        const { needs } = await this.controls(seat, { action: ask.action, control: ask.control, label: ask.label });
        return needs ? { needs } : {};
      }
      case 'inside': {
        const { leave, view } = await this.controls(seat, null);
        const enter = new RegExp(this.words(seat).enter, 'i'); // a join button still there: not in, whatever a model says
        if (!leave || view.controls.some((one) => one.kind === 'button' && enter.test(one.label))) return {};
        seat.leave = `^${leave.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`;
        seat.entered = true;
        return { phase: 'in' };
      }
    }
  }

  private words(seat: OpenSeat): MeetingWords {
    const words = MEETING_WORDS[seat.meeting.service];
    return seat.leave ? { ...words, leave: seat.leave } : words;
  }

  private controls(seat: OpenSeat, act: Parameters<typeof pageControls>[2]): Promise<ReturnType<typeof pageControls>> {
    return this.run(seat, inPage(pageControls, CONTROL_RULES, seat.name, act));
  }

  private press(seat: OpenSeat, pattern: string): Promise<boolean> {
    return this.run(seat, inPage(pressInMeeting, pattern, CONTROL_RULES));
  }

  dispose(): void {
    for (const { window, forgotten, bridge } of this.seats.values()) { clearTimeout(forgotten); bridge?.destroy(); if (!window.isDestroyed()) window.destroy(); }
    this.seats.clear();
  }

  private watched(id: string, seat: OpenSeat): void {
    clearTimeout(seat.forgotten);
    seat.forgotten = setTimeout(() => { void this.close(id, seat); }, FORGOTTEN_MS);
  }

  private open(id: string, link: string, name: string, camera: boolean): MeetingTell {
    const meeting = seatLink(link); // checked again here: the window opens nothing else
    if (!meeting) throw refuse('This is no meeting link: it must be a public https address.');
    if (meeting.service === 'zoom') throw refuse(ZOOM_PERSON);
    if (this.seats.has(id)) throw refuse('This seat is taken.');
    const { service, url } = meeting;
    const home = new URL(url).hostname;
    const ours = (address: string): boolean => onMeetingSite(service, address, home);
    const session = this.deps.fromPartition(`meeting-${id}`, { cache: false });
    session.setUserAgent(chromeUserAgent(session.getUserAgent()), 'en-US'); // English pages: meeting-steps.ts reads their words
    const lens = camera || service === 'teams'; // Teams puts a dialog over its door when a guest has no camera
    const window = new this.deps.BrowserWindow({
      width: 1280, height: 800, show: false, skipTaskbar: true, focusable: false,
      webPreferences: {
        session, preload: this.deps.preload, additionalArguments: lens ? ['--autark-camera'] : [], sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, // Zoom joins in a frame
        webSecurity: true, webviewTag: false, backgroundThrottling: false, spellcheck: false, safeDialogs: true, navigateOnDragDrop: false, autoplayPolicy: 'no-user-gesture-required',
      },
    });
    let committed = () => {};
    const seat: OpenSeat = { window, meeting, name: guestName(service, name), entered: false, sharing: false, armed: null, roster: [], filming: 0, ready: new Promise((done) => { committed = done; }) };
    this.seats.set(id, seat);
    this.watched(id, seat);
    const contents = window.webContents;
    contents.once('dom-ready', () => committed());
    // A 'web' page is anyone's: media for its own site only, and nothing it loads reaches into this PC's network.
    const mine = (address: string): boolean => service !== 'web' || ours(address);
    if (service === 'web') session.webRequest.onBeforeRequest((details, answer) => {
      const to = URL.parse(details.url);
      answer({ cancel: !!to && /^(https?|wss?):$/.test(to.protocol) && privateHost(to.hostname) });
    });
    // The check is what lets a page read real device names past the seat; on a stranger's page it holds only while armed.
    session.setPermissionCheckHandler((_contents, permission, origin) => permission === 'media' && mine(origin) && (service !== 'web' || seat.armed !== null));
    session.setPermissionRequestHandler((_contents, permission, answer, details) => answer(details.isMainFrame && seat.armed !== null && mine(details.requestingUrl)
      && (String(permission) === 'display-capture' || (permission === 'media' && seat.armed.sound.mic && 'mediaTypes' in details && details.mediaTypes?.join() === 'audio'))));
    session.setDevicePermissionHandler(() => false);
    session.setDisplayMediaRequestHandler((request, answer) => answer(seat.armed && request.frame === contents.mainFrame ? { video: seat.armed.source, ...(seat.armed.sound.pc ? { audio: 'loopback' } : {}) } : {}));
    session.on('will-download', (event) => event.preventDefault());
    contents.setAudioMuted(true); // the agent hears it through its voice, this PC stays quiet
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const stay = (event: Electron.Event, to: string) => {
      if (ours(to)) return;
      event.preventDefault();
      if (service === 'web' && /^https?:/i.test(to)) seat.elsewhere = URL.parse(to)?.hostname;
    };
    contents.on('will-navigate', (event) => stay(event, event.url));
    contents.on('will-redirect', (event) => { if (event.isMainFrame) stay(event, event.url); });
    contents.on('render-process-gone', () => { if (!window.isDestroyed()) window.destroy(); });
    contents.on('did-fail-load', (_event, code, text, _url, isMainFrame) => { if (isMainFrame && code !== -3) seat.failed = text || `error ${code}`; }); // -3: replaced by the next page
    contents.on('did-start-navigation', (event) => { if (event.isMainFrame && !event.isSameDocument) seat.failed = undefined; });
    const load = async (): Promise<void> => {
      // A public-looking name may still point into this PC's own network.
      const at = service === 'web' ? await session.resolveHost(home).catch(() => null) : null;
      if (at?.endpoints.some(({ address }) => privateAddress(address))) seat.failed = 'its address is in a private network';
      else await window.loadURL(url);
    };
    void load().catch(() => undefined); // did-fail-load says it
    return { phase: 'joining' };
  }

  private async look(seat: OpenSeat): Promise<MeetingTell> {
    if (seat.failed) return { phase: seat.entered ? 'ended' : 'refused', words: `the page did not load (${seat.failed})` };
    // A redirect is only a sign-in where its host says so; a www or short link going elsewhere is no account's matter.
    if (seat.elsewhere && !seat.entered) {
      return /^(accounts?|login|auth|signin|sso|id)\./.test(seat.elsewhere)
        ? { phase: 'signin', words: `the page goes on at ${seat.elsewhere}` }
        : { phase: 'refused', words: `the page goes on at ${seat.elsewhere}, where I do not follow` };
    }
    const seen = await this.run<{ phase: MeetingPhase; words?: string }>(seat, inPage(lookAtMeeting, this.words(seat), ROBOT, seat.name, seat.entered, CONTROL_RULES)).catch(() => null);
    if (!seen) {
      if (seat.entered) throw new WorkforceError('unavailable', 'The meeting page does not answer.'); // the seat gives up after a few of these
      return { phase: 'joining' }; // between two pages
    }
    if (seen.phase === 'in') seat.entered = true;
    if (seat.bridge) await this.bridged(seat, seen.phase === 'in');
    // Teams always has the camera: an agent's own seat shows the agent's name on it.
    else if (seat.meeting.service === 'teams') await this.page(seat, 'roster', [seat.name]).catch(() => undefined);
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
    if (!filmed && seat.filming < CAMERA_TRIES && await this.press(seat, this.words(seat).camera)) seat.filming++;
  }

  private async share(seat: OpenSeat, picture: MeetingPicture, sound: MeetingSound): Promise<MeetingTell> {
    if (!seat.entered) throw refuse('Not in the meeting yet.');
    if (sound.pc && this.deps.platform !== 'win32') throw refuse("This PC's sound can be shared on Windows only; share without it.");
    const { source, crop, shown } = await pickSource(this.deps, picture);
    // An area is the whole screen cut by the seat's own page code, which a stranger's page could get around.
    if (crop && seat.meeting.service === 'web') throw refuse('On this meeting page I can share a whole screen or one window, not an area: the site could see the whole screen.');
    seat.sharing = false;
    try { return await this.show(seat, source, crop, shown, sound); } catch (error) {
      await this.page(seat, 'unshare').catch(() => undefined); // nothing stays captured that nobody was told of
      throw error;
    }
  }

  private async show(seat: OpenSeat, source: DesktopCapturerSource, crop: MeetingCrop | null, shown: string, sound: MeetingSound): Promise<MeetingTell> {
    seat.armed = { source, sound };
    const size = await this.page<{ width: number; height: number }>(seat, 'share', crop, sound).finally(() => { seat.armed = null; });
    const words = this.words(seat);
    let step = 0;
    for (const until = Date.now() + PAGE_MS; Date.now() < until; await wait(500)) {
      if ((await this.page<ReturnType<MeetingPage['state']>>(seat, 'state')).taken) { seat.sharing = true; return { shown: `${shown} (${size.width}×${size.height})` }; }
      if (step < words.present.length && await this.press(seat, words.present[step])) step++;
    }
    const why = await this.run<string | null>(seat, `(${sharingRefused})(${JSON.stringify(words.noShare)})`).catch(() => null);
    throw new WorkforceError('unavailable', `${meetingName(seat.meeting)} did not take the picture${why ? `: "${why}"` : step ? '; the host may not let guests share' : '; this seat has no share button'}.`);
  }

  /** Through the service's own button, so the others see the agent leave at once. */
  private async close(id: string, seat: OpenSeat): Promise<void> {
    this.seats.delete(id);
    clearTimeout(seat.forgotten);
    seat.bridge?.destroy(); // silent at once, also while the page still leaves
    if (seat.window.isDestroyed()) return;
    if (seat.entered) {
      for (const pattern of [this.words(seat).leave, this.words(seat).confirm]) {
        await this.press(seat, pattern).catch(() => undefined);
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
    let over = false;
    return Promise.race([
      // A script nobody waits for any more never runs: a slow first page must not get two Join presses at once.
      seat.ready.then(() => (over ? undefined : seat.window.webContents.mainFrame.executeJavaScript(code, true)) as Promise<T>),
      new Promise<never>((_done, fail) => { late = setTimeout(() => { over = true; fail(new WorkforceError('unavailable', 'The meeting page does not answer.')); }, PAGE_MS); }),
    ]).finally(() => clearTimeout(late));
  }
}
