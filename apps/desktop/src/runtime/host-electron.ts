// Host for the runtime inside Electron's utility process: every Electron-only capability is a
// request to main over process.parentPort (src/shared/api/host-bridge.ts).
// Owns: the runtime side of the host bridge – each op's timeout (the waiting asks: shared/flow/pending.ts), power listeners and the
// Host object built on top (restart and the longer boot wait are asks to main's RuntimeHost;
// video keyframes, MM4, and – B-058 – decoded sound and prepared images are jobs of main's media
// analyzer, waited for as long as its queue can take). B-080: an install of a build is an ask to main (app.install,
// answered before main acts); an open of a file waits as long as Windows' app chooser or the app's first start takes.
// Never: imports electron (the parent port is passed in).

import type { Host, HostCapture } from './host.ts';
import { AUDIO_DECODE_LIMITS, IMAGE_LIMITS, KEYFRAME_LIMITS, PDF_LIMITS } from '../shared/api/host-bridge.ts';
import { LOOK_LIMITS, LOOK_SHOTS } from '../shared/model/plugin-look.ts';
import { PREVIEW_LIMITS } from '../shared/model/video-preview.ts';
import type { AppInfo, HostOp, HostOps, HostResponse, PowerEvent } from '../shared/api/host-bridge.ts';
import { WorkforceError } from '../shared/errors.ts';
import { pendingCalls } from '../shared/flow/pending.ts'; // Einfach-Runde 2: the one request/answer block
import { realTimers } from './flow/timers.ts';
import { SIDE_CALL_MAX_MS } from '../shared/model/side-browser.ts'; // B-055

/** The subset of Electron's ParentPort the bridge needs. */
export interface ParentPortLike {
  postMessage(message: unknown): void;
}

/**
 * Main's media analyzer runs one job at a time from one queue (keyframes, sound, images – B-058). Each task holds
 * up to `waiting` + 1 jobs (the running one counted), so any job is done within all of them at their own time
 * (its own included), plus a margin. (Review fix: `waiting` alone left out one job of each other task.)
 */
export const ANALYZER_MS = [KEYFRAME_LIMITS, AUDIO_DECODE_LIMITS, IMAGE_LIMITS].reduce((sum, task) => sum + (task.waiting + 1) * task.jobMs, 0) + 15_000;

const TIMEOUTS: Partial<Record<HostOp, number>> = {
  screenshot: 20_000, notify: 10 * 60_000,
  openPath: 10 * 60_000, // B-080: Windows answers an open once its app chooser or the app's first start is done (an editor took 29 s)
  'media.analyze': ANALYZER_MS, 'media.audio': ANALYZER_MS, 'media.image': ANALYZER_MS,
  'media.preview': (PREVIEW_LIMITS.waiting + 1) * PREVIEW_LIMITS.jobMs + 15_000, // 17.11.2026: its own queue, every job at its own time
  'pdf.print': (PDF_LIMITS.waiting + 1) * PDF_LIMITS.jobMs + 15_000, // 08.12.2026: its own queue (main/print-pdf.ts)
  meeting: 40_000, // 19.12.2026: the longest is a share – the page takes the screen, then the service its button
  picture: 40_000, // 22.12.2026: its news wait up to NEWS_MS for something to tell
  'plugin.look': (LOOK_LIMITS.waiting + 1) * LOOK_SHOTS.length * LOOK_LIMITS.shotMs + 15_000, // 25.12.2026: its own queue (main/plugin-look.ts)
  'moon.aside': 2_000, // a picture waits for it
  trash: 10 * 60_000, // 10.12.2026: a big folder, or a Windows elevation question
  sideBrowser: SIDE_CALL_MAX_MS, // B-055: a wait for the page or 20 steps in the side browser (01.12.2026: an act stops itself after SIDE_ACT_BUDGET_MS)
};

export class HostBridgeClient {
  private readonly port: ParentPortLike;
  /** The asks waiting for main (shared/flow/pending.ts): each op's deadline from TIMEOUTS. */
  private readonly calls = pendingCalls<HostOp>({
    timers: realTimers,
    timeout: (op) => new WorkforceError('timeout', `The app did not answer (${op}).`),
  });
  private readonly power = new Set<(event: PowerEvent) => void>();

  constructor(port: ParentPortLike) {
    this.port = port;
  }

  /** `deadlineMs`: this ask's own deadline instead of the op's (5.1.7: a second decrypt of the company key waits longer). */
  call<O extends HostOp>(op: O, args: HostOps[O]['args'], deadlineMs?: number): Promise<HostOps[O]['result']> {
    return this.calls.call((id) => this.port.postMessage({ id, type: 'host', op, args }), { meta: op, deadline: deadlineMs ?? TIMEOUTS[op] ?? 15_000 });
  }

  /** Feed a `host-result` message from main. */
  resolve(message: HostResponse): void {
    if (message.ok) this.calls.answer(message.id, message.result);
    else this.calls.refuse(message.id, new WorkforceError(message.error?.code ?? 'internal', message.error?.message ?? 'The app could not do this.'));
  }

  /** Feed a `power` message from main. */
  emitPower(event: PowerEvent): void {
    for (const listener of this.power) {
      try { listener(event); } catch { /* listeners must not break the bridge */ }
    }
  }

  onPower(listener: (event: PowerEvent) => void): () => void {
    this.power.add(listener);
    return () => { this.power.delete(listener); };
  }

  /** Rejects everything in flight (main went away). */
  close(): void {
    this.calls.close(new WorkforceError('unavailable', 'The app closed.'));
  }
}

export function createElectronHost(bridge: HostBridgeClient, app: AppInfo): Host {
  const capture: HostCapture = {
    screenshot: (target, format, maxEdge) => bridge.call('screenshot', { target, format, maxEdge }),
    displays: async () => (await bridge.call('displays', {})).displays,
  };
  return {
    kind: 'electron',
    encrypt: async (plain) => (await bridge.call('encrypt', { plain })).cipher,
    decrypt: async (cipher, options) => (await bridge.call('decrypt', { cipher }, options?.deadlineMs)).plain,
    notify: async (input) => (await bridge.call('notify', input)).clicked,
    unnotify: (tag) => bridge.call('notify.close', { tag }),
    openExternal: async (url) => { await bridge.call('openExternal', { url }); },
    openPath: async (target, reveal) => { await bridge.call('openPath', { path: target, reveal }); },
    capture,
    media: {
      keyframes: (input) => bridge.call('media.analyze', input),
      audio: (input) => bridge.call('media.audio', input, input.clip ? ANALYZER_MS + TIMEOUTS['media.preview']! : undefined), // B-058 G6: any recording/video → 16 kHz mono PCM16
      image: (input) => bridge.call('media.image', input), // B-058 G10: any stored image → JPEG/PNG ≤ maxPx
      preview: (input) => bridge.call('media.preview', input), // 17.11.2026: a video → a light H.264/MP4 copy in a temp file
    },
    printPdf: async (html) => (await bridge.call('pdf.print', { html })).data, // 08.12.2026: main/print-pdf.ts
    meeting: (ask) => bridge.call('meeting', ask), // 19.12.2026: main/meeting-window.ts
    picture: (ask) => bridge.call('picture', ask), // 22.12.2026: main/picture-window.ts
    macRights: (need) => bridge.call('mac.rights', { need }), // 22.12.2026: main/mac-rights/rights.ts
    moonAside: (on) => bridge.call('moon.aside', { on }), // main/moon-window.ts
    lookPlugin: (ask) => bridge.call('plugin.look', ask), // 25.12.2026: main/plugin-look.ts
    sideBrowser: (call) => bridge.call('sideBrowser', call), // B-055: main/side-driver (the person's side browser)
    sideView: { // B-076: main/side-driver/caster.ts (a side tab watched from another PC or a phone)
      cast: (args) => bridge.call('sideCast', args), input: (args) => bridge.call('sideInput', args), nav: (args) => bridge.call('sideNav', args),
    },
    onPower: (listener) => bridge.onPower(listener),
    trash: async (target) => { await bridge.call('trash', { path: target }); }, // 10.12.2026: files.delete
    idleSeconds: async () => (await bridge.call('idleSeconds', {})).seconds,
    memory: { // 08.12.2026 (system/memory-reading.ts, agents/memory-relief.ts); an older main answers neither – the callers catch
      info: () => bridge.call('memory.info', {}),
      relieve: () => bridge.call('memory.relieve', {}),
    },
    keepAwake: (reason) => {
      const id = bridge.call('keepAwake', { reason }).then((result) => result.id).catch(() => undefined);
      return () => { void id.then((value) => { if (value !== undefined) void bridge.call('releaseAwake', { id: value }).catch(() => undefined); }); };
    },
    setBadge: (count) => { void bridge.call('setBadge', { count }).catch(() => undefined); },
    showWindow: async () => { await bridge.call('window.show', {}); },
    // Main answers first and restarts the utility process afterwards (RuntimeHost).
    restart: async () => { await bridge.call('runtime.restart', {}); },
    // Best effort: an older main without the op keeps its normal boot timeout.
    extendBoot: async (reason) => { await bridge.call('runtime.booting', { reason }).catch(() => undefined); },
    openCompany: (input) => bridge.call('company.open', input), // B-072: main/companies.ts
    removeCompany: (input) => bridge.call('company.remove', input), // 16.11.2026: main/company-remove.ts
    install: async (installer) => { await bridge.call('app.install', { installer }); }, // B-080: main answers, then drains and installs
    update: () => bridge.call('app.update', {}), // 19.11.2026: main checks and answers its updater's verdict (E4), then downloads and installs
    app: {
      version: app.version, packaged: app.packaged, resourcesDir: app.resourcesDir, dataDir: app.dataDir, executable: app.executable,
      ...(app.companies ? { companies: app.companies } : {}), // B-072: where the companies on this PC live
      ...(app.start ? { start: app.start } : {}), // B-078: the "+" menu's --start=join
      ...(app.pid ? { pid: app.pid } : {}), // B-080: the app's process – a start under it followed no install
      ...(app.sandboxOff ? { sandboxOff: app.sandboxOff } : {}), // Linux: started without Chromium's sandbox
    },
  };
}
