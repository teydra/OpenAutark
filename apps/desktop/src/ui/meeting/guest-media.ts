// The guest page's media contract. Types only: the website ships the room and the view without this file.
// Owns: what the browser supplies to the room and what it shows. Never: opens devices or draws controls.
import type { CallDevices, DeviceKind, DeviceLists } from '../chat/call/device-list.ts';
import type { MediaRelay } from '../../shared/model/media-relay.ts';
import type { PeerLike } from '../chat/call/people-audio.ts';
import type { GuestGone, GuestPerson, GuestTrouble } from './guest-link.ts';
import type { LiveLine } from './stage.ts';

/** The devices this page may name, and which the guest picked. */
export type GuestDevices = DeviceLists & { picked: CallDevices };

/** What the browser gives: devices, sound and connections (a test has its own). */
export interface GuestMedia {
  /** What goes out as the guest's voice: one stream for the whole call, silent until `openMic` filled it. */
  voice(): MediaStream;
  /** Fails when the browser refuses or `close` came first, and then leaves nothing open. `lost`: it stopped by itself. */
  openMic(lost: () => void): Promise<void>;
  openCamera(): Promise<MediaStream>;
  devices?(): Promise<GuestDevices>;
  /** Remembers the pick (id '': the standard one) and takes it for an open microphone and for the sound. */
  pick?(kind: DeviceKind, id: string): Promise<void>;
  tabCapture?: boolean;
  openScreen(withSound?: boolean): Promise<MediaStream>;
  /** `relays`: the media relay's servers, for somebody there is no direct way to. */
  peer(relays: readonly MediaRelay[]): PeerLike;
  videoCodecs(): unknown[];
  /** This device sends and takes a camera in 720p (not a phone). */
  readonly large: boolean;
  readonly adjustable: boolean;
  setVolume(percent: number): void;
  /** Plays what `key` sends (null: stops). */
  play(key: string, stream: MediaStream | null): void;
  /** Tells when the browser holds a voice back until the next click or key, and when it plays. */
  onHeld?(tell: (held: boolean) => void): void;
  meter(stream: MediaStream): (() => number) | null;
  /** Releases the microphone and every sound. */
  close(): void;
}

export interface GuestState {
  phase: 'join' | 'joining' | 'waiting' | 'in' | 'over';
  /** While joining: the browser's question for the microphone is still open, and nothing goes on before its answer. */
  asksMic?: boolean;
  /** While joining: what keeps the page from finding the host. It goes on looking. */
  trouble?: GuestTrouble;
  gone?: GuestGone;
  /** The host's app knows only the chat (0.3.67 and older). */
  legacy: boolean;
  /** Before Join the guest's choice; from then on false only while the microphone is open or Join itself asks for it. */
  muted: boolean;
  /** What I hear, 0 (speaker off) to 100. Only for this tab, including a rejoin. */
  volume: number;
  /** The browser holds the others' sound back until the guest's next click or key. */
  soundHeld?: boolean;
  devices?: GuestDevices;
  /** A camera can start as a local preview. Sharing a screen never replaces it. */
  camera?: MediaStream;
  screen?: MediaStream;
  tabSound?: boolean;
  people: GuestPerson[];
  lines: LiveLine[];
  /** Who records the meeting. */
  recording?: string;
  speaking: ReadonlySet<string>;
  /** What did not work, in one sentence. */
  problem?: string;
}
