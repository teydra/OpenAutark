// What this device shows on a call – camera and screen together in meetings. Both are bound to one
// call; each ends with that call (hang-up, share-link.ts), with
// the person's Stop, or when the system ends the stream (the screen picker's Stop, a camera unplugged).
// The picture travels with the person's lines: when this chat's voice conversation sends a line, `shownWith` grabs the
// newest picture, and when it changed since the last one that went out (call-view-model.ts) – or a cut-out was marked –
// uploads it as a JPEG attachment of that line. The voice hears that a picture came with the line; the agent's work, which
// reads images, looks at it. A cut-out goes out once, then the whole picture again.
// An agent also sees it when it asks (call.look, in every voice): `lookFrames` takes the pictures then,
// with the same grab and the marked cut-out, which stays marked; with others' videos in one picture: seen-video.ts.
// Desktop: Electron grants camera and screen only right after armMedia (main/session-guards.ts picks the primary screen).
// The Android app: its screen comes from the app itself (phone-screen.ts); a phone's camera is the front or the back one.
// Owns: the share's stream, its signals and the pictures that go out. Never: decides a call or sends a line itself.

import { batch, computed, signal } from '@preact/signals';
import { LOOK_FRAME_CHARS, LOOK_FRAMES_MAX, type CallShareKind, type LookFrame } from '../../../shared/model/call-share.ts';
import type { Attachment } from '../../../shared/model/chat.ts';
import { armMedia, friendlyError, stopStream } from '../../blocks/ui/recorder.ts';
import { changeCamera, deviceTrack, followLook } from '../../camera/camera-picture.ts';
import { joinsDirectly } from '../../calls/calls-list-model.ts';
import { conversationMap } from '../../lib/store.ts';
import { liveStates } from '../../calls/call-live-store.ts';
import { chatTarget, checkChatTarget } from '../../lib/chat-target.ts';
import { pickedScope } from '../../lib/local-file-store.ts';
import { uploadFile } from '../../lib/files.ts';
import { negotiated, session, sessionConnection } from '../../lib/session.ts';
import { toastError } from '../../lib/toasts.ts';
import { chatUploadGuard, recordKey } from '../composer/record-take.ts';
import { choiceNow, rememberAudio } from './audio-devices.ts';
import { openChosenCamera } from './device-list.ts';
import { callLinkLost } from './call-link.ts';
import { liveCalls } from './call-notices.ts';
import { memberSeat } from './member-camera.ts';
import { changed, fingerprint, outSize, PRINT, sourceRect, type Cut } from './call-view-model.ts';
import { canSharePhoneScreen, openPhoneScreen, type PhoneScreen } from './phone-screen.ts';

interface Binding {
  conversationId: string; callId: string; chatRef: string; author: string; scope: string;
  /** A camera of a meeting held on another PC: sent to its people, never told to this PC; an agent sees it only by asking (runtime/calls/linked-look.ts). */
  seat?: NonNullable<ReturnType<typeof memberSeat>>;
}
/** `phone`: the phone app's own capture behind the stream. */
export interface Share extends Binding {
  kind: CallShareKind; stream: MediaStream; phone?: PhoneScreen;
}
/** Primary preview (always screen if shared). Only it has a cut-out and goes with a spoken line. */
export const callShare = signal<Share | null>(null);
const companion = signal<Share | null>(null);
export const callShares = computed(() => [callShare.value, companion.value].filter((one): one is Share => !!one));

/** Keep the screen first, without a momentary stop or a cut-out crossing to the other picture. */
function publish(shares: Share[]): void {
  const screen = shares.find((one) => one.kind === 'screen');
  const camera = shares.find((one) => one.kind === 'camera');
  const primary = screen ?? camera ?? null;
  batch(() => {
    if (callShare.peek() !== primary) { callCut.value = null; lastPrint = undefined; }
    callShare.value = primary;
    companion.value = screen && camera ? camera : null;
  });
}

/** The cut-out marked on the preview, sent with the next line. */
export const callCut = signal<Cut | null>(null);

let lastPrint: number[] | undefined;
const grabbers = new Map<MediaStream, HTMLVideoElement>();
/** The camera a phone shows: 'user' is the front one. */
let facing: 'user' | 'environment' = 'user';
/** A late capture after another tap or leave is closed, independently for each source. */
const opening = new Map<CallShareKind, Binding>();

/** During a refresh two calls can briefly have the same address. Neither one can inherit a stream. */
function runningCall(conversationId: string): Pick<Binding, 'callId' | 'seat'> | undefined {
  const local = liveStates.value.filter((one) => one.conversationId === conversationId && one.state === 'running');
  const calls = liveCalls.value.filter((one) => one.conversationId === conversationId && one.state === 'running');
  if (calls.length > 1 || local.length > 1) return undefined;
  if (local.length) {
    const callId = local[0].callId;
    return calls.some((one) => one.others || one.callId !== callId) ? undefined : { callId };
  }
  if (!calls[0]?.others) return undefined;
  const seat = memberSeat(conversationId, calls[0].callId);
  return seat ? { callId: seat.callId, seat } : undefined;
}

/** A short link break keeps the capture, never the right to announce it, take a picture or send it. */
export function shareState(binding: Binding): 'gone' | 'paused' | 'ready' {
  const { conversationId, callId, author, scope, chatRef } = binding;
  const who = session.value;
  const call = runningCall(conversationId);
  if (!who?.chatRefs || !callId || !author || !scope || !chatRef || pickedScope() !== scope
    || chatTarget(conversationId)?.chatRef !== chatRef || recordKey(conversationId) !== author
    || call?.callId !== callId || call.seat !== binding.seat) return 'gone';
  return callLinkLost.value || negotiated.value !== who ? 'paused' : 'ready';
}

/** Check the original share again after a wait, including a wait for somebody else's video. */
export function showing(share: Share, callId: string): boolean {
  return !share.seat && showingToPeople(share, callId);
}

/** A linked member sends directly to the meeting, without registering a share on the holder. */
export function showingToPeople(share: Share, callId: string): boolean {
  return share.callId === callId && callShares.peek().includes(share) && shareState(share) === 'ready';
}

/** Whether this page can show a camera or a screen at all. */
export function canShare(kind: CallShareKind): boolean {
  // a phone's screen comes from the Android app alone: a phone browser may name getDisplayMedia and still refuse it
  if (kind === 'screen' && typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) return canSharePhoneScreen();
  const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
  return kind === 'camera' ? typeof media?.getUserMedia === 'function' : typeof media?.getDisplayMedia === 'function';
}

/** Starts showing `kind` on `conversationId`'s call (from the tap); the same kind again stops it. */
export async function toggleShare(conversationId: string, kind: CallShareKind): Promise<void> {
  const shares = callShares.peek();
  if (shares.some((one) => one.conversationId === conversationId && one.kind === kind) || opening.get(kind)?.conversationId === conversationId) {
    stopShare(conversationId, kind);
    return;
  }
  const others = [...shares, ...opening.values()];
  if (others.length) {
    const chat = conversationMap.peek().get(conversationId);
    if (!chat?.members || !joinsDirectly(chat) || others.some((one) => one.conversationId !== conversationId || shareState(one) === 'gone')) stopShare();
  }
  await startShare(conversationId, kind);
}

/** The camera picked on this device (undefined: the standard one); one that is shown takes it at once. */
export async function pickCamera(id: string | undefined): Promise<void> {
  rememberAudio({ camera: id });
  const share = callShares.peek().find((one) => one.kind === 'camera');
  if (share) await changeShown(share);
}

/** Counts the changes of the shown camera: of two quick picks the later one holds. */
let cameraChanges = 0;
async function changeShown(share: Share): Promise<void> {
  const change = ++cameraChanges;
  const wanted = () => change === cameraChanges && callShares.peek().includes(share);
  try {
    let next: MediaStream;
    try { next = await askCamera(); } catch {
      if (!wanted()) return;
      deviceTrack(share.stream)?.stop(); // a phone opens one camera at a time
      next = await askCamera();
    }
    if (!wanted()) { stopStream(next); return; }
    changeCamera(share.stream, next);
    heed(share, next.getVideoTracks()[0]);
  } catch (error) {
    if (!wanted()) return;
    stopShare(share.conversationId, 'camera');
    toastError(new Error(friendlyError(error)), 'Camera not shared');
  }
}

/** A share ends with its device; a picked camera that is unplugged gives way to the standard one. */
function heed(share: Share, track: MediaStreamTrack | undefined): void {
  const device = track?.getSettings?.().deviceId;
  track?.addEventListener('ended', () => {
    if (!callShares.peek().includes(share)) return;
    if (share.kind === 'camera' && device && device === choiceNow().camera) void changeShown(share);
    else stopShare(share.conversationId, share.kind);
  });
}

/** A phone's other camera (front or back) in place of the one it shows. */
export async function flipCamera(conversationId: string): Promise<void> {
  const share = callShares.peek().find((one) => one.kind === 'camera');
  if (share?.conversationId !== conversationId || !showingToPeople(share, share.callId)) return;
  facing = (deviceTrack(share.stream)?.getSettings?.().facingMode ?? facing) === 'user' ? 'environment' : 'user';
  rememberAudio({ camera: undefined }); // Flip chooses by side
  stopShare(conversationId, 'camera'); // a phone opens one camera at a time
  await startShare(conversationId, 'camera');
}

function readyBinding(conversationId: string): Binding | undefined {
  const call = runningCall(conversationId), chatRef = chatTarget(conversationId)?.chatRef;
  const binding = { conversationId, ...(call ?? { callId: '' }), chatRef: chatRef ?? '', author: recordKey(conversationId), scope: pickedScope() };
  return shareState(binding) === 'ready' ? binding : undefined;
}

/** Join appears before a linked member's seat is confirmed. Never queue a tap for later capture. */
export function shareReady(conversationId: string): boolean {
  return !!readyBinding(conversationId);
}

async function startShare(conversationId: string, kind: CallShareKind): Promise<void> {
  const binding = readyBinding(conversationId);
  if (!binding) {
    toastError(new Error('Waiting for this call to reconnect.'), kind === 'camera' ? 'Camera not shared' : 'Screen not shared');
    return;
  }
  opening.set(kind, binding);
  try {
    const { stream, phone } = await openShare(kind);
    const track = deviceTrack(stream);
    if (opening.get(kind) !== binding || shareState(binding) !== 'ready' || track?.readyState === 'ended') {
      phone?.stop(); stopStream(stream); return;
    }
    const share = { kind, ...binding, stream, ...(phone ? { phone } : {}) };
    heed(share, track);
    publish([...callShares.peek(), share]);
  } catch (error) {
    if (opening.get(kind) !== binding) return;
    toastError(new Error(friendlyError(error)), kind === 'camera' ? 'Camera not shared' : 'Screen not shared');
  } finally {
    if (opening.get(kind) === binding) opening.delete(kind);
  }
}

async function openShare(kind: CallShareKind): Promise<Pick<Share, 'stream' | 'phone'>> {
  if (kind === 'screen' && canSharePhoneScreen()) {
    const phone: PhoneScreen = await openPhoneScreen(() => { if (callShare.peek()?.phone === phone) stopShare(undefined, 'screen'); });
    return { stream: phone.stream, phone };
  }
  if (kind === 'camera') return { stream: await openCamera() };
  await armMedia(['video']);
  return { stream: await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }) };
}

/** The camera a call shows, with the picture as set for it (ui/camera); also for a look at it before it is shown. */
export async function openCamera(): Promise<MediaStream> {
  return followLook(await askCamera());
}

/** The camera picked on this device; else, also while that one is not there, the front or back one. */
async function askCamera(): Promise<MediaStream> {
  await armMedia(['video']);
  return openChosenCamera(choiceNow().camera, { width: { ideal: 1280 }, height: { ideal: 720 } }, { facingMode: facing });
}

/** Hang-up stops both; a specific Stop also cancels only that source's pending picker. */
export function stopShare(conversationId?: string, kind?: CallShareKind): void {
  for (const [source, binding] of opening) {
    if ((!kind || kind === source) && (!conversationId || binding.conversationId === conversationId)) opening.delete(source);
  }
  const shares = callShares.peek();
  const stopped = shares.filter((one) => (!conversationId || one.conversationId === conversationId) && (!kind || one.kind === kind));
  if (!stopped.length) return;
  publish(shares.filter((one) => !stopped.includes(one)));
  for (const share of stopped) {
    const video = grabbers.get(share.stream);
    if (video) video.srcObject = null;
    grabbers.delete(share.stream);
    share.phone?.stop();
    stopStream(share.stream);
  }
}

/** The newest picture of the stream as a canvas (cut out when marked), or undefined before the first frame. */
async function grab(share: Share, cut?: Cut, may = showing): Promise<HTMLCanvasElement | undefined> {
  const source = share.phone ? share.phone.picture() : await playing(share.stream);
  if (!source || !may(share, share.callId)) return undefined;
  const { width, height } = 'videoWidth' in source ? { width: source.videoWidth, height: source.videoHeight } : source;
  if (!width || !height) return undefined;
  const { sx, sy, sw, sh } = sourceRect(width, height, cut);
  const size = outSize(sw, sh);
  const canvas = Object.assign(document.createElement('canvas'), size);
  canvas.getContext('2d')?.drawImage(source, sx, sy, sw, sh, 0, 0, size.width, size.height);
  return canvas;
}

/** The stream in a <video> of its own, playing. */
async function playing(stream: MediaStream): Promise<HTMLVideoElement> {
  const grabber = grabbers.get(stream) ?? Object.assign(document.createElement('video'), { muted: true, playsInline: true });
  grabbers.set(stream, grabber);
  if (grabber.srcObject !== stream) { grabber.srcObject = stream; await grabber.play().catch(() => undefined); }
  if (!grabber.videoWidth) await new Promise((resolve) => setTimeout(resolve, 300));
  return grabber;
}

function printOf(canvas: HTMLCanvasElement): number[] {
  const small = Object.assign(document.createElement('canvas'), { width: PRINT, height: PRINT });
  const context = small.getContext('2d', { willReadFrequently: true });
  if (!context) return [];
  context.drawImage(canvas, 0, 0, PRINT, PRINT);
  return fingerprint(context.getImageData(0, 0, PRINT, PRINT).data);
}

/**
 * The picture that goes with a line of `conversationId`'s call: none when nothing shows there or nothing changed. Refused when
 * another person is here by the time it would go or has gone: the line then goes without it (voice/conversation.ts).
 */
export async function shownWith(conversationId: string, chatRef?: string): Promise<Attachment[]> {
  const share = callShare.peek();
  if (!chatRef || !share || share.seat || share.conversationId !== conversationId || share.chatRef !== chatRef || !share.author) return [];
  const target = { conversationId, chatRef };
  const mine = chatUploadGuard(conversationId);
  const cut = callCut.peek() ?? undefined;
  const beforeCall = () => {
    if (recordKey(conversationId) !== share.author || pickedScope() !== share.scope) throw new Error('The active user changed. The picture was not sent.');
    if (callShare.peek() !== share || !showing(share, share.callId) || (callCut.peek() ?? undefined) !== cut) throw new Error('The shared picture changed.');
    mine();
    checkChatTarget(target);
  };
  beforeCall();
  const canvas = await grab(share, cut);
  beforeCall();
  if (!canvas) return [];
  const print = cut ? undefined : printOf(canvas);
  if (print && !changed(lastPrint, print)) return [];
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  beforeCall();
  if (!blob) return [];
  const name = cut ? 'Cut-out.jpg' : share.kind === 'camera' ? 'Camera.jpg' : 'Screen.jpg';
  const attachment = await uploadFile(blob, name, { ...target, beforeCall });
  beforeCall();
  if (cut) { callCut.value = null; lastPrint = undefined; } else lastPrint = print;
  return [attachment];
}

/** The picture as base64 JPEG that fits one answer (call-share.ts LOOK_FRAME_CHARS), rougher when it must be; else none. */
function jpegWithin(canvas: HTMLCanvasElement): string | undefined {
  for (const quality of [0.8, 0.5]) {
    const data = canvas.toDataURL('image/jpeg', quality).split(',')[1];
    if (data && data.length <= LOOK_FRAME_CHARS) return data;
  }
  return undefined;
}

/** One picture of a look before it is packed. */
export type Taken = { canvas: HTMLCanvasElement } & Pick<LookFrame, 'cut' | 'drawn'>;

/** `count` pictures for call.look, one a second; `take` gives undefined when there is none right now, null when none comes any more. */
export async function pictures(count: number, take: () => Promise<Taken | undefined | null>): Promise<LookFrame[]> {
  const frames: LookFrame[] = [];
  for (let nth = 0; nth < Math.min(count, LOOK_FRAMES_MAX); nth++) {
    if (nth) await new Promise((resolve) => setTimeout(resolve, 1_000));
    const taken = await take();
    if (taken === null) break;
    if (!taken) continue;
    const { canvas, ...more } = taken;
    const dataBase64 = jpegWithin(canvas);
    if (dataBase64) frames.push({ mime: 'image/jpeg', dataBase64, width: canvas.width, height: canvas.height, at: Date.now(), ...more });
  }
  return frames;
}

/** What this device shows on `conversationId`'s call right now, only the marked part when one is marked. */
export async function shownNow(conversationId: string, may = showing, share = callShare.peek()): Promise<Taken | undefined> {
  if (share?.conversationId !== conversationId || !may(share, share.callId)) return undefined;
  const cut = share === callShare.peek() ? callCut.peek() ?? undefined : undefined;
  const canvas = await grab(share, cut, may);
  return canvas && may(share, share.callId) ? { canvas, ...(cut ? { cut: true } : {}) } : undefined;
}

/** call.look's pictures of what shows on `conversationId`'s call: `count` of them, one a second, none once it stopped.
 *  `may`: showingToPeople for a member's share, when the PC holding the meeting asks for it. */
export async function lookFrames(conversationId: string, count: number, may = showing, share = callShare.peek()): Promise<LookFrame[]> {
  if (share?.conversationId !== conversationId) return [];
  const link = sessionConnection();
  const frames = await pictures(count, async () => (link === sessionConnection() && may(share, share.callId) ? shownNow(conversationId, may, share) : null));
  return link === sessionConnection() && shareState(share) === 'ready' ? frames : [];
}
