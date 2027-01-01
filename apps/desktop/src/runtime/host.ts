// The runtime's view of its host process (Electron main, or plain Node for headless/tests).
// Owns: the small set of capabilities only the host can provide (including restarting the
// runtime process, where the host can, and video keyframes from a hidden window, MM4).
// Never: lets the runtime import `electron` – everything Electron-specific comes through here.

import type { AppInfo, DecodedAudio, HostOps, ImageRegion, Keyframes, NormalizedImage, PowerEvent } from '../shared/api/host-bridge.ts';
import type { PreviewRequest, VideoPreview } from '../shared/model/video-preview.ts';
import type { SideBrowserCall, SideBrowserResult } from '../shared/model/side-browser.ts'; // B-055
import type { CompanyStart } from '../shared/model/companies.ts'; // B-078

/** MM4: video understanding through the host's own media stack. */
export interface HostMedia {
  /**
   * Up to KEYFRAME_LIMITS.frames keyframes of a stored video (blob id): the opening shot, the
   * biggest scene changes, then even coverage; JPEG ≤ 768 px (R41: or ≤ `edge`, KEYFRAME_LIMITS.minEdge…edge) with timestamps, in time order.
   * With `startMs` and `endMs` (both or none) `frames` pictures spread evenly over that part instead.
   * Rejects with a user-safe WorkforceError (format not supported, no picture, a part past the end, timeout, busy).
   */
  keyframes(input: { fileId: string; mime?: string; frames: number; edge?: number; adaptive?: boolean; startMs?: number; endMs?: number }): Promise<Keyframes>;
  /**
   * B-058 G6: any recording or video the window can decode (blob id) as 16 kHz mono PCM16, from `startMs`
   * for at most `maxMs` (AUDIO_DECODE_LIMITS; a long MP3/OGG/WebM is read only up to the span, MP4/M4A/MOV
   * whole up to 30 min; no span may end after minute 30 of a longer file – the decode holds all the sound from
   * the start). With `clip: true` the host first cuts just 0.1–30 s from a video at any offset.
   * Missing on hosts without app windows.
   * Rejects with a user-safe WorkforceError (no sound track, format not supported, too long, timeout, busy).
   */
  audio?(input: HostOps['media.audio']['args']): Promise<DecodedAudio>;
  /**
   * B-058 G10: a stored image (JPEG, PNG, WebP, GIF, BMP, AVIF, ICO, SVG; EXIF rotation applied) as JPEG/PNG
   * ≤ maxPx on its longest edge (IMAGE_LIMITS; never scaled up, except SVG), optionally a region (fractions
   * 0..1). Missing on hosts without app windows; rejects with a user-safe WorkforceError (HEIC/TIFF not supported).
   * 21.11.2026: `maxBytes` below IMAGE_LIMITS.maxBytes.
   */
  image?(input: { fileId: string; mime?: string; maxPx?: number; region?: ImageRegion; maxBytes?: number }): Promise<NormalizedImage>;
  /**
   * 17.11.2026 (task_d4pdwppg): a light copy of a stored video (blob id) – H.264 in MP4 with its index in front, short edge ≤ 720 px, ≈ 2.5 Mbit/s
   * (shared/model/video-preview.ts) – written by main's hidden preview window to a temp file of main's own; the caller stores it and removes the
   * file. Missing on hosts without app windows. Rejects with a user-safe WorkforceError (not supported, too long, no encoder, timeout, busy).
   */
  preview?(input: PreviewRequest): Promise<VideoPreview>;
}

export interface HostCapture {
  /** PNG/JPEG bytes of a screen (number), of every screen ('all', at most `maxEdge` long) or of the app window ('app'). */
  screenshot(target: { display?: number | 'all'; window?: 'app' }, format?: 'png' | 'jpeg', maxEdge?: number): Promise<HostOps['screenshot']['result']>;
  displays(): Promise<Array<{ index: number; width: number; height: number; scale: number; primary: boolean }>>;
}

export interface Host {
  kind: 'electron' | 'node';
  /** Encrypts small secrets with the OS keychain (Electron safeStorage / DPAPI). */
  encrypt(plain: string): Promise<Uint8Array>;
  /** `deadlineMs`: how long to wait for the keychain (Electron host; default 15 s) – a timeout rejects with WorkforceError 'timeout'. */
  decrypt(cipher: Uint8Array, options?: { deadlineMs?: number }): Promise<string>;
  /** Native notification; resolves true when clicked. */
  notify(input: { title: string; body: string; silent?: boolean; tag?: string }): Promise<boolean>;
  /** 24.12.2026: takes the notifications with this tag back (host op 'notify.close'). Missing headless. */
  unnotify?(tag: string): Promise<unknown>;
  openExternal(url: string): Promise<void>;
  openPath(path: string, reveal?: boolean): Promise<void>;
  capture?: HostCapture; // missing on headless hosts without a display
  /** 22.12.2026: a PC that can never have a screen (Autark's Linux on a phone): it offers no agent its mouse and keyboard, whatever its platform has a driver for. */
  noScreen?: true;
  /** MM4: missing on hosts without app windows (headless) – media.view fails clearly there for a video. */
  media?: HostMedia;
  /** B-055: an agent works in the person's side browser (shared/model/side-browser.ts; main/side-driver answers); missing on headless hosts. */
  sideBrowser?(call: SideBrowserCall): Promise<SideBrowserResult>;
  /** B-076: a side tab watched from another PC or a phone (main/side-driver/caster.ts; host ops sideCast/sideInput/sideNav); missing on headless hosts. */
  sideView?: {
    cast(args: HostOps['sideCast']['args']): Promise<HostOps['sideCast']['result']>;
    input(args: HostOps['sideInput']['args']): Promise<HostOps['sideInput']['result']>;
    nav(args: HostOps['sideNav']['args']): Promise<HostOps['sideNav']['result']>;
  };
  /** Called by the host on resume/suspend/lock/unlock so timers can re-arm, (B-044) 'online' when the app window's network came back, and 'ac'/'battery' for the power source. */
  onPower(listener: (event: PowerEvent) => void): () => void;
  /**
   * 08.12.2026: this PC's memory as main reads it (Windows: swapTotal/swapFree = commit limit / commit available,
   * system/memory-reading.ts) and main's own relief while turns wait (hidden browser pages go). Missing headless.
   */
  memory?: {
    info(): Promise<HostOps['memory.info']['result']>;
    relieve(): Promise<HostOps['memory.relieve']['result']>;
  };
  /** 08.12.2026: an HTML page as PDF bytes (host op 'pdf.print'). Missing headless – files.write says so there. */
  printPdf?(html: string): Promise<Uint8Array>;
  /** 19.12.2026: an agent's hidden window in a meeting of another service (host op 'meeting'). Missing headless. */
  meeting?(ask: HostOps['meeting']['args']): Promise<HostOps['meeting']['result']>;
  /** 22.12.2026: what an agent shows of itself in a call (host op 'picture'). Missing headless. */
  picture?(ask: HostOps['picture']['args']): Promise<HostOps['picture']['result']>;
  /** 22.12.2026, macOS: a step needs a right macOS has not given (host op 'mac.rights'). Missing headless. */
  macRights?(need: HostOps['mac.rights']['args']['need']): Promise<unknown>;
  /** Moonwalk's panel stays out of the picture it is about to take (host op 'moon.aside'). Missing headless. */
  moonAside?(on: boolean): Promise<unknown>;
  /** 25.12.2026: a plugin's dashboard drawn out of sight, as pictures (host op 'plugin.look'). Missing headless. */
  lookPlugin?(ask: HostOps['plugin.look']['args']): Promise<HostOps['plugin.look']['result']>;
  /**
   * 10.12.2026 (files.delete): one file or folder into this PC's Recycle Bin or Trash (host op 'trash'); rejects when it cannot
   * go there, and it is never deleted for good instead. Missing headless – files.delete says so there.
   */
  trash?(path: string): Promise<void>;
  /** Seconds since last user input on this machine (human-presence for computer use). */
  idleSeconds(): Promise<number>;
  /** Keeps the system awake while long work runs; returns a release function. */
  keepAwake(reason: string): () => void;
  /** 22.12.2026: a linked PC's call holds it too (devices/tools.ts) – a phone's runtime (cli.ts --attended), where the system stops the processor as soon as nobody holds it. */
  guestsKeepAwake?: true;
  /** 23.12.2026: hears when the next work is due (null: none), at each change – a phone's runtime (cli.ts --attended): its timers stand still while the phone sleeps, so the app's alarm has to wake it. */
  nextDue?(at: number | null): void;
  /** Tell the host UI something changed that only the host shows (e.g. tray badge). */
  setBadge?(count: number): void;
  /** Brings the app's window to the front (host op 'window.show'); missing headless. */
  showWindow?(): Promise<void>;
  /**
   * MM7: stops this runtime and starts it again (Electron: main restarts the utility process
   * after answering, so the caller's reply still goes out). Missing on hosts that cannot restart
   * themselves (headless: the person or the service manager restarts the process).
   */
  restart?(): Promise<void>;
  /** MM7: long start work is about to run before the runtime is ready (applying a staged restore); the host waits longer. */
  extendBoot?(reason: 'restore'): Promise<void>;
  /**
   * B-080 (app.install, system.install – system/install-record.ts installBuild): installs the Autark build `installer` on this
   * PC the way an update installs – main answers, then drains this runtime, runs the installer and starts the new version.
   * Missing on hosts without the app (headless: the person or the service manager installs there).
   */
  install?(installer: string): Promise<void>;
  /** 19.11.2026 (system.update): this PC's Update button – check the official feed, download and install; E4: the updater's verdict. Missing headless. */
  update?(): Promise<import('../shared/model/devices.ts').UpdateAnswer>;
  /** B-072: opens a company on this PC (main/companies.ts): its window opens beside this one – `background`: tray and runtime, no window. Missing headless. */
  openCompany?(input: { id?: string | null; create?: boolean; start?: CompanyStart; background?: boolean }): Promise<{ ok: true; id: string | null }>;
  /** 16.11.2026: takes a company off this PC (main/company-remove.ts): it stops and its folder goes to the recycle bin. Missing headless. */
  removeCompany?(input: { id: string | null; name?: string; stop?: string }): Promise<{ ok: true }>;
  /**
   * App version and whether running packaged; `companies` (B-072): where the companies on this PC live; `start` (B-078): this
   * company's `--start=` flag; `pid` (B-080): the app's own process – an install ends it (system/install-record.ts).
   */
  app: { version: string; packaged: boolean; resourcesDir: string; dataDir: string; executable: string; companies?: AppInfo['companies']; start?: CompanyStart; pid?: number; sandboxOff?: AppInfo['sandboxOff'] };
}
