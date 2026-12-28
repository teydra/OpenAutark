// The live voice's eye (22.12.2026): its connection offers one H.264 video line, and while an agent sees someone in the call
// (call.look; the live state's seenBy) this window draws the same videos into one picture (seen-video.ts) twice a second and
// sends it there. No choice: nothing is drawn and no frame leaves. Two random words stand at the picture's top edge; the PC
// gets them, the voice does not, so only a voice that sees can say them (runtime/calls/live/voice-sight.ts). Only on the
// person's ChatGPT plan (VOICE_VIDEO_ENGINE). A renewed connection brings a new line, and the picture goes on there.
// Owns: that line, its picture and when it runs. Never: who is chosen, or the connection itself (media-leg.ts).

import { effect, untracked } from '@preact/signals';
import { VOICE_VIDEO_ENGINE, type LookTile } from '../../../shared/model/call-share.ts';
import { liveStates } from '../../calls/call-live-store.ts';
import type { rpc } from '../../lib/rpc.ts';
import { callShares } from './call-view.ts';
import type { LegPeer } from './leg-peer.ts';
import { peopleVideo } from './people-call.ts';
import { composed } from './seen-video.ts';
import { shareSeenBy } from './share-link.ts';

/** A picture this often: a voice samples a few frames, and a screen changes slowly. */
const DRAW_MS = 500;
/** A full picture (keyframe) every so many: whoever starts to read the line late has one soon. */
const KEY_EVERY = 6;
const BITRATE = 2_500_000;

const WORDS = ['anchor', 'basket', 'candle', 'dolphin', 'engine', 'feather', 'garden', 'hammer', 'island', 'jacket', 'kettle', 'ladder', 'marble', 'needle', 'orange', 'pepper', 'quarry', 'ribbon', 'saddle', 'tunnel', 'velvet', 'walnut', 'yellow', 'zebra', 'bridge', 'copper', 'desert', 'forest', 'glacier', 'harbor', 'lantern', 'magnet'];
const word = (): string => WORDS[crypto.getRandomValues(new Uint32Array(1))[0] % WORDS.length];

/** The provider takes the line's video. */
export function takesVideo(answer: string): boolean {
  const video = answer.split(/\r?\nm=/).find((part) => part.startsWith('video '));
  return !!video && !video.startsWith('video 0 ') && /^a=(recvonly|sendrecv)\s*$/m.test(video);
}

/** What goes to the voice of this call now: every video here that an agent in it sees. */
function chosen(callId: string): { conversationId: string; tiles: LookTile[] } {
  const state = liveStates.value.find((one) => one.callId === callId);
  const conversationId = state?.conversationId ?? '';
  if (state?.voice?.engine !== VOICE_VIDEO_ENGINE) return { conversationId, tiles: [] };
  const own = callShares.value.filter((one) => one.callId === callId && one.conversationId === conversationId && shareSeenBy.value[one.kind]?.length);
  const here = peopleVideo.value.filter((one) => one.callId === callId);
  return { conversationId, tiles: [
    ...own.map(({ kind }) => ({ name: kind, kind })),
    ...(state.shares ?? []).filter((share) => share.seenBy?.length && share.person && here.some((one) => one.from === share.device && one.kind === share.kind))
      .map((share) => ({ from: share.device, kind: share.kind, name: `${share.name} · ${share.kind}` })),
  ] };
}

export class VoiceSight {
  private readonly callId: string;
  private readonly call: typeof rpc.call;
  private sender: RTCRtpSender | undefined;
  private off: (() => void) | undefined;
  private canvas: HTMLCanvasElement | undefined;
  private track: MediaStreamTrack | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private conversationId = '';
  private tiles: readonly LookTile[] = [];
  private check = '';
  private told = '';
  private drawing = false;
  private drawnTimes = 0;

  constructor(callId: string, call: typeof rpc.call) {
    this.callId = callId;
    this.call = call;
  }

  /** The video line, added before the connection offers; undefined: this device cannot send H.264, and the voice gets sound only. */
  line(pc: LegPeer): RTCRtpSender | undefined {
    const codecs = typeof RTCRtpSender === 'undefined' ? [] : RTCRtpSender.getCapabilities?.('video')?.codecs ?? [];
    const h264 = codecs.filter((codec) => /h264/i.test(codec.mimeType));
    if (!h264.length || !pc.addTransceiver) return undefined;
    try {
      const line = pc.addTransceiver('video', { direction: 'sendonly', sendEncodings: [{ maxBitrate: BITRATE, maxFramerate: 5 }] });
      line.setCodecPreferences?.([...h264, ...codecs.filter((codec) => /rtx/i.test(codec.mimeType))]);
      return line.sender;
    } catch { return undefined; }
  }

  /** The connection stands with this line: from now on the chosen videos go out on it. */
  use(sender: RTCRtpSender | undefined, answer: string): void {
    this.sender = sender && takesVideo(answer) ? sender : undefined;
    if (!this.sender) { this.stop(); return; }
    if (this.track) void this.sender.replaceTrack(this.track).catch(() => undefined);
    this.off ??= effect(() => { const now = chosen(this.callId); untracked(() => this.follow(now.conversationId, now.tiles)); });
  }

  close(): void {
    this.off?.();
    this.off = undefined;
    this.stop();
    this.sender = undefined;
  }

  private follow(conversationId: string, tiles: readonly LookTile[]): void {
    if (JSON.stringify(tiles) === JSON.stringify(this.tiles)) return;
    if (!tiles.length) { this.stop(); return; }
    this.conversationId = conversationId;
    this.tiles = tiles;
    this.check = `${word()} ${word()}`;
    this.timer ??= setInterval(() => { void this.draw(); }, DRAW_MS);
    void this.draw();
  }

  private async draw(): Promise<void> {
    if (this.drawing) return;
    this.drawing = true;
    const { check, tiles } = this;
    try {
      this.canvas ??= document.createElement('canvas');
      const taken = await composed(this.callId, this.conversationId, tiles, { canvas: this.canvas, check, still: () => this.tiles === tiles });
      const { sender, canvas } = this;
      if (!taken || !sender || !canvas || !this.tiles.length) return;
      if (!this.track) {
        const [track] = canvas.captureStream().getVideoTracks();
        track.contentHint = 'detail'; // text stays sharp, the rate gives way
        this.track = track;
        await sender.replaceTrack(track);
      }
      if (++this.drawnTimes % KEY_EVERY === 0) keyframe(sender);
      if (this.told === check || this.check !== check) return;
      this.told = check;
      await this.call('calls.voiceVideo', { callId: this.callId, videos: taken.drawn?.length ?? tiles.length, check, width: canvas.width, height: canvas.height });
    } catch { /* the next picture tries again; the agent looks in any case */ } finally { this.drawing = false; }
  }

  /** No video goes out any more; the PC hears what had left. */
  private stop(): void {
    clearInterval(this.timer);
    const { sender, track, told } = this;
    this.timer = undefined;
    this.track = undefined;
    this.canvas = undefined;
    this.tiles = [];
    this.told = '';
    this.drawnTimes = 0;
    if (!track) return;
    void (async () => {
      const counted = sender && left(sender).catch(() => undefined); // asked first, but the line does not wait for it
      await sender?.replaceTrack(null).catch(() => undefined);
      track.stop();
      const sent = await counted;
      if (told) await this.call('calls.voiceVideo', { callId: this.callId, videos: 0, ...(sent ? { sent } : {}) });
    })().catch(() => undefined);
  }
}

function keyframe(sender: RTCRtpSender): void {
  const now = sender.getParameters();
  const options = { encodingOptions: now.encodings.map(() => ({ keyFrame: true })) };
  void (sender.setParameters as (parameters: RTCRtpSendParameters, options: object) => Promise<void>).call(sender, now, options).catch(() => undefined);
}

/** What left on the line so far. */
async function left(sender: RTCRtpSender): Promise<{ frames: number; keyframes: number; kB: number; codec: string } | undefined> {
  const all = [...(await sender.getStats() as unknown as Map<string, Record<string, unknown>>).values()];
  const out = all.find((one) => one['type'] === 'outbound-rtp');
  if (!out) return undefined;
  const codec = all.find((one) => one['id'] === out['codecId']);
  return { frames: Number(out['framesSent'] ?? 0), keyframes: Number(out['keyFramesEncoded'] ?? 0), kB: Math.round(Number(out['bytesSent'] ?? 0) / 1024), codec: `${String(codec?.['mimeType'] ?? '')} ${String(codec?.['sdpFmtpLine'] ?? '')}`.trim().slice(0, 120) };
}
