// An agent's own browser window in a meeting of another service (19.12.2026, host op 'meeting'): hidden, muted, one per
// seat, each with a session in memory only, so several agents sit in one meeting under their own names. The page's
// microphone and screen are the seat's (preload/meeting-page.ts); main picks the picture and presses the service's buttons.
// Any other https meeting page (27.12.2026, 'web') is held to its own site and kept out of this PC's network; where the common
// words miss a button, the runtime's model picks a step and pageControls (meeting-steps.ts) decides whether it is done.
// A whole call's seat (19.12.2026) is the same window with a camera that shows who is in the call, and a second one beside
// it for the sound (bridge-window.ts); main carries the one offer and answer between them. Where the service wants a person
// (a sign-in, a passcode, a test for humans, and always in Zoom) that window comes to the front and the person joins there by
// hand (28.12.2026); while it shows, nothing is pressed for them.
// Google Meet lets only signed-in people in and takes no app's own window for a sign-in; Teams sends a guest in such a window to
// an empty page. Where the PC has Chrome or Edge, a seat in either is a page of that browser instead (2.1.2027,
// meeting-browser-page.ts), looked at and pressed the same way.
// Owns: those windows, where they may go, what they may reach – this PC's screen and microphone only in the moment an agent
// shares them. Never: chooses the screen or window (capture-source.ts), signs in or answers a test for humans itself, hosts a
// meeting, or imports electron values (desktop.ts injects them).

import type { DesktopCapturerSource } from 'electron';
import { WorkforceError } from '../shared/errors.ts';
import { guestName, meetingName, onMeetingSite, privateAddress, privateHost, seatLink, ZOOM_PERSON, type MeetingAsk, type MeetingCrop, type MeetingLink, type MeetingPage, type MeetingPhase, type MeetingPicture, type MeetingSound, type MeetingTell } from '../shared/model/outside-meeting.ts';
import { BridgeWindow, type BridgeWindowDeps } from './bridge-window.ts';
import { pickSource, type CaptureSourceDeps } from './capture-source.ts';
import { BrowserPage, type BrowserPageInit, type SeatPage } from './meeting-browser-page.ts';
import { CONTROL_RULES, MEETING_WORDS, ROBOT, inPage, lookAtMeeting, pageControls, pressInMeeting, sharingRefused, type MeetingWords } from './meeting-steps.ts';
import { chromeUserAgent } from './workspace-session.ts';

export interface MeetingWindowDeps extends BridgeWindowDeps, CaptureSourceDeps {
  preload: string;
  platform: NodeJS.Platform;
  /** What a seat's page in the PC's own browser runs first (app/meeting-seat-page.js). */
  seatScript: () => string;
  browserPage?: (init: BrowserPageInit) => BrowserPage;
}

interface OpenSeat {
  page: SeatPage; meeting: MeetingLink; name: string; entered: boolean; failed?: string; sharing: boolean;
  /** It sits in the PC's own browser, in this one. */
  browser?: BrowserPage;
  /** It stood at the door: a no after that is the host's, not the service's. */
  knocked?: true;
  /** A 'web' link's page tried to go to this other host before the seat was in. */
  elsewhere?: string;
  /** The way out assisted setup found, where the common words have none. */
  leave?: string;
  /** A whole call's seat: its sound, who its camera shows, and how often the service was asked to turn the camera on. */
  bridge?: BridgeWindow; roster: string[]; filming: number;
  /** Such a seat too: a person can go on in its window; `shown`: it stands on their screen now. */
  person: boolean; shown: boolean;
  /** Closes a window no runtime looks at any more (it restarted). */
  forgotten?: ReturnType<typeof setTimeout>;
  /** Set only while the page takes what this agent shares. */
  armed: { source: DesktopCapturerSource; sound: MeetingSound } | null;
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
    if (ask.do === 'open') return this.open(ask);
    const seat = this.seats.get(ask.seat);
    if (ask.do === 'close') { if (seat) await this.close(ask.seat, seat); return {}; }
    if (!seat || seat.page.gone()) return ask.do === 'look' ? { phase: seat?.page.why && !seat.entered ? 'refused' : 'ended', words: seat?.page.why ?? 'the window is gone' } : Promise.reject(new WorkforceError('unavailable', 'This meeting window is closed.'));
    switch (ask.do) {
      case 'look': this.watched(ask.seat, seat); return this.look(seat);
      case 'offer': return { sdp: await this.page<string>(seat, 'offer') };
      case 'answer': await this.page(seat, 'answer', ask.sdp); return {};
      case 'voice': await this.page(seat, 'voice', ask.on); return {};
      case 'share': return this.share(seat, ask.picture, ask.sound);
      case 'people': {
        const { me, peers, ice, signals, names } = ask;
        seat.bridge ??= new BridgeWindow(this.deps, ask.seat);
        const { sends, guests } = await seat.bridge.exchange({ me, peers, ice, signals, names });
        seat.roster = [...new Set([...names, ...guests])];
        return { sends };
      }
      case 'show': this.front(seat); return {};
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
    return { ...words, ...(seat.leave ? { leave: seat.leave } : {}), ...(this.byHand(seat) ? { byHand: true } : {}) };
  }

  /** Zoom takes no automated guests: a call's seat there is joined by a person only. */
  private byHand(seat: OpenSeat): boolean { return seat.shown || seat.meeting.service === 'zoom'; }

  /** The window for the person's own step. A page that wanted to leave the meeting's site starts again: now it may. */
  private front(seat: OpenSeat): void {
    if (!seat.person) throw refuse("Only a call's own window is shown.");
    const again = !seat.entered && !!(seat.failed ?? seat.elsewhere);
    seat.shown = true;
    seat.elsewhere = undefined;
    seat.page.show(again);
  }

  private controls(seat: OpenSeat, act: Parameters<typeof pageControls>[2]): Promise<ReturnType<typeof pageControls>> {
    return this.run(seat, inPage(pageControls, CONTROL_RULES, seat.name, act));
  }

  private press(seat: OpenSeat, pattern: string): Promise<boolean> {
    return this.run(seat, inPage(pressInMeeting, pattern, CONTROL_RULES));
  }

  dispose(): void {
    for (const { page, forgotten, bridge } of this.seats.values()) { clearTimeout(forgotten); bridge?.destroy(); page.destroy(); }
    this.seats.clear();
  }

  private watched(id: string, seat: OpenSeat): void {
    clearTimeout(seat.forgotten);
    seat.forgotten = setTimeout(() => { void this.close(id, seat); }, FORGOTTEN_MS);
  }

  private open({ seat: id, link, name, camera: filmed, browser }: Extract<MeetingAsk, { do: 'open' }>): MeetingTell {
    const camera = filmed === true;
    const meeting = seatLink(link); // checked again here: the window opens nothing else
    if (!meeting) throw refuse('This is no meeting link: it must be a public https address.');
    if (meeting.service === 'zoom' && !camera) throw refuse(ZOOM_PERSON);
    if (this.seats.has(id)) throw refuse('This seat is taken.');
    const state: Omit<OpenSeat, 'page'> = { meeting, name: guestName(meeting.service, name), entered: false, sharing: false, armed: null, roster: [], filming: 0, person: camera, shown: false };
    if (browser) {
      if ([...this.seats.values()].some((one) => one.browser?.profile === browser.profile)) throw new WorkforceError('unavailable', `This PC is already in a ${meetingName(meeting)} meeting. Leave that one first.`);
      const back = () => Object.assign(state, { shown: false, entered: false, filming: 0, knocked: undefined });
      const init: BrowserPageInit = { ...browser, script: this.deps.seatScript(), url: meeting.url, back };
      state.browser = this.deps.browserPage?.(init) ?? new BrowserPage(init);
    }
    const seat: OpenSeat = Object.assign(state, { page: state.browser ?? this.inWindow(id, state, camera) });
    this.seats.set(id, seat);
    this.watched(id, seat);
    return { phase: 'joining' };
  }

  /** A seat in a hidden window of Autark's own. */
  private inWindow(id: string, seat: Omit<OpenSeat, 'page'>, camera: boolean): SeatPage {
    const { service, url } = seat.meeting;
    const home = new URL(url).hostname;
    const ours = (address: string): boolean => onMeetingSite(service, address, home);
    const session = this.deps.fromPartition(`meeting-${id}`, { cache: false });
    // English pages: meeting-steps.ts reads their words. Zoom turns some programs away, so it is told which one this is.
    session.setUserAgent(service === 'zoom' ? session.getUserAgent() : chromeUserAgent(session.getUserAgent()), 'en-US');
    const lens = camera || service === 'teams'; // Teams puts a dialog over its door when a guest has no camera
    const window = new this.deps.BrowserWindow({
      width: 1280, height: 800, show: false, skipTaskbar: true, focusable: camera, // a person types only in a window that takes the focus
      webPreferences: {
        session, preload: this.deps.preload, additionalArguments: [...(lens ? ['--autark-camera'] : []), ...(camera ? ['--autark-pictures'] : [])], sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, // Zoom joins in a frame
        webSecurity: true, webviewTag: false, backgroundThrottling: false, spellcheck: false, safeDialogs: true, navigateOnDragDrop: false, autoplayPolicy: 'no-user-gesture-required',
      },
    });
    const contents = window.webContents;
    const ready = new Promise<void>((done) => { contents.once('dom-ready', () => done()); });
    // A 'web' page is anyone's: media for its own site only, and nothing it loads reaches into this PC's network.
    // The same for whatever site a person's sign-in leads through.
    const mine = (address: string): boolean => (service !== 'web' && !seat.shown) || ours(address);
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
      const at = URL.parse(to);
      if (ours(to) || (seat.shown && at?.protocol === 'https:' && !privateHost(at.hostname))) return;
      event.preventDefault();
      if (service === 'web' && /^https?:/i.test(to)) seat.elsewhere = at?.hostname;
    };
    if (camera) {
      // The person sees whose page they type into, and closing the window ends no call.
      const title = () => window.setTitle(`Autark call · ${URL.parse(contents.getURL())?.hostname || home}`);
      window.on('page-title-updated', (event) => { event.preventDefault(); title(); });
      contents.on('did-navigate', title);
      window.on('close', (event) => { event.preventDefault(); seat.shown = false; window.hide(); window.setSkipTaskbar(true); });
    }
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
    return {
      ready: () => ready,
      gone: () => window.isDestroyed(),
      url: () => contents.getURL(),
      run: <T>(code: string) => contents.mainFrame.executeJavaScript(code, true) as Promise<T>,
      show(again) {
        window.setSkipTaskbar(false);
        window.show();
        window.focus();
        if (again) void window.loadURL(url).catch(() => undefined); // did-fail-load says it
      },
      destroy() { if (!window.isDestroyed()) window.destroy(); },
    };
  }

  private async look(seat: OpenSeat): Promise<MeetingTell> {
    if (seat.browser && seat.shown) return { phase: 'signin' }; // the person's own sign-in: nobody looks at it
    if (seat.failed) return { phase: seat.entered ? 'ended' : 'refused', words: `the page did not load (${seat.failed})` };
    // A redirect is only a sign-in where its host says so; a www or short link going elsewhere is no account's matter.
    if (seat.elsewhere && !seat.entered) {
      return /^(accounts?|login|auth|signin|sso|id)\./.test(seat.elsewhere)
        ? { phase: 'signin', words: `the page goes on at ${seat.elsewhere}` }
        : { phase: seat.person ? 'person' : 'refused', words: `the page goes on at ${seat.elsewhere}, where I do not follow` };
    }
    // What stands on the pages of a person's own sign-in is not read.
    if (seat.shown && !seat.entered && !onMeetingSite(seat.meeting.service, seat.page.url(), new URL(seat.meeting.url).hostname)) return { phase: 'signin' };
    const seen = await this.run<{ phase: MeetingPhase; words?: string }>(seat, inPage(lookAtMeeting, this.words(seat), ROBOT, seat.name, seat.entered, CONTROL_RULES)).catch(() => null);
    if (!seen) {
      if (seat.entered) throw new WorkforceError('unavailable', 'The meeting page does not answer.'); // the seat gives up after a few of these
      return { phase: 'joining' }; // between two pages
    }
    if (seen.phase === 'in') seat.entered = true;
    if (seen.phase === 'waiting') seat.knocked = true;
    // Meet says no to a guest before anybody there was asked: with an account it goes on. Teams says it when it wants one.
    if (seen.phase === 'refused' && seat.meeting.service === 'meet' && seat.browser && !seat.knocked && !seat.browser.signedIn()) return { ...seen, phase: 'signin' };
    if (seat.bridge) await this.bridged(seat, seen.phase === 'in');
    // Teams and the PC's own browser always have the camera: an agent's own seat shows the agent's name on it.
    else if (seat.meeting.service === 'teams' || seat.browser) await this.page(seat, 'roster', [seat.name]).catch(() => undefined);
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
    if (!filmed && !this.byHand(seat) && seat.filming < CAMERA_TRIES && await this.press(seat, this.words(seat).camera)) seat.filming++;
  }

  private async share(seat: OpenSeat, picture: MeetingPicture, sound: MeetingSound): Promise<MeetingTell> {
    if (!seat.entered) throw refuse('Not in the meeting yet.');
    if (seat.browser) throw refuse(`Sharing a screen into ${meetingName(seat.meeting)} does not work yet. Share it in the Autark call instead.`);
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
    if (seat.entered && !seat.page.gone()) {
      for (const pattern of [this.words(seat).leave, this.words(seat).confirm]) {
        await this.press(seat, pattern).catch(() => undefined);
        await wait(700);
      }
    }
    seat.page.destroy();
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
      seat.page.ready().then(() => (over ? undefined : seat.page.run<T>(code)) as Promise<T>),
      new Promise<never>((_done, fail) => { late = setTimeout(() => { over = true; fail(new WorkforceError('unavailable', 'The meeting page does not answer.')); }, PAGE_MS); }),
    ]).finally(() => clearTimeout(late));
  }
}
