// The Host implementation in main: answers the runtime's host-bridge requests (HostOps in
// src/shared/api/host-bridge.ts) with Electron capabilities.
// Owns: argument checks per op, safeStorage refusal rules, the notification lifecycle (click → show window +
// navigate) and its sound (one per burst, a beep while the window has focus), the link allowlist, power-save
// blockers held for the runtime, badge, and handing media jobs to the hidden media analyzer (media-analyzer.ts) and
// a company switch to companies.ts (B-072), a watched side tab's ops to main/side-driver/caster.ts (B-076), and (B-080) the
// install of a build from a file to updates-wiring.ts installFile – answered first, run on the next tick.
// 04.12.2026: a notification's `taskId` may be a stamp (new tasks are numbered like chats); a bare stamp tag stays a chat id.
// Never: restarts the runtime (runtime.restart/booting are RuntimeHost's), imports electron
// (objects are injected so tests use fakes), logs secrets or cipher bytes, opens anything but
// http(s)/mailto links, keeps a blocker after the runtime is gone.

import type { NavigateRequest } from '../shared/api/desktop.ts';
import { PDF_LIMITS, type HostOp, type HostOps, type HostRequest, type Keyframes } from '../shared/api/host-bridge.ts';
import { WorkforceError } from '../shared/errors.ts';
import { timersOf, type TimerHooks } from './timers.ts';
import { isId } from '../shared/ids.ts';
import { isStamp } from '../shared/stamp.ts';
import { MAC_RIGHTS, type MacRight } from '../shared/model/mac-rights.ts';
import { MY_ID_TAG } from '../shared/model/my-id.ts';
import { ownBytes, type DisplayInfo, type Shot } from './capture.ts';
import { keyframeRequest, type KeyframeRequest } from './media-keyframes.ts';
import { audioRequest, type AudioRequest } from './media-audio.ts'; // B-058 T2
import { imageRequest, type ImageRequest } from './media-image.ts';
import { previewRequest, type PreviewRequest } from '../shared/model/video-preview.ts'; // 17.11.2026
import { externalUrl } from './security.ts';
import type { SideBrowserCall, SideBrowserResult } from '../shared/model/side-browser.ts'; // B-055

/** Electron's asynchronous safeStorage (the synchronous calls are gone in Electron 46); reads secrets the synchronous calls wrote. */
export interface SafeStorageLike {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  getSelectedStorageBackend?(): string;
  /**
   * Linux only (task_e0x770nd, 29.11.2026): whether the OS keyring gave a key. Without a Secret Service the async encryptor still
   * answers true and encrypts with Chromium's fixed key ('v10', measured with Electron 45.4.1), so this is the keyring check there.
   */
  isEncryptionAvailable?(): boolean;
  encryptStringAsync(plain: string): Promise<Uint8Array>;
  decryptStringAsync(cipher: Buffer): Promise<{ result: string }>;
}

export interface NotificationLike {
  on(event: 'click' | 'close' | 'failed', listener: () => void): unknown;
  show(): void;
  close(): void;
}

export interface HostServicesDeps extends TimerHooks {
  safeStorage: SafeStorageLike;
  /** Linux: whether the Secret Service's default keyring is missing or locked (linux-keyring.ts). */
  keyringStillClosed?(): Promise<boolean>;
  shell: { openExternal(url: string): Promise<void>; openPath(path: string): Promise<string>; showItemInFolder(path: string): void; beep(): void; /** files.delete: Recycle Bin / Trash. */ trashItem?(path: string): Promise<void> };
  idleSeconds(): number; // powerMonitor.getSystemIdleTime
  powerSaveBlocker: { start(type: 'prevent-app-suspension'): number; stop(id: number): unknown };
  /** null when the OS has no notification service. */
  createNotification(options: { title: string; body: string; silent: boolean }): NotificationLike | null;
  setBadgeCount(count: number): unknown;
  capture: {
    screenshot(target: { display?: number | 'all'; window?: 'app' }, format?: 'png' | 'jpeg', maxEdge?: number): Promise<Shot>;
    displays(): DisplayInfo[];
  };
  /** MM4: the hidden media analyzer (MediaAnalyzer); missing = no video keyframes in this build. B-058: also sound decoding and image preparation. */
  media?: {
    analyze(request: KeyframeRequest): Promise<Keyframes>;
    audio?(request: AudioRequest): Promise<HostOps['media.audio']['result']>;
    image?(request: ImageRequest): Promise<HostOps['media.image']['result']>;
    /** 17.11.2026: the light preview copy of a stored video (main/media-preview.ts). */
    preview?(request: PreviewRequest): Promise<HostOps['media.preview']['result']>;
  };
  /** 08.12.2026: HTML → PDF in a hidden window (main/print-pdf.ts); missing = 'unavailable'. */
  pdf?(html: string): Promise<Uint8Array>;
  meeting?(ask: Args<'meeting'>): Promise<Result<'meeting'>>; // 19.12.2026: main/meeting-window.ts
  picture?(ask: Args<'picture'>): Promise<Result<'picture'>>; // 22.12.2026: main/picture-window.ts
  look?(ask: Args<'plugin.look'>): Promise<Result<'plugin.look'>>; // 25.12.2026: main/plugin-look.ts
  macRights?(need: MacRight): void; // 22.12.2026: main/mac-rights/rights.ts
  moonAside?(on: boolean): Promise<void> | undefined; // main/moon-window.ts
  /** B-055: agents in the person's side browser (main/side-driver); missing = 'unavailable'. */
  sideBrowser?: (call: SideBrowserCall) => Promise<SideBrowserResult>;
  /** B-076: a side tab watched from another PC or a phone (main/side-driver/caster.ts checks every field); missing = 'unavailable'. */
  sideView?: { cast(args: unknown): Promise<Result<'sideCast'>>; input(args: unknown): Promise<Result<'sideInput'>>; nav(args: unknown): Promise<Result<'sideNav'>> };
  window: {
    /** True while the user looks at the app (the UI shows the item itself and a beep sounds, no OS toast). */
    focused(): boolean;
    show(): void;
    navigate(request: NavigateRequest): void;
  };
  onBadge?(count: number): void; // tray tooltip
  /**
   * 08.12.2026 (runtime/system/memory-reading.ts, agents/memory-relief.ts): this PC's memory as Chromium reads it
   * (process.getSystemMemoryInfo – on Windows swapTotal/swapFree are the commit limit and the commit still available), and
   * main's own relief while turns wait (hidden pages of the person's browser go, workspace-discard.ts): how many went. Missing = 'unavailable'.
   */
  memory?: { read(): { total: number; free: number; swapTotal?: number; swapFree?: number }; relieve(): number };
  /** B-072: opens a company on this PC (companies.ts checks the args); missing = 'unavailable' (a test profile). */
  openCompany?(args: HostOps['company.open']['args']): HostOps['company.open']['result'];
  /** 16.11.2026: takes a company off this PC (company-remove.ts checks the args); missing = 'unavailable' (a test profile). */
  removeCompany?(args: HostOps['company.remove']['args']): Promise<HostOps['company.remove']['result']>;
  /** B-080: installs a build from a file the way an update does (updates-wiring.ts installFile); called after the answer went out. */
  install?(installer: string): Promise<void>;
  /** 19.11.2026: this PC's Update button pressed from another of the owner's PCs (updates-wiring.ts updateNow): its updater's verdict (E4). */
  update?(): Promise<HostOps['app.update']['result']>;
  /** Default process.platform (tests set it). */
  platform?: NodeJS.Platform;
}

/** The runtime waits up to 10 min for `notify`; answer "not clicked" before that. */
export const NOTIFY_WAIT_MS = 9 * 60_000;
const KEEP_NOTIFICATIONS = 20; // live objects (a collected Notification loses its click handler)
const SOUND_GAP_MS = 3000; // at most one sound in this time: a burst of notifications sounds once
const MAX_BLOCKERS = 32;
const MAX_SECRET = 1024 * 1024;
type Args<O extends HostOp> = HostOps[O]['args'];
type Result<O extends HostOp> = HostOps[O]['result'];

function bad(message: string): never {
  throw new WorkforceError('bad_request', message);
}

function text(value: unknown, name: string, max: number): string {
  if (typeof value !== 'string') bad(`Invalid ${name}.`);
  return value.slice(0, max);
}
/** Where a notification click leads: a reminder's meeting, explicit ids, else the tag (task or chat id, the profile menu). */
export function navigateTarget(args: { conversationId?: unknown; taskId?: unknown; tag?: unknown; meetingId?: unknown }): NavigateRequest | null {
  if (typeof args.meetingId === 'string' && /^[A-Za-z0-9._~-]{1,200}$/.test(args.meetingId)) return { conversationId: args.meetingId, meeting: true }; // a reminder
  const request: NavigateRequest = {};
  if (isId(args.conversationId, 'ch') || isStamp(args.conversationId)) request.conversationId = args.conversationId; // identity-sync P4: a new chat's id is a stamp
  if (isId(args.taskId, 'task') || isStamp(args.taskId)) request.taskId = args.taskId; // 04.12.2026: a new task's id is a stamp too
  if (!request.conversationId && !request.taskId) {
    if (args.meetingId === undefined && typeof args.tag === 'string' && args.tag.startsWith('soon:')) return { view: 'tasks' };
    if (args.tag === MY_ID_TAG) return { view: 'my-id' };
    if (isId(args.tag, 'task')) request.taskId = args.tag;
    else if (isId(args.tag, 'ch') || isStamp(args.tag)) request.conversationId = args.tag; // a bare stamp stays a chat id: a task's room opened as a chat opens its task (ui/lib/router.ts roomOpensTask)
  }
  return request.conversationId || request.taskId ? request : null;
}

export class HostServices {
  private readonly deps: HostServicesDeps;
  private readonly blockers = new Set<number>();
  private notifications: Array<{ tag?: string; notification: NotificationLike }> = [];
  private soundAt = -Infinity; // when a notification last sounded
  private keyringOpened = false; // Linux: the keyring gave its key once

  constructor(deps: HostServicesDeps) {
    this.deps = deps;
  }

  /** RuntimeHost's `handle`: one host-bridge request → its result (throws WorkforceError). */
  async handle(request: HostRequest): Promise<unknown> {
    const args = request.args as Record<string, unknown>;
    switch (request.op) {
      case 'storage.ready': {
        const reason = await this.storageProblem();
        return (reason ? { available: false, reason } : { available: true }) satisfies Result<'storage.ready'>;
      }
      case 'encrypt': return this.encrypt(args as Args<'encrypt'>);
      case 'decrypt': return this.decrypt(args as Args<'decrypt'>);
      case 'notify': return this.notify(args as Args<'notify'>);
      case 'notify.close': this.takeBack(text(args.tag, 'tag', 120)); return { ok: true } satisfies Result<'notify.close'>;
      case 'openExternal': return this.openExternal(args as Args<'openExternal'>);
      case 'openPath': return this.openPath(args as Args<'openPath'>);
      case 'screenshot': return this.screenshot(args as Args<'screenshot'>);
      case 'displays': return { displays: this.deps.capture.displays() } satisfies Result<'displays'>;
      case 'idleSeconds': return { seconds: Math.max(0, Math.floor(this.deps.idleSeconds())) } satisfies Result<'idleSeconds'>;
      case 'memory.info': case 'memory.relieve': { // 08.12.2026
        if (!this.deps.memory) throw new WorkforceError('unavailable', 'Memory readings are not available in this window.');
        if (request.op === 'memory.relieve') return { tabs: this.deps.memory.relieve() } satisfies Result<'memory.relieve'>;
        const { total, free, swapTotal, swapFree } = this.deps.memory.read();
        return { totalKb: total, freeKb: free, ...(swapTotal !== undefined ? { swapTotalKb: swapTotal, swapFreeKb: swapFree } : {}) } satisfies Result<'memory.info'>;
      }
      case 'keepAwake': return this.keepAwake(args as Args<'keepAwake'>);
      case 'releaseAwake': return this.releaseAwake(args as Args<'releaseAwake'>);
      case 'setBadge': return this.setBadge(args as Args<'setBadge'>);
      case 'window.show': this.deps.window.show(); return { ok: true } satisfies Result<'window.show'>;
      case 'trash': return this.trash(args as Args<'trash'>); // 10.12.2026: files.delete
      case 'media.analyze': return this.analyze(args as Args<'media.analyze'>);
      // B-058 (T2): decoding any recording/video and normalizing images on the media analyzer.
      case 'media.audio': return this.decodeAudio(args as Args<'media.audio'>);
      case 'media.image': return this.prepareImage(args as Args<'media.image'>);
      case 'media.preview': return this.makePreview(args as Args<'media.preview'>);
      case 'pdf.print': { // 08.12.2026
        if (!this.deps.pdf) throw new WorkforceError('unavailable', 'PDFs are not available in this build of the app.');
        const { html } = args;
        if (typeof html !== 'string' || html.length > PDF_LIMITS.htmlChars) bad('Invalid html.');
        const pdf = await this.deps.pdf(html);
        if (pdf.length > PDF_LIMITS.bytes) throw new WorkforceError('bad_request', `The PDF is too large (${Math.ceil(pdf.length / 1e6)} MB; the limit is ${PDF_LIMITS.bytes / 1e6} MB). Use fewer or smaller pictures and print again.`);
        return { data: ownBytes(pdf) } satisfies Result<'pdf.print'>;
      }
      case 'meeting': if (!this.deps.meeting) throw new WorkforceError('unavailable', 'Meetings of other services need the desktop app.');
        return this.deps.meeting(args as unknown as Args<'meeting'>);
      case 'picture': if (!this.deps.picture) throw new WorkforceError('unavailable', 'Showing something in a call needs the desktop app.');
        return this.deps.picture(args as unknown as Args<'picture'>);
      case 'plugin.look': if (!this.deps.look) throw new WorkforceError('unavailable', 'Drawing a dashboard needs the desktop app.');
        return this.deps.look(args as unknown as Args<'plugin.look'>);
      case 'mac.rights': { // an agent's work stopped at a right macOS has not given
        const { need } = args as Args<'mac.rights'>;
        if (!MAC_RIGHTS.includes(need)) bad('Invalid need.');
        this.deps.macRights?.(need);
        return { ok: true } satisfies Result<'mac.rights'>;
      }
      case 'moon.aside': await this.deps.moonAside?.(args.on === true); return { ok: true } satisfies Result<'moon.aside'>;
      case 'sideBrowser': // B-055: main/side-driver answers when wired
        if (!this.deps.sideBrowser) throw new WorkforceError('unavailable', 'The side browser is not available in this window.');
        return this.deps.sideBrowser(args as unknown as Args<'sideBrowser'>); // main/side-driver checks every field
      case 'sideCast': case 'sideInput': case 'sideNav': { // B-076
        const view = this.deps.sideView;
        if (!view) throw new WorkforceError('unavailable', 'The side browser is not available in this window.');
        return request.op === 'sideCast' ? view.cast(args) : request.op === 'sideInput' ? view.input(args) : view.nav(args);
      }
      case 'company.open': // B-072
        if (!this.deps.openCompany) throw new WorkforceError('unavailable', 'Other companies open only in the desktop app.');
        return this.deps.openCompany(args as Args<'company.open'>);
      case 'company.remove': // 16.11.2026
        if (!this.deps.removeCompany) throw new WorkforceError('unavailable', 'Companies are removed only in the desktop app.');
        return this.deps.removeCompany(args as Args<'company.remove'>);
      case 'app.install': return this.install(args as Args<'app.install'>); // B-080
      case 'app.update': // 19.11.2026 (E4/E5): the updater's verdict after its check; the download and install follow after the answer (updates-wiring.ts)
        if (!this.deps.update) throw new WorkforceError('unavailable', 'This app cannot update itself here.');
        return this.deps.update();
      // MM7: the runtime's own lifecycle is RuntimeHost's – it answers these before `handle` is asked.
      case 'runtime.restart':
      case 'runtime.booting': throw new WorkforceError('unavailable', 'The runtime host answers this request.');
      default: throw new WorkforceError('bad_request', 'Unknown host operation.');
    }
  }

  /** The runtime exited: blockers it held can never be released by it. */
  releaseAll(): void {
    for (const id of this.blockers) {
      try { this.deps.powerSaveBlocker.stop(id); } catch { /* already stopped */ }
    }
    this.blockers.clear();
  }

  private async storageProblem(): Promise<string | undefined> {
    try {
      if (!(await this.deps.safeStorage.isAsyncEncryptionAvailable())) return 'Secure storage is not available on this system.';
    } catch { return 'Secure storage is not available on this system.'; }
    let backend: string | undefined;
    try { backend = this.deps.safeStorage.getSelectedStorageBackend?.(); } catch { backend = undefined; }
    const linux = (this.deps.platform ?? process.platform) === 'linux';
    const noKeyring = 'No system keyring is available, so secrets cannot be stored safely.';
    // Linux without a verifiable keyring: never accept Chromium's fixed-key fallback.
    if (backend === 'basic_text' || (linux && (!backend || backend === 'unknown'))) return noKeyring;
    // task_e0x770nd: without D-Bus the backend still names gnome_libsecret and the async encryptor falls back to the fixed key;
    // only the synchronous check sees the missing keyring. Linux only – on macOS it would read the Keychain a second time.
    if (linux) {
      // The password window was closed: the synchronous check below would only open it again (linux-keyring.ts).
      if (!this.keyringOpened && backend === 'gnome_libsecret' && await this.deps.keyringStillClosed?.()) {
        return 'The keyring was not unlocked or set up. Autark needs it to store secrets safely; opening Autark again asks for its password again.';
      }
      let keyring = false;
      try { keyring = this.deps.safeStorage.isEncryptionAvailable?.() === true; } catch { keyring = false; }
      if (!keyring) return noKeyring;
      this.keyringOpened = true;
    }
    return undefined;
  }

  private async secureStorage(): Promise<void> {
    const problem = await this.storageProblem();
    if (problem) throw new WorkforceError('unavailable', problem);
  }

  private async encrypt(args: Args<'encrypt'>): Promise<Result<'encrypt'>> {
    if (typeof args.plain !== 'string' || args.plain.length > MAX_SECRET) bad('Invalid secret.');
    await this.secureStorage();
    const cipher = await this.deps.safeStorage.encryptStringAsync(args.plain);
    return { cipher: ownBytes(cipher) };
  }

  private async decrypt(args: Args<'decrypt'>): Promise<Result<'decrypt'>> {
    const cipher = args.cipher as unknown;
    if (!(cipher instanceof Uint8Array) || cipher.byteLength === 0 || cipher.byteLength > MAX_SECRET * 2) bad('Invalid secret.');
    await this.secureStorage();
    try {
      const { result } = await this.deps.safeStorage.decryptStringAsync(Buffer.from(cipher.buffer, cipher.byteOffset, cipher.byteLength));
      return { plain: result };
    } catch {
      throw new WorkforceError('unavailable', 'A stored secret could not be decrypted on this system.');
    }
  }

  private async notify(args: Args<'notify'>): Promise<Result<'notify'>> {
    const title = text(args.title, 'title', 120);
    const body = text(args.body ?? '', 'body', 400);
    const tag = typeof args.tag === 'string' ? args.tag.slice(0, 120) : undefined;
    const target = navigateTarget(args);
    const now = Date.now();
    const sound = args.silent !== true && Math.abs(now - this.soundAt) >= SOUND_GAP_MS; // abs: a clock set back mutes nothing
    if (sound) this.soundAt = now;
    if (this.deps.window.focused()) { // the UI shows it in place; the beep says something came
      if (sound) this.deps.shell.beep();
      return { clicked: false };
    }
    const notification = this.deps.createNotification({ title, body, silent: !sound });
    if (!notification) return { clicked: false };
    this.keep(notification, tag);
    return new Promise(resolve => {
      let done = false;
      let timer: unknown = null;
      const finish = (clicked: boolean) => {
        if (done) return;
        done = true;
        if (timer !== null) this.clearTimer(timer);
        resolve({ clicked });
      };
      notification.on('click', () => {
        // Also works after `finish(false)`: a toast clicked later in the action center still leads there.
        this.deps.window.show();
        if (target) this.deps.window.navigate(target);
        finish(true);
      });
      notification.on('close', () => finish(false));
      notification.on('failed', () => finish(false));
      timer = this.setTimer(() => finish(false), NOTIFY_WAIT_MS);
      try { notification.show(); } catch { finish(false); }
    });
  }

  /** Bounded list of live notifications; a new one with the same tag replaces the old toast. */
  private keep(notification: NotificationLike, tag: string | undefined): void {
    if (tag) this.takeBack(tag);
    this.notifications.push({ tag, notification });
    if (this.notifications.length > KEEP_NOTIFICATIONS) this.notifications = this.notifications.slice(-KEEP_NOTIFICATIONS);
  }

  private takeBack(tag: string): void {
    for (const entry of this.notifications.filter(item => item.tag === tag)) {
      try { entry.notification.close(); } catch { /* gone */ }
    }
    this.notifications = this.notifications.filter(item => item.tag !== tag);
  }

  private async openExternal(args: Args<'openExternal'>): Promise<Result<'openExternal'>> {
    const url = externalUrl(args.url, { mailto: true });
    if (!url) throw new WorkforceError('forbidden', 'Only web and mail links can be opened.');
    await this.deps.shell.openExternal(url);
    return { ok: true };
  }

  private async openPath(args: Args<'openPath'>): Promise<Result<'openPath'>> {
    const target = args.path as unknown;
    if (typeof target !== 'string' || !target || target.length > 4096 || target.includes('\0') || !isAbsolute(target)) bad('Invalid path.');
    if (args.reveal === true) {
      this.deps.shell.showItemInFolder(target);
      return { ok: true };
    }
    const error = await this.deps.shell.openPath(target);
    if (error) throw new WorkforceError('unavailable', 'The file could not be opened.');
    return { ok: true };
  }

  /**
   * 10.12.2026 (files.delete): into the Recycle Bin or Trash. Electron's trashItem rejects what cannot go there (a network
   * drive, an item too big for the bin) instead of deleting it for good; its words go back to the agent.
   */
  private async trash(args: Args<'trash'>): Promise<Result<'trash'>> {
    const target = args.path as unknown;
    if (typeof target !== 'string' || !target || target.length > 4096 || target.includes('\0') || !isAbsolute(target)) bad('Invalid path.');
    if (!this.deps.shell.trashItem) throw new WorkforceError('unavailable', 'This build of the app has no Recycle Bin call.');
    try { await this.deps.shell.trashItem(target); } catch (error) { throw new WorkforceError('unavailable', error instanceof Error ? error.message : String(error)); }
    return { ok: true };
  }

  /** B-080: answered before it acts, like the runtime's lifecycle ops – the install (a drain and a quit) runs on the next tick. */
  private install(args: Args<'app.install'>): Result<'app.install'> {
    const installer = args.installer as unknown;
    if (typeof installer !== 'string' || !installer || installer.length > 4096 || installer.includes('\0') || !isAbsolute(installer)) bad('Invalid installer path.');
    const install = this.deps.install;
    if (!install) throw new WorkforceError('unavailable', 'This app cannot install a build here.');
    this.setTimer(() => { void install(installer).catch(() => undefined); }, 0); // desktop.ts logs a failure
    return { ok: true };
  }

  private screenshot(args: Args<'screenshot'>): Promise<Result<'screenshot'>> {
    const target = (args.target ?? {}) as { display?: unknown; window?: unknown };
    const format = args.format === 'jpeg' ? 'jpeg' : 'png';
    if (target.window === 'app') return this.deps.capture.screenshot({ window: 'app' }, format);
    if (target.display !== undefined && target.display !== 'all' && !Number.isSafeInteger(target.display)) bad('Invalid display.');
    const maxEdge = args.maxEdge;
    if (maxEdge !== undefined && !(Number.isSafeInteger(maxEdge) && maxEdge >= 320 && maxEdge <= 2400)) bad('Invalid image size.');
    return this.deps.capture.screenshot({ display: target.display as number | 'all' | undefined }, format, maxEdge);
  }

  /** MM4: blob id, 1–12 frames and a video MIME type checked here (bad_request), again by the analyzer; never more frames than asked. */
  private async analyze(args: Args<'media.analyze'>): Promise<Result<'media.analyze'>> {
    const request = keyframeRequest(args);
    if (!this.deps.media) throw new WorkforceError('unavailable', 'Video frames are not available in this build of the app.');
    const result = await this.deps.media.analyze(request);
    return { ...result, frames: result.frames.slice(0, request.frames).map((frame) => ({ ...frame, data: ownBytes(frame.data) })) };
  }

  /** B-058 G6: blob id, span and MIME type checked here (bad_request) and again by the analyzer; the PCM in bytes of its own. */
  private async decodeAudio(args: Args<'media.audio'>): Promise<Result<'media.audio'>> {
    const request = audioRequest(args);
    if (!this.deps.media?.audio) throw new WorkforceError('unavailable', 'Decoding recordings is not available in this build of the app.');
    const result = await this.deps.media.audio(request);
    return { ...result, pcm: ownBytes(result.pcm) };
  }

  /** B-058 G10: blob id, edge and region checked here (bad_request) and again by the analyzer; the image in bytes of its own. */
  private async prepareImage(args: Args<'media.image'>): Promise<Result<'media.image'>> {
    const request = imageRequest(args);
    if (!this.deps.media?.image) throw new WorkforceError('unavailable', 'Preparing images is not available in this build of the app.');
    const result = await this.deps.media.image(request);
    return { ...result, data: ownBytes(result.data) };
  }

  /** 17.11.2026: blob id and MIME type checked here (bad_request) and again by the preview maker; the copy is a temp file of main's own the runtime removes. */
  private async makePreview(args: Args<'media.preview'>): Promise<Result<'media.preview'>> {
    const request = previewRequest(args);
    if (!this.deps.media?.preview) throw new WorkforceError('unavailable', 'Video previews are not available in this build of the app.');
    return this.deps.media.preview(request);
  }

  private keepAwake(args: Args<'keepAwake'>): Result<'keepAwake'> {
    text(args.reason ?? '', 'reason', 200);
    if (this.blockers.size >= MAX_BLOCKERS) throw new WorkforceError('conflict', 'Too many keep-awake requests are active.');
    const id = this.deps.powerSaveBlocker.start('prevent-app-suspension');
    this.blockers.add(id);
    return { id };
  }

  private releaseAwake(args: Args<'releaseAwake'>): Result<'releaseAwake'> {
    if (!Number.isSafeInteger(args.id)) bad('Invalid id.');
    if (this.blockers.delete(args.id)) {
      try { this.deps.powerSaveBlocker.stop(args.id); } catch { /* already stopped */ }
    }
    return { ok: true };
  }

  private setBadge(args: Args<'setBadge'>): Result<'setBadge'> {
    const count = Number.isFinite(args.count) ? Math.min(99_999, Math.max(0, Math.floor(args.count))) : 0;
    try { this.deps.setBadgeCount(count); } catch { /* unsupported on this platform */ }
    this.deps.onBadge?.(count);
    return { ok: true };
  }

  private setTimer(fn: () => void, ms: number): unknown { return timersOf(this.deps).set(fn, ms); }

  private clearTimer(handle: unknown): void { timersOf(this.deps).clear(handle); }
}

/** Absolute on this OS or the other one (the runtime may pass either style on Windows). */
function isAbsolute(value: string): boolean {
  return value.startsWith('/') || /^[A-Za-z]:[\\/]/.test(value) || value.startsWith('\\\\');
}
