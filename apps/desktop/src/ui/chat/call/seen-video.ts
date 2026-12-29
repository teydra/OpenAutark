// The other people's videos for an agent's eyes (tool call.look): this window receives them, so it tells its PC which there
// are (calls.videos, the whole list on every change) and, when an agent looks, draws the chosen ones into one picture
// (seen-layout.ts), each with its name above it. Nothing is drawn before that, and a stream is read only from an agent's
// first look until nobody in that call sees anyone. Whom an agent sees goes to those people over their connection
// (people-call.ts seenPeers), so each of them reads it on their own screen. This device's own share alone stays share-link.ts's.
// Run from the shell (watchSeen, once per app start).
// Owns: that list, the composed picture and the <video> elements it is read from. Never: who may look or who is chosen (the
// runtime), or a picture kept.

import { effect, untracked, type ReadonlySignal } from '@preact/signals';
import type { EventMap } from '../../../shared/api/events.ts';
import type { LiveCall } from '../../../shared/model/call.ts';
import { CALL_VIDEOS_MAX, type LookTile } from '../../../shared/model/call-share.ts';
import { liveInChat, liveStates } from '../../calls/call-live-store.ts';
import { rpc } from '../../lib/rpc.ts';
import { can, sessionConnection } from '../../lib/session.ts';
import { agentPictures } from './agent-pictures.ts';
import { canSharePhoneScreen } from './phone-screen.ts';
import { pictures, toggleShare, showing, shownNow, type Taken } from './call-view.ts';
import { peopleCalls, peopleVideo, seenPeers, type PersonVideo } from './people-call.ts';
import { SEEN_LABEL, seenLayout, voiceSize, type SeenTile } from './seen-layout.ts';
import { lastLook, requested } from './share-link.ts';

/** How long a video may take to bring its first picture: usually a tenth of a second, seconds on a PC at its limit (LOOK_WAIT_MS leaves room for more). */
const FIRST_PICTURE_MS = 4_000;

/** What this PC was told of a call's videos. `device`: the key calls.look names this window's device by. */
interface Told { conversationId: string; what: string; device?: string }
type Source = SeenTile & { image: CanvasImageSource };

const told = new Map<string, Told>();
const readers = new Map<MediaStream, HTMLVideoElement>();
let looking = 0;

function tell(callId: string, conversationId: string, videos: readonly PersonVideo[]): void {
  const list = videos.slice(0, CALL_VIDEOS_MAX).map(({ from, kind, name }) => ({ from, kind, ...(name ? { name: name.slice(0, 60) } : {}) }));
  const what = JSON.stringify(list);
  const before = told.get(callId);
  if (before?.what === what) return;
  const now: Told = { ...before, conversationId, what };
  told.set(callId, now);
  void rpc.call('calls.videos', { callId, videos: list }).then(({ device }) => { now.device = device; }, () => { now.what = ''; }); // told again with the next change, or once the link is back
}

/** The picture a person sends now, or undefined when none comes. */
function remote(callId: string, { from, kind, pictureAgent }: LookTile): PersonVideo | undefined {
  if (pictureAgent) {
    const picture = agentPictures.peek().find((one) => one.callId === callId && one.agentId === pictureAgent);
    return picture && { callId, personId: pictureAgent, kind: 'screen', stream: picture.stream, from: picture.peerId, name: picture.name };
  }
  const sources = peopleVideo.peek().filter((one) => one.callId === callId && one.from === from && (!kind || one.kind === kind));
  return sources.length === 1 ? sources[0] : undefined;
}

async function received(shown?: PersonVideo): Promise<Source | undefined> {
  if (!shown) return undefined;
  let video = readers.get(shown.stream);
  if (!video) {
    video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, srcObject: shown.stream });
    readers.set(shown.stream, video);
    void video.play().catch(() => undefined);
  }
  return await firstPicture(video) ? { image: video, width: video.videoWidth, height: video.videoHeight, kind: shown.kind } : undefined;
}

function firstPicture(video: HTMLVideoElement): Promise<boolean> {
  if (video.readyState >= 2) return Promise.resolve(true); // HAVE_CURRENT_DATA
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), FIRST_PICTURE_MS);
    video.addEventListener('loadeddata', () => { clearTimeout(timer); resolve(true); }, { once: true });
  });
}

/** What this device itself shows, as call-view.ts gives it: only the marked part when one is marked. */
async function own(conversationId: string, callId: string, share: ReturnType<typeof requested>): Promise<Source | undefined> {
  if (!share || !showing(share, callId)) return undefined;
  const shown = await shownNow(conversationId, showing, share);
  return shown ? { image: shown.canvas, width: shown.canvas.width, height: shown.canvas.height, kind: share.kind } : undefined;
}

/** Room for the check words of a picture that goes to the live voice, large enough to survive its shrinking. */
export const CHECK_STRIP = 64;

/** The tiles in one picture; one whose video does not come is left out, and `drawn` says which are in it. `into`: the live voice's canvas, with its check words above (voice-sight.ts); nothing is painted once `still` says the choice has changed. */
export async function composed(callId: string, conversationId: string, tiles: readonly LookTile[], into?: { canvas: HTMLCanvasElement; check: string; still(): boolean }): Promise<Taken | null> {
  const local = tiles.map((tile) => tile.from ? undefined : requested(tile.kind));
  const others = tiles.map((tile) => tile.from ? remote(callId, tile) : undefined);
  const sources = await Promise.all(tiles.map((tile, i) => tile.from ? received(others[i]) : own(conversationId, callId, local[i])));
  const drawn = sources.flatMap((source, index) => (source ? [{ ...source, index, name: tiles[index].name }] : []));
  if (!drawn.length || (into && !into.still())) return null;
  for (const { index } of drawn) {
    const tile = tiles[index], share = local[index];
    if (tile.from ? others[index]?.stream !== remote(callId, tile)?.stream
      : !share || share !== requested(tile.kind) || !showing(share, callId)) return null;
  }
  const layout = seenLayout(drawn);
  const top = into ? CHECK_STRIP : 0;
  const width = Math.max(layout.width, into ? 480 : 0);
  const height = layout.height + top;
  const size = into ? voiceSize({ width, height }) : { width, height };
  const canvas = Object.assign(into?.canvas ?? document.createElement('canvas'), size);
  const context = canvas.getContext('2d');
  if (!context) return null;
  if (into) context.scale(size.width / width, size.height / height);
  context.fillStyle = '#000';
  context.fillRect(0, 0, width, height);
  context.fillStyle = '#fff';
  context.textBaseline = 'middle';
  if (into) { context.font = `700 ${CHECK_STRIP - 20}px sans-serif`; context.fillText(into.check, 8, top / 2, width - 16); }
  context.font = `600 ${SEEN_LABEL - 8}px sans-serif`;
  drawn.forEach(({ image, name }, nth) => {
    const { picture, label } = layout.tiles[nth];
    context.drawImage(image, picture.x, top + picture.y, picture.width, picture.height);
    context.fillText(name, label.x + 6, top + label.y + label.height / 2, Math.max(1, label.width - 12));
  });
  return { canvas, drawn: drawn.map((one) => one.index) };
}

async function answer(ask: EventMap['calls.look'], tiles: readonly LookTile[]): Promise<void> {
  const mine = told.get(ask.callId);
  if (!mine?.device || mine.device !== ask.device) return;
  const local = tiles.map((tile) => tile.from ? undefined : requested(tile.kind));
  const others = tiles.map((tile) => tile.from ? remote(ask.callId, tile) : undefined);
  const link = sessionConnection();
  const valid = () => sessionConnection() === link && told.get(ask.callId)?.device === mine.device && tiles.every((tile, i) => {
    if (tile.from) return others[i]?.stream === remote(ask.callId, tile)?.stream;
    const share = local[i];
    return !!share && share === requested(tile.kind) && share.conversationId === mine.conversationId && showing(share, ask.callId);
  });
  if (!valid()) return;
  looking += 1;
  try {
    const frames = await pictures(ask.frames, async () => valid() ? composed(ask.callId, mine.conversationId, tiles) : null);
    if (!valid()) return;
    const sent = await rpc.call('calls.lookFrame', { requestId: ask.requestId, frames }).catch(() => undefined); // none too: the agent need not wait
    const kinds = local.flatMap((share, i) => share && frames.some((frame) => frame.drawn?.includes(i)) ? [share.kind] : []);
    if (sent?.taken && kinds.length && valid()) lastLook.value = { by: ask.by, at: Date.now(), kinds };
  } finally {
    looking -= 1;
    release();
  }
}

/** Lets go of every stream no agent needs any more. */
function release(): void {
  if (looking) return;
  const seen = new Set(liveStates.peek().filter((state) => state.shares?.some((share) => share.seenBy && share.via)).map((state) => state.callId));
  const needed = new Set(peopleVideo.peek().filter((one) => seen.has(one.callId)).map((one) => one.stream));
  for (const picture of agentPictures.peek()) if (liveStates.peek().some((state) => state.callId === picture.callId
    && state.voiceFocus?.tile?.pictureAgent === picture.agentId)) needed.add(picture.stream);
  for (const [stream, video] of readers) if (!needed.has(stream)) { video.srcObject = null; readers.delete(stream); }
}

/** Keeps the PC told of the videos in the calls this window talks in, answers looks at them and tells the people who are seen; returns the undo. */
export function watchSeen(calls: ReadonlySignal<readonly LiveCall[]>, talking: (conversationId: string) => boolean): () => void {
  const tellAll = () => {
    if (!can('calls.videos')) return;
    // only once the PC's live state of the call is here: the list hangs on it
    const now = peopleCalls(calls.value, talking).filter((call) => liveInChat(call.conversationId)?.callId === call.callId);
    const videos = peopleVideo.value;
    for (const callId of [...told.keys()]) if (!now.some((call) => call.callId === callId)) told.delete(callId);
    for (const { callId, conversationId } of now) tell(callId, conversationId, videos.filter((one) => one.callId === callId));
  };
  const offs = [
    effect(tellAll),
    rpc.onOpen(() => { for (const one of told.values()) one.what = ''; untracked(tellAll); }),
    rpc.on('calls.startPhoneScreen', ({ callId, device, revision }) => {
      const mine = told.get(callId);
      const state = liveStates.peek().find((one) => one.callId === callId);
      if (mine?.device === device && state?.voiceFocus?.revision === revision && state.media.holder.endsWith('/device:' + device)
          && canSharePhoneScreen() && !requested('screen')) void toggleShare(mine.conversationId, 'screen');
    }),
    rpc.on('calls.look', (ask) => { if (ask.tiles) void answer(ask, ask.tiles); }),
    effect(() => {
      // The peer notice names people, not sources. A second source must not overwrite the first one's watchers.
      const next = new Map<string, string[]>();
      for (const state of liveStates.value) for (const share of state.shares ?? []) {
        if (!share.person || !share.seenBy?.length) continue;
        const key = `${state.callId} ${share.device}`;
        next.set(key, [...new Set([...(next.get(key) ?? []), ...share.seenBy])]);
      }
      if (JSON.stringify([...next]) !== JSON.stringify([...seenPeers.peek()])) seenPeers.value = next;
    }),
    effect(() => { void liveStates.value; void peopleVideo.value; void agentPictures.value; release(); }),
  ];
  return () => { for (const off of offs) off(); told.clear(); };
}
