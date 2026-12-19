// 19.12.2026 (owner: "the phone app should be able to share its screen too"): a web view has no getDisplayMedia, so the
// Android app captures the phone's screen itself (apps/android phoneuse/ScreenShare, after Android's own question) and hands
// the pictures here as JPEGs; this file makes them one video track, which the call sends like any other shared screen.
// {t:'screen.start', id} → {t:'screen.started', id} or {t:'screen.failed', id, problem}; then {t:'screen.frame', id, data}
// (base64), one for each {t:'screen.next', id}, so a slow page is never flooded; {t:'screen.stop', id} ends it, and
// {t:'screen.stopped', id} says the app ended it (Android's own stop, the notice's End, the call's end).
// Owns: that exchange and the track. Never: captures, asks Android, or decides a share (call-view.ts).

import { base64Bytes } from '../../lib/base64.ts';
import { nativeCan, onNative, sendNative } from '../../pwa/native-port.ts';

export interface PhoneScreen {
  stream: MediaStream;
  /** The newest picture: a hidden page's <video> stands still, so whoever looks at the share takes it from here. */
  picture(): ImageBitmap | undefined;
  /** Ends the capture in the app; the track is the caller's to stop. */
  stop(): void;
}

/** Chromium's track a page writes frames into (not in TypeScript's DOM types). */
type Generator = new (init: { kind: 'video' }) => MediaStreamTrack & { writable: WritableStream<VideoFrame> };
const generator = (): Generator | undefined => (globalThis as { MediaStreamTrackGenerator?: Generator }).MediaStreamTrackGenerator;

/** Whether this page is in an app that can share the phone's screen. */
export function canSharePhoneScreen(): boolean {
  return nativeCan('screenShare') && typeof generator() === 'function';
}

/** A still screen sends no new picture: the last one goes out again this often, for whoever joins meanwhile. */
const STILL_MS = 1_000;

/** What the exchange needs of the app and the browser (tests bring their own). */
export interface ScreenPort {
  send(msg: { t: string; id: string }): boolean;
  on(type: string, fn: (msg: Record<string, unknown>) => void): () => void;
  decode(jpeg: string): Promise<ImageBitmap>;
  track(): { stream: MediaStream; write(picture: ImageBitmap): Promise<void> };
}

const appPort: ScreenPort = {
  send: sendNative,
  on: onNative,
  decode: (jpeg) => createImageBitmap(new Blob([base64Bytes(jpeg)], { type: 'image/jpeg' })),
  track: () => {
    const track = new (generator()!)({ kind: 'video' });
    const writer = track.writable.getWriter();
    return {
      stream: new MediaStream([track]),
      write: async (picture) => {
        const frame = new VideoFrame(picture, { timestamp: Math.round(performance.now() * 1_000) });
        try { await writer.write(frame); } catch { frame.close(); } // the track was stopped meanwhile
      },
    };
  },
};

let ids = 0;

/** Asks the app for the phone's screen; rejects with its words when the person says no. `ended`: the app stopped it. */
export function openPhoneScreen(ended: () => void, port: ScreenPort = appPort): Promise<PhoneScreen> {
  const id = `screen-${Date.now().toString(36)}-${++ids}`;
  return new Promise((resolve, reject) => {
    let sink: ReturnType<ScreenPort['track']> | undefined;
    let picture: ImageBitmap | undefined;
    let still: ReturnType<typeof setInterval> | undefined;
    let wrote = 0;
    let open = true;
    const offs: Array<() => void> = [];
    const close = () => {
      open = false;
      for (const off of offs.splice(0)) off();
      clearInterval(still);
      picture?.close();
      picture = undefined;
    };
    const fail = (problem: unknown) => { close(); reject(new Error(typeof problem === 'string' && problem ? problem : 'The phone did not share its screen.')); };
    const write = async () => { wrote = Date.now(); if (picture) await sink?.write(picture); };
    const mine = (type: string, fn: (msg: Record<string, unknown>) => void) => offs.push(port.on(type, (msg) => { if (msg.id === id) fn(msg); }));
    mine('screen.started', () => {
      if (sink) return;
      sink = port.track();
      still = setInterval(() => { if (Date.now() - wrote >= STILL_MS) void write(); }, STILL_MS);
      resolve({ stream: sink.stream, picture: () => picture, stop: () => { if (open) { close(); port.send({ t: 'screen.stop', id }); } } });
      port.send({ t: 'screen.next', id });
    });
    mine('screen.frame', (msg) => {
      void port.decode(String(msg.data ?? '')).then(async (next) => {
        if (!open) { next.close(); return; }
        picture?.close();
        picture = next;
        await write();
      }).catch(() => undefined).finally(() => { if (open) port.send({ t: 'screen.next', id }); }); // a broken picture: the next one
    });
    mine('screen.failed', (msg) => fail(msg.problem));
    mine('screen.stopped', () => { if (!sink) fail(undefined); else { close(); ended(); } });
    if (!port.send({ t: 'screen.start', id })) fail(undefined);
  });
}
