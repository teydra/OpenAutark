// Media capture for the `record` widget and the composer's RecordBar (chat/composer/RecordBar.tsx, F23): microphone,
// camera or screen → MediaRecorder → Blob; Einfach-Runde 29.11.2026: one recording path (lib/microphone.ts →
// shared/voice/wav.ts), WAV only, silence checked once – so a microphone take is not a MediaRecorder's but the app's one capture
// (pcm-recorder.ts: lib/microphone.ts's blocks as a 16 kHz mono WAV); MediaRecorder stays only for video and the screen.
// States: idle → preparing → ready (preview live) → recording → recorded (playback) → retake.
// Desktop arms the Electron media permission from the user gesture first; the PWA falls back
// to the OS recorder (<input capture>) when getUserMedia/MediaRecorder are missing or denied.
// F07: the camera/microphone comes from media-devices.ts (the remembered choice; a plugged-in
// camera is pre-selected and a live preview switches to it). While recording or holding an
// unsent take the widget holds the take guard (media-devices.ts heldTakes, read by For you).
// Each take recorded here (and a file picked in the PWA: a phone's OS recorder) is also kept in
// IndexedDB (pwa/takes.ts) under the widget's draft key until it is sent, retaken or discarded; a
// widget that unmounts mid-recording finishes the take there (kept-take.ts recordTake), so the next mount
// offers "Resume unsent recording" (a mount right after waits for that save: unsentTake). 24.12.2026: nothing else
// deletes one, a new take never starts over one that still waits (prepare, waits), and a take this device could not
// store says so (unkept; a toast when its widget already left). Live
// device changes and a call that begins or ends are handled only while a preview is open. A take counts from the recorder's
// 'start' event (Chromium fires it with the first written data, which can lag Record by a second
// or more while the encoder starts): until then the widget says "Starting…", not a running time.
// Owner 19.11.2026: `recordingLive` (every take recording now) counts as the page's voice live; stopRecordings is the
// Android app's End for them (boot/desktop.ts stopAllVoice).
// Owns: streams, the recorder, elapsed time, cleanup and the stored copy of the take, and which takes record now.
// Never: uploads (the widget does) or keeps devices open longer than needed (tracks stop after
// each take and on unmount).

import { useEffect, useRef, useState } from 'preact/hooks';
import { microphoneConstraints } from '../../../shared/voice/capture.ts';
import { deviceTrack, followLook, freeCamera, holdLook } from '../../camera/camera-picture.ts';
import { openMicrophone } from '../../lib/microphone.ts';
import { bridge, platform } from '../../lib/platform.ts';
import { iosStoreTextOnly } from '../../lib/store-text-only.ts';
import { dropTake as dropStored, newTake, saveTake, whyUnkept } from '../../pwa/takes.ts';
import type { StoredTake, TakeRef } from '../../pwa/takes.ts';
import { endUnsaved, leftMidTake, recordTake, unsentTake } from './kept-take.ts';
import { deviceConstraint, holdTake, releaseTake, rememberedDevice, takeBusy, useDeviceChoice } from './media-devices.ts';
import type { CaptureMode } from './media-devices.ts';
import { openMediaStream } from './media-stream.ts';
import { PcmRecorder } from './pcm-recorder.ts';
import type { TakeRecorder } from './pcm-recorder.ts';
import { onCallVoice, takePlain } from './take-microphone.ts';

export { endUnsaved, leftMidTake, recordingLive, recordTake, stopRecordings, unsentTake } from './kept-take.ts';
export type { RecorderLike } from './kept-take.ts';

export type RecordMode = 'audio' | 'video' | 'screen';
export type RecorderState = 'idle' | 'preparing' | 'ready' | 'recording' | 'recorded' | 'error';

export interface Take extends StoredTake {
  url: string;
}

// VP8 before VP9: Chromium's software VP9 encoder took 2–7 s (longer on a busy PC) to its first
// data – that long "Starting…" after Record – and far more CPU while recording; VP8 starts at once.
const VIDEO_TYPES = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm', 'video/mp4'];

function pickVideoType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return undefined;
  return VIDEO_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
}

/** True when this browser can record live; otherwise the widget offers the OS recorder. */
export function canRecordLive(mode: RecordMode): boolean {
  // The iPhone Store build's app denies the page the microphone (PageBridge.swift): a video comes from the camera app there.
  if (iosStoreTextOnly() || typeof navigator === 'undefined' || !navigator.mediaDevices) return false;
  if (mode === 'audio') return typeof AudioContext !== 'undefined' && typeof navigator.mediaDevices.getUserMedia === 'function'; // the app's capture, no MediaRecorder
  if (typeof MediaRecorder === 'undefined') return false;
  if (mode === 'screen') return platform === 'desktop' || typeof navigator.mediaDevices.getDisplayMedia === 'function';
  return typeof navigator.mediaDevices.getUserMedia === 'function';
}

export function friendlyError(error: unknown): string {
  const name = (error as { name?: string } | null)?.name;
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'Access was not allowed.';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'No suitable device found.';
  if (name === 'NotReadableError') return 'The device is in use by another app.';
  return error instanceof Error && error.message ? error.message : 'Recording is not available.';
}

/**
 * Electron only grants media to the window shortly after an explicit arm: from the click that
 * opens a stream, or for the one kind a live preview lists again when a device change finds the
 * names withheld (media-devices.ts). For 'screen' main's display-media handler picks the
 * primary screen while video is armed.
 */
export async function armMedia(kinds: CaptureMode[]): Promise<void> {
  try { await bridge?.armMedia?.(kinds); } catch { /* not on this host */ }
}

/**
 * The stream a take records. `plain`: how the microphone opens – beside a running call so that the call is heard too
 * (take-microphone.ts), else as ever; a caller that wants the voice alone passes false.
 */
export async function openStream(mode: RecordMode, camera: string, device: string | undefined, plain = takePlain(mode === 'audio')): Promise<MediaStream> {
  if (mode === 'audio') { // the app's one microphone (it arms the gate itself); a missing chosen device falls back to the default
    const audio = (value: MediaStreamConstraints) => openMicrophone(undefined, { plain, constraints: typeof value.audio === 'object' ? value.audio : undefined }).then((mic) => mic.stream);
    return openMediaStream(audio, { audio: deviceConstraint(device) });
  }
  await armMedia(['audio', 'video']);
  const open = (constraints: MediaStreamConstraints) => openMediaStream((value) => navigator.mediaDevices.getUserMedia(value), constraints);
  if (mode === 'video') {
    // A chosen camera wins over the block's front/back hint; the microphone is the one chosen for audio.
    const facingMode = camera === 'back' ? 'environment' : camera === 'front' ? 'user' : undefined;
    const pick = device ? deviceConstraint(device) : facingMode ? { facingMode } : {};
    const mic = rememberedDevice('audio');
    return open({ audio: plain ? microphoneConstraints(plain, deviceConstraint(mic)) : mic ? deviceConstraint(mic) : true, video: { ...pick, width: { ideal: 1280 }, height: { ideal: 720 } } }).then(followLook);
  }
  // Not the preload's capture.screen(): a PNG screenshot (shared/api/desktop.ts) cannot feed a recorder.
  return navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
}

export function stopStream(stream: MediaStream | null): void {
  if (stream) freeCamera(stream);
  stream?.getTracks().forEach((track) => track.stop());
}

/**
 * What `opening` brings, if it is still `wanted` by then. A permission prompt can stay open while the person leaves or
 * cancels: what it opens after that is closed at once (undefined), so no microphone or camera stays on.
 */
export async function openIfWanted<T>(opening: Promise<T>, wanted: () => boolean, close: (opened: T) => void): Promise<T | undefined> {
  const opened = await opening;
  if (wanted()) return opened;
  close(opened);
  return undefined;
}

/** Reads a recorded/picked file's duration (seconds) from its metadata. */
function mediaDuration(url: string, kind: 'audio' | 'video'): Promise<number> {
  return new Promise((resolve) => {
    const el = document.createElement(kind);
    el.preload = 'metadata';
    const done = (value: number) => { el.removeAttribute('src'); el.load(); resolve(Number.isFinite(value) ? value : 0); };
    el.onloadedmetadata = () => done(el.duration);
    el.onerror = () => done(0);
    el.src = url;
  });
}

// ------------------------------------------------------------------ the hook

interface Live {
  stream: MediaStream | null;
  recorder: TakeRecorder | null;
  take: Take | null;
  /** Retake leaves the old copy recoverable until a new recording commits. */
  replaces?: TakeRef;
  timer: ReturnType<typeof setInterval> | null;
  gone: boolean;
  state: RecorderState;
  /** How the open preview's microphone was opened (takePlain). */
  plain: ReturnType<typeof takePlain>;
  /** recordTake's promise for the take in progress. */
  stored: Promise<string | null> | null;
}

/** A take's address goes one task later: a player that only just got it has begun to load it by then (revoked before
 *  that, the load fails and Chromium logs "Failed to load resource"). */
function freeTake(take: Take): void { setTimeout(() => URL.revokeObjectURL(take.url), 0); }

export function useRecorder(mode: RecordMode, options: { camera?: string; maxSeconds?: number; draftKey?: string }) {
  const key = options.draftKey;
  const camera = options.camera ?? 'any';
  const [state, setState] = useState<RecorderState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [elapsed, setElapsed] = useState(0);
  /** The recorder really records (see recordTake); false while 'recording' waits for its start. */
  const [started, setStarted] = useState(false);
  const [take, setTake] = useState<Take | null>(null);
  const [resumable, setResumable] = useState<StoredTake | null>(null);
  /** Why this device could not store the take it holds (it waits in memory), in words for the person. */
  const [unkept, setUnkept] = useState<string | null>(null);
  /** The look for an unsent take under the key, until it answered: whether there is one. */
  const looking = useRef<Promise<boolean> | null>(null);
  const [facing, setFacing] = useState<string | undefined>(undefined);
  const live = useRef<Live>({ stream: null, recorder: null, take: null, timer: null, gone: false, state: 'idle', plain: false, stored: null });
  const holder = useRef({}).current;

  const devices = useDeviceChoice(mode === 'screen' ? null : mode, {
    remembered: mode === 'audio' || camera === 'any',
    arm: armMedia,
    // A camera plugged in (or the chosen one unplugged) while the preview is live: switch to it.
    onSwitch: () => { if (live.current.state === 'ready') void prepare(); },
  });

  const moveTo = (next: RecorderState) => { live.current.state = next; setState(next); };
  const clearTimer = () => { if (live.current.timer) { clearInterval(live.current.timer); live.current.timer = null; } };
  /** The stream closes; device changes wait for the next preview. */
  const release = () => {
    clearTimer();
    devices.chooser?.pause();
    stopStream(live.current.stream);
    live.current.stream = null;
    setStream(null);
  };
  /** Only Send and Discard remove the stored copy outright. A retake replaces it in saveTake. */
  const clearTake = (retaking = false) => {
    const current = live.current.take;
    live.current.replaces = retaking && current ? { id: current.id, at: current.at } : undefined;
    if (current) {
      freeTake(current);
      if (key && !retaking) void dropStored(key, current);
    }
    live.current.take = null;
    setTake(null);
    setUnkept(null);
  };
  /** `stored`: settles once the device stored the take, or could not (then the person is told). */
  const keepTake = (next: Take, stored?: Promise<unknown> | null) => {
    live.current.replaces = undefined;
    live.current.take = next; setTake(next); setResumable(null); setError(null); moveTo('recorded');
    if (key) void Promise.resolve(stored).then(() => { if (!live.current.gone && live.current.take === next) setUnkept(whyUnkept(key, next)); });
  };

  // Everything is released when the widget goes away (navigation, answered, collapsed). A take
  // in progress is finished: its onstop keeps it in IndexedDB for "Resume unsent recording".
  useEffect(() => () => {
    const current = live.current;
    current.gone = true; // a permission prompt still open resolves after this: prepare() stops that stream
    clearTimer();
    // Stop makes the recorder inactive before its last data and stop events arrive.
    if (current.recorder && key && current.stored) leftMidTake(key, current.stored);
    if (current.recorder && current.recorder.state !== 'inactive') current.recorder.stop();
    stopStream(current.stream);
    if (current.take) freeTake(current.take);
  }, []);

  // An unsent take from an earlier visit (navigation, reload, restart).
  useEffect(() => {
    if (!key) return;
    let current = true;
    const look = unsentTake(key).then((stored) => {
      if (looking.current === look) looking.current = null;
      if (!current || !stored || live.current.state !== 'idle' || live.current.take) return false;
      setResumable(stored);
      return true;
    });
    looking.current = look;
    return () => { current = false; };
  }, [key]);

  /** Whether an unsent take waits here (just found: it is offered now). Asked before anything new is recorded or picked. */
  const waits = async (): Promise<boolean> => (looking.current ? await looking.current : false);

  /** Drops what this widget holds without keeping it: the take with its stored copy, or a take in progress. */
  const discard = (): void => {
    if (live.current.recorder) endUnsaved(live.current.recorder);
    live.current.recorder = null;
    clearTake();
    release();
    setResumable(null);
    setError(null);
    moveTo('idle');
  };

  const busy = takeBusy(state, take !== null);
  useEffect(() => {
    if (!key || !busy) return;
    holdTake(key, holder, discard);
    return () => releaseTake(key, holder);
  }, [key, busy]);

  const prepare = async (): Promise<void> => {
    if (looking.current && (await looking.current || live.current.gone)) return; // the take that waits is offered first
    setError(null);
    moveTo('preparing');
    release(); // never two open devices (a device switch reopens the preview)
    try {
      const plain = live.current.plain = takePlain(mode === 'audio');
      const next = await openIfWanted(openStream(mode, camera, devices.chooser?.wanted(), plain), () => !live.current.gone, stopStream);
      if (!next) return;
      stopStream(live.current.stream);
      live.current.stream = next;
      setStream(next);
      // Screen sharing can be ended from the browser/OS bar: treat it like Stop.
      deviceTrack(next)?.addEventListener('ended', () => { if (live.current.recorder?.state === 'recording') live.current.recorder.stop(); });
      const settings = (mode === 'audio' ? next.getAudioTracks() : next.getVideoTracks())[0]?.getSettings?.();
      setFacing(settings?.facingMode);
      void devices.chooser?.refresh(settings?.deviceId); // access is allowed now: device names are readable
      moveTo('ready');
      followCall.current(); // a call that began or ended while the devices opened
    } catch (err) {
      if (live.current.gone) return;
      setError(friendlyError(err));
      moveTo('error');
    }
  };

  /** A call began or ended under the open preview: it opens again as a take started now would. A shared screen has no microphone. */
  const followCall = useRef(() => {});
  followCall.current = () => { if (mode !== 'screen' && live.current.state === 'ready' && live.current.plain !== takePlain(mode === 'audio')) void prepare(); };
  useEffect(() => onCallVoice(() => followCall.current()), []);

  /** The person picked another camera or microphone: remembered, and a live preview follows. */
  const chooseDevice = (id: string): void => {
    devices.chooser?.choose(id);
    if (live.current.state === 'ready') void prepare();
  };

  const start = (): void => {
    const current = live.current.stream;
    if (!current) return;
    const kind = mode === 'audio' ? 'audio' : 'video';
    const mimeType = mode === 'audio' ? 'audio/wav' : pickVideoType();
    holdLook(current);
    let recorder: TakeRecorder;
    try {
      recorder = mode === 'audio' ? new PcmRecorder(current) : new MediaRecorder(current, mimeType ? { mimeType } : undefined);
    } catch (err) {
      setError(friendlyError(err));
      moveTo('error');
      release();
      return;
    }
    let startedAt: number | null = null; // the time and maxSeconds count once the recorder records
    devices.chooser?.pause(); // no device switch mid-take
    const stored = recordTake(recorder, {
      key, replaces: live.current.replaces, type: mimeType || `${kind}/webm`, // an audio take is always audio/wav (pcm-recorder.ts)
      onStart: () => {
        startedAt = Date.now();
        if (!live.current.gone) setStarted(true);
      },
      onEnd: (recorded) => {
        clearTimer();
        live.current.recorder = null;
        if (live.current.gone) return; // left mid-recording: stored for "Resume unsent recording"
        release();
        if (!recorded.blob.size) { setError('Nothing was recorded.'); moveTo('error'); return; }
        keepTake({ ...recorded, url: URL.createObjectURL(recorded.blob) }, stored);
      },
    });
    live.current.stored = stored;
    live.current.recorder = recorder;
    recorder.start(1000);
    setElapsed(0);
    setStarted(false);
    moveTo('recording');
    live.current.timer = setInterval(() => {
      if (startedAt === null) return; // "Starting…"
      const seconds = (Date.now() - startedAt) / 1000;
      setElapsed(seconds);
      if (options.maxSeconds && seconds >= options.maxSeconds && recorder.state === 'recording') recorder.stop();
    }, 500);
  };

  const stop = (): void => {
    const recorder = live.current.recorder;
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  };

  /** Back to a fresh preview. Cancelling or failing to open the camera must not erase the last recording. */
  const retake = async (): Promise<void> => {
    clearTake(true);
    await prepare();
  };

  /**
   * A phone's camera app may keep its file nowhere else. A file picked on the PC stays on disk, but if it
   * replaces a recording (here or in another bar), store it too. Never discard the original to make room.
   */
  const takeFile = async (file: File, replaces?: TakeRef): Promise<void> => {
    if (!file.size) { setError('Nothing was recorded.'); if (!live.current.take) moveTo('error'); return; }
    const previous = replaces ?? live.current.take ?? live.current.replaces;
    clearTake(true);
    release();
    const url = URL.createObjectURL(file);
    const seconds = file.type.startsWith('audio/') || file.type.startsWith('video/') ? await mediaDuration(url, file.type.startsWith('audio/') ? 'audio' : 'video') : 0;
    const next = newTake(file, file.type || 'application/octet-stream', seconds);
    const stored = key && (platform !== 'desktop' || previous) ? saveTake(key, next, previous) : null;
    if (live.current.gone) {
      URL.revokeObjectURL(url);
      if (key && stored) leftMidTake(key, stored);
      return;
    }
    keepTake({ ...next, url }, stored);
  };

  /** "Resume unsent recording": the stored take becomes the take again (playback, Send, Retake). */
  const resume = (): void => {
    if (!resumable) return;
    release();
    keepTake({ ...resumable, url: URL.createObjectURL(resumable.blob) });
  };

  /** "Discard" next to Resume: the stored take goes. */
  const forget = (): void => { setResumable(null); if (key && resumable) void dropStored(key, resumable); };

  /** After Send or Cancel: back to idle; a take (sent) leaves the store too. */
  const reset = (): void => {
    clearTake();
    release();
    setError(null);
    moveTo('idle');
  };

  return { state, error, stream, elapsed, started, take, facing, devices: devices.choice, resumable, unkept, chooseDevice, waits, prepare, start, stop, retake, takeFile, resume, forget, reset, discard };
}
