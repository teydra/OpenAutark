// A guest's side of a meeting in a plain browser: joins through the link (guest-link.ts), then talks with everybody in the
// call over the same connections the app uses (people-audio.ts), and keeps what the screen shows (guest-page.ts draws it).
// Nothing of the meeting starts before the host let the guest in: no connection, no microphone, no picture goes out.
// The website ships this file with its types stripped (apps/website/build.mjs): plain modules only, no signals, no JSX.
// Owns: the guest's state and its media. Never: draws, reaches the company (the link carries only this call), keeps
// anything after the page is closed.

import { HUMAN_ID } from '../../shared/ids.ts';
import type { CallMember } from '../../shared/model/call.ts';
import type { CallShareKind } from '../../shared/model/call-share.ts';
import type { DeviceKind } from '../chat/call/device-list.ts';
import type { MediaRelay } from '../../shared/model/media-relay.ts';
import { PeopleAudio } from '../chat/call/people-audio.ts';
import type { PeerMedia } from '../chat/call/people-media.ts';
import { METER_MS, Speaking } from '../chat/call/speaking.ts';
import type { Finder } from '../../shared/link/find/finder.ts';
import { cleanGuestName, guestInvitation, joinAsGuest, type GuestGone, type GuestPerson, type GuestSession } from './guest-link.ts';
import { meetingScene, shareKey, trackShares, type MeetingScene, type Picture } from './meeting-model.ts';
import type { GuestMedia, GuestState } from './guest-media.ts';
import { GuestReadingPlayer } from './guest-reading-player.ts';
export type { GuestMedia, GuestState } from './guest-media.ts';

/** A microphone that is allowed already opens sooner: then the page says nothing about it. */
const MIC_ASKS_MS = 600;

const MIC_PROBLEM = 'Your browser does not allow the microphone. Allow it for this page, then unmute.';
const MIC_LOST = 'Your microphone stopped. Unmute to try again.';
const CAMERA_PROBLEM = 'Your browser does not allow the camera. Allow it for this page, then try again.';
const LINK_PROBLEM = 'This link is not complete. Ask for a new one.';
const NAME_PROBLEM = 'Enter your name first.';

export class GuestRoom {
  state: GuestState = { phase: 'join', legacy: false, muted: false, volume: 100, people: [], lines: [], speaking: new Set() };
  private session: GuestSession | undefined;
  private audio: PeopleAudio | undefined;
  private you = '';
  /** The one microphone of this try, asked for or open. `release` forgets it: what it still brings counts for nobody. */
  private mic: Promise<boolean> | undefined;
  /** Only the latest request for each source can turn it on. The two prompts may finish in either order. */
  private readonly asks = { camera: 0, screen: 0 };
  private readonly far = new Map<string, PeerMedia>();
  /** Whom this page has no connection to: it is being made, or none came about so far. */
  private readonly links = new Map<string, 'connecting' | 'failed'>();
  /** The media relay this guest may use, as the host hands it out (guest-link.ts). */
  private relays: readonly MediaRelay[] = [];
  private shares: string[] = [];
  private readonly speech = new Speaking();
  private readonly reading = new GuestReadingPlayer();
  private readonly sides = new Set<string>();
  private timer: ReturnType<typeof setInterval> | undefined;
  private said = 0;
  private lastVolume = 100;
  /** Counts the tries to come in: what an earlier one still brings no longer counts. */
  private run = 0;
  private readonly media: GuestMedia;
  private readonly changed: () => void;
  private readonly finder: () => Finder;

  constructor(media: GuestMedia, changed: () => void, finder: () => Finder) {
    this.media = media;
    this.changed = changed;
    this.finder = finder;
    media.onHeld?.((soundHeld) => this.set({ soundHeld }));
  }

  private set(next: Partial<GuestState>): void {
    this.state = { ...this.state, ...next };
    this.changed();
  }

  get canShareTabSound(): boolean { return !!this.media.tabCapture && !!this.audio?.takesTabSound; }

  get adjustable(): boolean { return this.media.adjustable; }

  toggleSpeaker(): void { this.setVolume(this.state.volume ? 0 : this.lastVolume); }

  setVolume(percent: number): void {
    if (!Number.isFinite(percent)) return;
    const volume = Math.min(100, Math.max(0, Math.round(percent)));
    if (volume) this.lastVolume = volume;
    this.media.setVolume(volume);
    this.set({ volume });
    this.updateReading();
  }

  /** Who is on the screen, by the app's own rules (meeting-model.ts). */
  scene(): MeetingScene<MediaStream> {
    const { people, camera, screen, speaking, muted, legacy } = this.state;
    const pictures: Picture<MediaStream>[] = [];
    if (camera) pictures.push({ personId: HUMAN_ID, kind: 'camera', stream: camera });
    if (screen) pictures.push({ personId: HUMAN_ID, kind: 'screen', stream: screen });
    for (const [personId, media] of this.far) {
      if (media.video) pictures.push({ personId, ...media.video });
      if (media.extraCamera) pictures.push({ personId, ...media.extraCamera });
    }
    this.shares = trackShares(this.shares, pictures.filter((one) => one.kind === 'screen').map((one) => shareKey(one.personId)));
    const others = people.filter((person) => person.id !== this.you);
    const members: CallMember[] = others.filter((person) => !person.guest).map((person) => ({ kind: person.agent ? 'agent' : 'person', id: person.id, name: person.name }));
    const agents = others.filter((person) => person.agent && person.speaking).map((person) => person.id);
    return meetingScene<MediaStream>({
      members, keyOf: (member) => member.id ?? member.name, state: undefined, joined: true, selfName: '',
      pictures, shareOrder: this.shares,
      speakingPeople: new Set([...speaking, ...agents]),
      mutedPeople: new Set([...this.far].filter(([, media]) => media.muted).map(([id]) => id)),
      guests: others.filter((person) => person.guest), links: this.links,
      selfSpeaking: speaking.has(HUMAN_ID), selfMuted: muted || legacy,
    });
  }

  /** The agents that see this guest's picture, as the members' windows say it (another guest's word does not count). */
  seenBy(): string[] {
    if (!this.state.camera && !this.state.screen) return [];
    const guests = new Set(this.state.people.filter((person) => person.guest).map((person) => person.id));
    return [...new Set([...this.far].flatMap(([id, media]) => (guests.has(id) ? [] : media.seenBy ?? [])))];
  }

  /** Asks to come in. The microphone is asked for here, inside the person's own click; a refusal only leaves it off. */
  async join(fragment: string, name: string): Promise<void> {
    if (this.state.phase !== 'join' && this.state.phase !== 'over') return;
    // nothing is opened for a link or a name that cannot work
    const problem = !guestInvitation(fragment) ? LINK_PROBLEM : !cleanGuestName(name) ? NAME_PROBLEM : undefined;
    if (problem) { this.set({ phase: 'join', problem }); return; }
    this.set({ phase: 'joining', asksMic: false, trouble: undefined, gone: undefined, problem: undefined, people: [], lines: [], recording: undefined, legacy: false });
    const run = ++this.run;
    const mine = () => run === this.run;
    try {
      this.media.voice(); // inside the click: from here the browser lets this page play sound
      this.reading.prepare();
      if (!this.state.muted) {
        const asks = setTimeout(() => { if (mine()) this.set({ asksMic: true }); }, MIC_ASKS_MS);
        await this.openMic().finally(() => clearTimeout(asks));
      }
      if (!mine()) return;
      if (this.state.asksMic) this.set({ asksMic: false });
      const session = await joinAsGuest({
        trouble: (trouble) => { if (mine()) this.set({ trouble }); },
        waiting: () => { if (mine()) this.set({ phase: 'waiting' }); },
        inside: ({ you, legacy }) => { if (mine()) this.inside(you, legacy); },
        people: (people) => { if (mine()) this.roster(people); },
        recording: (name) => { if (mine()) this.set({ recording: name || undefined }); },
        signal: (from, signal) => { if (mine()) this.audio?.receive(from, signal); },
        relay: (servers) => { if (mine()) this.relayed(servers); },
        line: (line) => { if (mine()) this.set({ lines: [...this.state.lines.slice(-199), { ...line, key: `${++this.said}`, own: !!this.you && line.from === this.you }] }); },
        ended: (why) => {
          if (!mine()) return;
          if (why !== 'lost' || this.state.phase !== 'waiting') return this.over(why);
          this.state = { ...this.state, phase: 'join' }; // still waiting: asks again by itself, for another device of the host may answer now
          void this.join(fragment, name);
        },
      }, { fragment, name }, this.finder());
      if (mine()) this.session = session; else session.close();
    } catch { if (mine()) this.over('refused'); }
  }

  private inside(you: string, legacy: boolean): void {
    this.you = you;
    this.set({ phase: 'in', legacy });
    if (!legacy) { this.connect(); return; }
    // only the chat works with this host: nothing here listens or films for nobody
    this.release();
  }

  private connect(): void {
    const voice = this.media.voice();
    const audio = new PeopleAudio({
      peer: () => this.media.peer(this.relays),
      relayed: () => this.relays.length > 0,
      state: (id, state) => {
        if (!state || state === 'connected') this.links.delete(id); else this.links.set(id, state);
        this.updateReading();
        this.count();
        this.changed();
      },
      mic: () => Promise.resolve(voice),
      play: (id, stream) => { this.media.play(id, stream); this.hear(id, stream); },
      media: (id, media) => this.received(id, media),
      side: {
        open: (id, send) => {
          if (send) this.sides.add(id); else this.sides.delete(id);
          this.updateReading();
        },
        message: (id, text) => this.reading.message(id, text),
      },
      videoCodecs: () => this.media.videoCodecs(),
      large: this.media.large, both: true,
      takesTab: (id) => !!this.state.people.find((person) => person.id === id)?.guest,
      listenersChanged: () => {
        if (this.state.screen && this.state.tabSound && !this.canShareTabSound) this.endSound(this.state.screen);
        else this.changed();
      },
      send: (to, data) => Promise.resolve(this.session?.signal(to, data) ?? false),
    });
    this.audio = audio;
    audio.setMuted(this.state.muted);
    this.sendPictures();
  }

  private roster(people: GuestPerson[]): void {
    this.set({ people });
    this.updateReading();
    this.follow();
  }

  private updateReading(): void {
    this.reading.follow(this.state, this.you, this.far, (id) => this.sides.has(id) && !this.links.has(id));
  }

  /** `late`: the relay came after the first connections began, so they are offered again with it. */
  private follow(late = false): void {
    this.audio?.update(this.you, this.state.people.filter((person) => person.media && person.id !== this.you).map(({ id, name }) => ({ id, name })), late);
    this.count();
  }

  /** One device at the other end gets this camera large (people-audio.ts); one that cannot be reached is sent nothing and does not count. */
  private count(): void {
    const ends = this.state.people.filter((person) => person.media && person.id !== this.you && this.links.get(person.id) !== 'failed');
    this.audio?.setAlone(this.media.large && ends.length === 1);
  }

  /** Another login than before, too: the PC that relayed is gone, and whoever has no connection now gets one over the next. */
  private relayed(servers: readonly MediaRelay[]): void {
    const late = servers.length > 0 && JSON.stringify(servers) !== JSON.stringify(this.relays);
    this.relays = servers;
    if (late) this.follow(true);
  }

  private received(id: string, media: PeerMedia | null): void {
    // the agents' voice comes from the host's window alone: what another guest calls one is not played as theirs
    const voice = media && !this.state.people.find((person) => person.id === id)?.guest ? media.voice ?? null : null;
    this.media.play(`${id} voice`, voice);
    // A new presenter takes the stage. Keep our picture available, but never resume its sound automatically.
    if (media?.video?.kind === 'screen' && this.far.get(id)?.video?.kind !== 'screen' && this.state.screen) {
      this.endSound(this.state.screen);
    }
    this.media.play(`${id} tab`, media?.tabSound ?? null);
    if (media) this.far.set(id, media); else this.far.delete(id);
    this.updateReading();
    this.changed();
  }

  private hear(id: string, stream: MediaStream | null): void {
    const read = stream && this.media.meter(stream);
    if (read) this.speech.add(id, id, read); else this.speech.remove(id);
    if (this.speech.size) this.timer ??= setInterval(() => this.listen(performance.now()), METER_MS);
    else { clearInterval(this.timer); this.timer = undefined; this.listen(performance.now()); }
  }

  private listen(now: number): void {
    const next = this.speech.at(now);
    const last = this.state.speaking;
    if (next.size !== last.size || [...next].some((id) => !last.has(id))) this.set({ speaking: next });
  }

  /** Whether the microphone is open; everybody who needs it waits for the same answer of the browser. */
  private openMic(): Promise<boolean> { return this.mic ??= this.askMic(); }

  private askMic(): Promise<boolean> {
    const without = (problem: string): boolean => {
      if (this.mic !== asked) return false;
      this.mic = undefined;
      this.hear(HUMAN_ID, null);
      this.audio?.setMuted(true);
      this.set({ muted: true, problem });
      return false;
    };
    const asked: Promise<boolean> = this.media.openMic(() => without(MIC_LOST)).then(() => {
      if (this.mic !== asked) return false;
      this.hear(HUMAN_ID, this.media.voice());
      void this.lookAtDevices(); // allowed now: the browser names them
      return true;
    }, () => without(MIC_PROBLEM));
    return asked;
  }

  async toggleMute(): Promise<void> {
    const { phase, muted } = this.state;
    this.set({ problem: undefined });
    // outside the meeting this is only the choice: the browser asks for the microphone at Join
    if (muted && phase !== 'join' && phase !== 'over' && !await this.openMic()) return;
    this.set({ muted: !muted });
    this.audio?.setMuted(!muted);
  }

  /** Reads again what can be chosen: after the browser allowed a device, and when one comes or goes. */
  async lookAtDevices(): Promise<void> {
    if (this.media.devices) this.set({ devices: await this.media.devices() });
  }

  /** A microphone, speaker or camera from the list ('': the standard one), before joining or during the meeting. */
  async pick(kind: DeviceKind, id: string): Promise<void> {
    const taken = this.media.pick?.(kind, id);
    await this.lookAtDevices(); // the mark moves at once
    await taken;
    if (kind === 'camera' && this.state.camera) await this.swapCamera(this.state.camera);
  }

  /** The camera picked now takes the shown one's place; the others keep the picture until it is there. */
  private async swapCamera(old: MediaStream): Promise<void> {
    const ask = ++this.asks.camera;
    const wanted = () => ask === this.asks.camera && this.state.camera === old;
    let next: MediaStream;
    try {
      try { next = await this.media.openCamera(); } catch {
        if (!wanted()) return;
        for (const track of old.getTracks()) track.stop(); // a phone opens one camera at a time
        next = await this.media.openCamera();
      }
    } catch {
      if (wanted()) { this.dropPicture('camera', old); this.set({ problem: CAMERA_PROBLEM }); }
      return;
    }
    const track = next.getVideoTracks()[0];
    if (!wanted() || !track) { for (const item of next.getTracks()) item.stop(); return; }
    this.set({ camera: next });
    this.heed('camera', next, track);
    this.sendPictures();
    for (const item of old.getTracks()) item.stop();
  }

  /** A picture ends with its device; a picked camera that is unplugged gives way to the standard one. */
  private heed(kind: CallShareKind, stream: MediaStream, track: MediaStreamTrack): void {
    const device = track.getSettings?.().deviceId;
    track.addEventListener('ended', () => {
      if (kind === 'camera' && device && device === this.state.devices?.picked.camera && this.state.camera === stream) void this.swapCamera(stream);
      else this.dropPicture(kind, stream);
    });
  }

  /** Start or stop one source without disturbing the other. */
  async toggle(kind: CallShareKind, includeSound = false): Promise<void> {
    if (this.state.phase === 'over' || this.state.legacy) return;
    const ask = ++this.asks[kind];
    const current = this.state[kind];
    if (current) { this.dropPicture(kind, current); return; }
    const sound = kind === 'screen' && includeSound && this.canShareTabSound;
    let stream: MediaStream;
    try { stream = await (kind === 'camera' ? this.media.openCamera() : this.media.openScreen(sound)); }
    catch {
      if (kind === 'camera' && ask === this.asks[kind]) this.set({ problem: CAMERA_PROBLEM });
      return; // a closed screen picker is a choice
    }
    const track = stream.getVideoTracks()[0];
    if (ask !== this.asks[kind] || !track || track.readyState === 'ended') {
      for (const item of stream.getTracks()) item.stop();
      return;
    }
    this.heed(kind, stream, track);
    if (kind === 'screen') {
      // The picker can still return a window, or a tab with its own audio box unchecked.
      const tracks = stream.getAudioTracks();
      const tabSound = sound && this.canShareTabSound && track.getSettings?.().displaySurface === 'browser'
        && tracks.length === 1 && tracks[0].readyState === 'live';
      if (tabSound) tracks[0].addEventListener('ended', () => this.endSound(stream));
      else for (const item of tracks) item.stop();
      const problem = sound && !tabSound ? TAB_SILENT : this.state.problem === TAB_SILENT ? undefined : this.state.problem;
      this.set({ screen: stream, tabSound, problem });
    } else {
      this.set({ camera: stream, ...(this.state.problem === CAMERA_PROBLEM ? { problem: undefined } : {}) });
      void this.lookAtDevices();
    }
    this.sendPictures();
  }

  private endSound(stream: MediaStream): void {
    if (this.state.screen !== stream || !this.state.tabSound) return;
    for (const item of stream.getAudioTracks()) item.stop();
    this.set({ tabSound: false, problem: TAB_ENDED });
    this.sendPictures();
  }

  private dropPicture(kind: CallShareKind, stream: MediaStream): void {
    if (this.state[kind] !== stream) return;
    for (const track of stream.getTracks()) track.stop();
    if (kind === 'screen') this.set({ screen: undefined, tabSound: false, ...(this.state.problem === TAB_SILENT || this.state.problem === TAB_ENDED ? { problem: undefined } : {}) });
    else this.set({ camera: undefined });
    this.sendPictures();
  }

  private sendPictures(): void {
    const camera = this.state.camera?.getVideoTracks()[0];
    const screen = this.state.screen?.getVideoTracks()[0];
    const video = camera ? { kind: 'camera' as const, track: camera } : null;
    if (screen) this.audio?.setVideo({ kind: 'screen', track: screen }, video, this.state.tabSound ? this.state.screen?.getAudioTracks()[0] : undefined);
    else this.audio?.setVideo(video);
  }

  /** A typed line; the host's window sends it back to everybody, this guest too. */
  say(text: string): boolean { return this.session?.say(text) ?? false; }

  leave(): void { this.session?.close(); this.over(undefined); }

  /** Lets every device go, also those the browser still asks the person for. */
  private release(): void {
    this.mic = undefined;
    for (const kind of ['camera', 'screen'] as const) {
      this.asks[kind]++;
      for (const track of this.state[kind]?.getTracks() ?? []) track.stop();
    }
    this.set({ camera: undefined, screen: undefined, tabSound: false });
    this.hear(HUMAN_ID, null);
    this.media.close();
  }

  private over(gone: GuestGone | undefined): void {
    if (this.state.phase === 'over') return;
    this.run++;
    this.session = undefined;
    this.sides.clear(); this.reading.close();
    this.audio?.close(); this.audio = undefined;
    for (const id of [...this.far.keys()]) this.received(id, null);
    for (const person of this.state.people) this.hear(person.id, null);
    this.release();
    this.shares = []; this.relays = [];
    this.set({ phase: 'over', gone, people: [], recording: undefined, speaking: new Set(), problem: undefined, soundHeld: undefined });
  }
}

const TAB_ENDED = 'Tab sound stopped. Stop sharing and choose your tab again to try again.';
const TAB_SILENT = 'Sharing without sound. Choose a browser tab and allow tab audio to include it.';
