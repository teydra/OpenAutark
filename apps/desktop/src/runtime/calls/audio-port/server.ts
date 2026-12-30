// The Audio Port – ws://127.0.0.1:<port>/calls/audio, for other apps on this PC to speak into a call and hear it. Loopback
// only, with the port's token (Authorization: Bearer, or ?token=). A client attaches with a chat (a new call, the port as its
// media leg) or a running call, sends binary PCM16 LE mono 24 kHz and gets the call's audio back, plus JSON state frames.
// WebRTC engines go through rtc-leg.ts, else a socket engine through realtime sessions (device 'audio-port').
// `source`: only a written-out 'person' counts as the person's voice (unnamed: app:port); app:/caller: audio is data and needs
// a WebRTC engine, since socket engines take every leg for the person. A client that is an agent (?agent=&proof=) is never
// the person; a false proof: 403.
// Owns: the port's socket, its checks and one link per client. Never: a token in a log or a frame, a non-loopback client.

import { createServer, type IncomingMessage, type Server } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket } from 'ws';
import { WorkforceError } from '../../../shared/errors.ts';
import { AUDIO_PORT_FRAME_BYTES, AUDIO_PORT_RATE, LAST_WORDS_MS, type AudioPortClientFrame, type AudioPortServerFrame, type AudioSource } from '../../../shared/model/call-live.ts';
import { AUDIO_PORT_LEG, type CallDevice, type RealtimeOut } from '../../../shared/model/call.ts';
import { ownChats } from '../../chat/own-pair.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { validProof } from '../../security/agent-proof.ts';
import type { CallLog } from '../call-log.ts';
import { personSource } from '../../../shared/model/call-live.ts';
import type { RealtimeCalls } from '../realtime/session.ts';
import { TRANSPORT, autoEngine, type EngineCandidate } from '../voice/engine-choice.ts';
import type { VoiceCalls } from '../voice/voice-calls.ts';
import { clientFrame, Framer } from './frames.ts';
import { RuntimeLeg } from './rtc-leg.ts';

export const AUDIO_PORT_PATH = '/calls/audio';
export const AUDIO_PORT_DEVICE: CallDevice = { key: AUDIO_PORT_LEG, name: 'Audio Port' };
const MAX_BINARY = 64 * 1024;
const SOCKET_CHUNK = 4_800; // 100 ms for the realtime session's send

/** The part of the runtime leg a link uses (a fake in tests). */
export interface PortLeg { offer(): Promise<string>; answer(sdp: string): Promise<void>; send(pcm: Uint8Array): void; setMuted(on: boolean): void; setOutputCut(on: boolean): void; close(): void }

export interface AudioPortDeps {
  services: () => RuntimeServices;
  log: CallLog;
  realtime: RealtimeCalls;
  voice: () => VoiceCalls | undefined;
  /** The port's current token. */
  token: () => Promise<string>;
  leg?: (onAudio: (pcm: Uint8Array) => void, onClosed: (why: string) => void) => PortLeg;
  /** Only the in-process link of an app call's own sound (app/talk.ts): it may open the call of that private meeting, under the caller's name. */
  phoneAudio?: { name: string };
}

/** What a link needs of its socket (a WebSocket, or the in-process pair of app/talk.ts). */
export interface PortSocket {
  readonly readyState: number;
  on(event: 'message', listener: (data: unknown, binary: boolean) => void): unknown;
  on(event: 'close' | 'error', listener: () => void): unknown;
  send(data: string): void;
  send(data: Uint8Array, options: { binary: boolean }): void;
  close(code?: number): void;
}

const loopback = (address: string | undefined) => address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';

/** The token a request carries (header first, else the query). */
export function requestToken(request: Pick<IncomingMessage, 'headers' | 'url'>): string {
  const header = request.headers.authorization;
  if (typeof header === 'string' && /^Bearer\s+/i.test(header)) return header.replace(/^Bearer\s+/i, '').trim();
  try { return new URL(request.url ?? '/', 'http://127.0.0.1').searchParams.get('token') ?? ''; } catch { return ''; }
}

const same = (a: string, b: string) => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && x.length > 0 && timingSafeEqual(x, y); };

export class AudioPortServer {
  private readonly deps: AudioPortDeps;
  private server: Server | null = null;
  private readonly wss = new WebSocketServer({ noServer: true, maxPayload: MAX_BINARY });
  private readonly links = new Set<PortLink>();
  port = 0;

  constructor(deps: AudioPortDeps) { this.deps = deps; }

  /** Listens on 127.0.0.1 only; `port` 0: a free one. Resolves with the port. */
  listen(port = 0): Promise<number> {
    const server = createServer((_request, response) => { response.writeHead(426, { 'Content-Type': 'text/plain' }).end('The Audio Port speaks WebSocket at /calls/audio.'); });
    server.on('upgrade', (request, socket, head) => { void this.upgrade(request, socket, head); });
    this.server = server;
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => { server.off('error', reject); this.port = (server.address() as { port: number }).port; resolve(this.port); });
    });
  }

  get url(): string { return `ws://127.0.0.1:${this.port}${AUDIO_PORT_PATH}`; }

  private async upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    const refuse = (status: number, text: string) => { try { socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); } catch { /* gone */ } };
    if (!loopback(request.socket.remoteAddress)) { refuse(403, 'Forbidden'); return; }
    let url: URL;
    try { url = new URL(request.url ?? '/', 'http://127.0.0.1'); } catch { refuse(404, 'Not Found'); return; }
    if (url.pathname !== AUDIO_PORT_PATH) { refuse(404, 'Not Found'); return; }
    let token = '';
    try { token = await this.deps.token(); } catch { token = ''; }
    if (!same(requestToken(request), token)) { refuse(401, 'Unauthorized'); return; }
    const agentId = url.searchParams.get('agent') ?? undefined;
    if (agentId !== undefined && !validProof(agentId, url.searchParams.get('proof'))) { refuse(403, 'Forbidden'); return; }
    this.wss.handleUpgrade(request, socket, head, (ws) => {
      const link = new PortLink(ws, this.deps, () => this.links.delete(link), agentId);
      this.links.add(link);
    });
  }

  close(): void {
    for (const link of [...this.links]) link.close('The Audio Port closed.');
    this.links.clear();
    this.wss.close();
    this.server?.close();
    this.server = null;
  }
}

/**
 * Why the Audio Port finds no live voice. F3 (hand check 07.12.2026): a plan login that is set up but busy says so ("2 calls
 * already run on this login") – never the advice to switch on what is already on. Otherwise the two live voices' own lines,
 * as the voice menu shows them (engine-choice.ts): each offer's label and why.
 */
export function noPortVoice(candidates: EngineCandidate[]): string {
  const busy = candidates.find((candidate) => candidate.offer.id === 'codex-live' && candidate.account && !candidate.offer.available && candidate.offer.why);
  if (busy) return `No live voice is free for the Audio Port: ${busy.offer.label} – ${busy.offer.why}. End one of those calls and try again.`;
  const why = candidates.filter((candidate) => (candidate.offer.id === 'codex-live' || candidate.offer.id === 'gpt-live') && candidate.offer.why)
    .map((candidate) => `${candidate.offer.label} – ${candidate.offer.why}`);
  return `The Audio Port needs a live voice: ${why.join('; ')}.`;
}

/** The port's connection logic for a caller inside this process (no server, no token). */
export function portLink(socket: PortSocket, deps: Omit<AudioPortDeps, 'token'>, gone: () => void): { close(reason?: string): void } {
  return new PortLink(socket, { ...deps, token: async () => '' }, gone);
}

/** One client of the port: its attach, its call's audio both ways and its state frames. */
class PortLink {
  private readonly ws: PortSocket;
  private readonly deps: AudioPortDeps;
  private readonly gone: () => void;
  /** The agent that attached (proven at the upgrade); undefined: a client holding only the port's token. */
  private readonly agentId: string | undefined;
  private readonly abort = new AbortController();
  private readonly framer = new Framer();
  private callId: string | null = null;
  private leg: PortLeg | null = null;
  private realtimeId: string | null = null;
  private source: AudioSource = 'app:port';
  private muted = false;
  private attaching = false;
  private renewing = false;
  /** A stop cut the voice's audio (a renewed leg starts cut too). */
  private cutOn = false;
  private closed = false;
  private off: Array<() => void> = [];

  constructor(ws: PortSocket, deps: AudioPortDeps, gone: () => void, agentId?: string) {
    this.ws = ws;
    this.agentId = agentId;
    this.deps = deps;
    this.gone = gone;
    ws.on('message', (data, binary) => {
      if (binary) this.audio(data as Buffer);
      else void this.control(String(data));
    });
    ws.on('close', () => this.close());
    ws.on('error', () => this.close());
  }

  private send(frame: AudioPortServerFrame): void {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify(frame));
  }

  private out(pcm: Uint8Array): void {
    if (this.ws.readyState !== 1) return;
    for (const frame of this.framer.push(pcm)) this.ws.send(frame, { binary: true });
  }

  private audio(data: Buffer): void {
    if (!this.callId || this.closed || data.byteLength % 2) return;
    if (this.muted) return;
    if (this.leg) { this.leg.send(new Uint8Array(data)); return; }
    if (this.realtimeId) {
      for (let at = 0; at < data.byteLength; at += SOCKET_CHUNK) {
        try { this.deps.realtime.send(this.realtimeId, AUDIO_PORT_DEVICE.key, data.subarray(at, at + SOCKET_CHUNK).toString('base64')); } catch { /* the session ended: its pull says why */ }
      }
    }
  }

  private async control(text: string): Promise<void> {
    const frame = clientFrame(text);
    if (typeof frame === 'string') { this.send({ t: 'error', message: frame }); return; }
    if (frame.t === 'mute') { this.muted = frame.on; this.leg?.setMuted(frame.on); return; }
    if (frame.t === 'end') { if (this.callId) { try { this.deps.log.end(this.callId, AUDIO_PORT_DEVICE.key); } catch { /* ended */ } } this.close('ended'); return; }
    if (this.callId || this.attaching) { this.send({ t: 'error', message: 'This connection is already attached; open another for another call.' }); return; }
    this.attaching = true;
    try { await this.attach(frame); } catch (error) {
      this.send({ t: 'error', message: error instanceof Error ? error.message : 'The call could not start.' });
      this.close('attach failed');
    } finally { this.attaching = false; }
  }

  private async attach(frame: Extract<AudioPortClientFrame, { t: 'attach' }>): Promise<void> {
    const s = this.deps.services();
    const named = frame.source ?? 'app:port';
    this.source = this.agentId && (personSource(named) || named === 'app:port') ? `app:${s.org.get(this.agentId)?.name ?? this.agentId}` : named;
    const voice = this.deps.voice();
    const take = frame.callId;
    const conversationId = take ? this.deps.log.running().find((call) => call.callId === take)?.conversationId : frame.chatId!;
    if (!conversationId) throw new WorkforceError('not_found', 'That call is not running on this PC.');
    if (!s.chats.get(conversationId)) throw new WorkforceError('not_found', 'Chat not found.');
    // whoever holds this PC's token starts no call in another CEO's own chat; an agent that proved itself works for every CEO (rpc/actor.ts)
    if (!take && !this.agentId && ownChats(s)?.theirs(conversationId)) throw new WorkforceError('not_found', 'Chat not found.');
    const candidates = voice?.candidates() ?? [];
    const auto = autoEngine(candidates);
    if (!auto) throw new WorkforceError('unavailable', noPortVoice(candidates));
    // a caller needs WebRTC: a free one serves even where the pick for one's own voice is another
    const caller = !personSource(this.source);
    if (voice && (TRANSPORT[auto] === 'webrtc' || (caller && candidates.some(({ offer }) => offer.available && TRANSPORT[offer.id] === 'webrtc')))) { await this.attachWebrtc(voice, conversationId, take); return; }
    if (caller) throw new WorkforceError('unavailable', 'This voice cannot carry a caller yet: it takes everything it hears for your own voice. Audio of a caller or an app needs ChatGPT Live or GPT-Live; your own voice attaches with source "person".');
    await this.attachSocket(conversationId, take);
  }

  private async attachWebrtc(voice: VoiceCalls, conversationId: string, take: string | undefined): Promise<void> {
    // a running call: the Audio Port joins it (call-log.ts attach – it is no person, so it never answers a ring or moves a call)
    const device: CallDevice = { ...AUDIO_PORT_DEVICE, ...this.deps.phoneAudio };
    const callId = take ? this.deps.log.attach(conversationId, take, device, { signal: this.abort.signal }).callId : this.deps.log.start(conversationId, device, this.abort.signal, undefined, { phoneAudio: !!this.deps.phoneAudio });
    this.callId = callId;
    this.off.push(this.deps.log.onEnd((_chat, ended) => { if (ended === callId) this.close('ended'); })); // over here at once, whoever ended it
    const leg = this.newLeg();
    this.leg = leg;
    if (this.muted) leg.setMuted(true);
    const offer = await leg.offer();
    if (this.closed) return;
    const connected = await voice.connect(callId, AUDIO_PORT_DEVICE.key, offer, { source: this.source });
    if (this.closed) return;
    await leg.answer(connected.sdp);
    if (this.closed) return;
    this.off.push(voice.onCut(callId, (on) => { this.cutOn = on; this.leg?.setOutputCut(on); })); // a stop cuts the voice here, in the same tick
    this.off.push(voice.onRenew(callId, () => { void this.renew(voice, callId); })); // a mute voice: offer again
    this.off.push(voice.watch(callId, {
      heardPartial: (text) => this.send({ t: 'transcript', who: 'person', text, final: false }),
      heard: (text) => this.send({ t: 'transcript', who: 'person', text, final: true }),
      said: (text) => this.send({ t: 'transcript', who: 'voice', text, final: true }),
      answerStarted: () => this.send({ t: 'speaking', who: 'voice' }),
      answerDone: () => this.send({ t: 'speaking', who: null }),
      closed: (reason) => this.close(reason),
    }));
    this.send({ t: 'attached', callId, conversationId, rate: AUDIO_PORT_RATE, frameBytes: AUDIO_PORT_FRAME_BYTES });
  }

  private async attachSocket(conversationId: string, take: string | undefined): Promise<void> {
    const opened = await this.deps.realtime.open(conversationId, AUDIO_PORT_DEVICE, this.abort.signal, take);
    this.realtimeId = opened.sessionId;
    const callId = take ?? this.deps.log.running().find((call) => call.conversationId === conversationId && this.deps.log.holder(call.callId) === this.deps.log.who(AUDIO_PORT_DEVICE.key))?.callId;
    if (!callId) throw new WorkforceError('unavailable', 'The call did not open.');
    this.callId = callId;
    this.send({ t: 'attached', callId, conversationId, rate: AUDIO_PORT_RATE, frameBytes: AUDIO_PORT_FRAME_BYTES });
    void this.pull(opened.sessionId);
  }

  private async pull(sessionId: string): Promise<void> {
    let after = 0;
    while (!this.closed) {
      let result;
      try { result = await this.deps.realtime.pull(sessionId, AUDIO_PORT_DEVICE.key, after, this.abort.signal); } catch { this.close('The realtime session ended.'); return; }
      for (const event of result.events as RealtimeOut[]) {
        if (event.type === 'audio') this.out(new Uint8Array(Buffer.from(event.data, 'base64')));
        else if (event.type === 'speaking') this.send({ t: 'speaking', who: 'voice' });
        else if (event.type === 'done' || event.type === 'interrupted') this.send({ t: 'speaking', who: null });
        else if (event.type === 'error') this.send({ t: 'error', message: event.message });
      }
      after = result.next;
      if (result.closed) { this.close(result.closed); return; }
    }
  }

  /** A WebRTC leg whose end ends the port – while it is the port's leg (a renewed one's predecessor closes quietly). */
  private newLeg(): PortLeg {
    let leg: PortLeg | undefined;
    const closed = (why: string) => { if (this.leg === leg) this.close(why); };
    leg = this.deps.leg?.((pcm) => this.out(pcm), closed) ?? new RuntimeLeg({ onAudio: (pcm) => this.out(pcm), onClosed: closed });
    return leg;
  }

  /** The voice took a tell and stayed mute (voice-calls.ts MUTE_MS): a fresh leg offers again; if that fails, the old one goes on. */
  private async renew(voice: VoiceCalls, callId: string): Promise<void> {
    if (this.closed || this.renewing || !this.leg) return;
    this.renewing = true;
    const next = this.newLeg();
    try {
      const offer = await next.offer();
      if (this.closed) { next.close(); return; }
      const connected = await voice.connect(callId, AUDIO_PORT_DEVICE.key, offer, { source: this.source, renew: true });
      if (this.closed) { next.close(); return; }
      await next.answer(connected.sdp);
      if (this.closed) { next.close(); return; }
      if (this.muted) next.setMuted(true);
      if (this.cutOn) next.setOutputCut(true);
      const old = this.leg;
      this.leg = next;
      old?.close();
    } catch (error) {
      try { next.close(); } catch { /* closed */ }
      try { this.deps.services().log.warn('audio port: voice not renewed', { callId, error: String(error) }); } catch { /* no log */ }
    } finally {
      this.renewing = false;
    }
  }

  close(reason?: string): void {
    if (this.closed) return;
    this.closed = true;
    for (const off of this.off.splice(0)) { try { off(); } catch { /* released */ } }
    if (this.realtimeId) { try { this.deps.realtime.close(this.realtimeId, AUDIO_PORT_DEVICE.key); } catch { /* ended */ } }
    const leg = this.leg;
    if (leg && this.callId && (reason === undefined || reason === 'ended')) {
      // Hung up (F2): no more of the caller's audio and none of the voice's, but the leg sends silence a little longer, so the
      // voice hears the end of the last turn and its transcript still comes (the session waits LAST_WORDS_MS for it), then has its silent last turn.
      leg.setMuted(true);
      leg.setOutputCut(true);
      const callId = this.callId;
      const timer = setTimeout(() => { void (this.deps.voice()?.parting.settled(callId) ?? Promise.resolve()).then(() => leg.close()); }, LAST_WORDS_MS);
      timer.unref?.();
    } else leg?.close();
    this.abort.abort(); // the port leaves its call (the call ends with its last device)
    this.send({ t: 'ended', ...(reason ? { reason } : {}) });
    try { this.ws.close(1000); } catch { /* gone */ }
    this.gone();
  }
}
