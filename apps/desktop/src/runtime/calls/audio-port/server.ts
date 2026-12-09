// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.9, package P4): the Audio Port – ws://127.0.0.1:<port>/calls/audio,
// for other apps on this PC (a softphone, OBS, a script, `wf call pipe`) to speak into a call and hear it. Only loopback
// connections, only with the port's token (Authorization: Bearer, or ?token=). The client attaches with a chat (a new
// call there, the port as its media leg) or a running call (the port takes its audio leg, like "Take over"), then sends
// binary PCM16 LE mono 24 kHz (960-byte 20 ms frames; any whole samples are taken) and gets the call's audio back the
// same way, with JSON frames for state (attached, speaking, transcript, error, ended). Engines: a WebRTC engine
// (codex-live, gpt-live) through the runtime's own leg (rtc-leg.ts; NOTES-P4.md §3), else a socket engine through today's
// realtime sessions (realtime/session.ts, device 'audio-port'); the talker has no port leg yet (the attach says so).
// `source`: only 'person', written out, counts as the person's own voice (unnamed: app:port); app:/caller: audio is data –
// it reaches the hub as that AudioSource, and needs a WebRTC engine: the socket engines take every leg for the person.
// Who attached beats what it writes: a client that is an agent (?agent=&proof=, the proof its `wf` shows on /ws too,
// security/agent-proof.ts) is never the person – its 'person' or unnamed audio is app:<its name>; a false proof: 403.
// A place inside Autark (the Meet seat, F4) links in without a socket: `link(wire)` takes the same frames over an in-memory wire
// (wire.ts), and only such a link names its leg (`place`) and asks for a quiet voice – as arguments of link(), never in a frame, so
// no socket client can. Its source is its own word, 'caller:…' –
// outside audio is never the person. The port's socket follows settings.calls.audioPort; links of places do not.
// Owns: the port's socket, its checks and one link per client. Never: a token in a log or a frame, a non-loopback client.

import { createServer, type IncomingMessage, type Server } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import type { Duplex } from 'node:stream';
import { WebSocketServer } from 'ws';
import { WorkforceError } from '../../../shared/errors.ts';
import { AUDIO_PORT_FRAME_BYTES, AUDIO_PORT_RATE, LAST_WORDS_MS, type AudioPortClientFrame, type AudioPortServerFrame, type AudioSource } from '../../../shared/model/call-live.ts';
import { AUDIO_PORT_LEG, type CallDevice, type RealtimeOut } from '../../../shared/model/call.ts';
import { PLAN_VOICE_LABEL } from '../../../shared/model/plan-voice.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { validProof } from '../../security/agent-proof.ts';
import type { CallLog } from '../call-log.ts';
import { callHub } from '../live/hub-of.ts';
import { personSource } from '../live/stop-detector.ts';
import type { RealtimeCalls } from '../realtime/session.ts';
import { TRANSPORT, autoEngine, type EngineCandidate } from '../voice/engine-choice.ts';
import type { VoiceCalls } from '../voice/voice-calls.ts';
import { clientFrame, Framer } from './frames.ts';
import { RuntimeLeg } from './rtc-leg.ts';
import type { PortWire } from './wire.ts';

export const AUDIO_PORT_PATH = '/calls/audio';

/** What only a place inside Autark gives its link (AudioPortServer.link). */
export interface PlaceLink { agentId?: string; place?: string; quiet?: boolean }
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
  private wss: WebSocketServer | null = null;
  private readonly links = new Set<PortLink>();
  port = 0;

  constructor(deps: AudioPortDeps) { this.deps = deps; }

  /** Listens on 127.0.0.1 only; `port` 0: a free one. Resolves with the port. */
  listen(port = 0): Promise<number> {
    this.wss = new WebSocketServer({ noServer: true, maxPayload: MAX_BINARY });
    const server = createServer((_request, response) => { response.writeHead(426, { 'Content-Type': 'text/plain' }).end('The Audio Port speaks WebSocket at /calls/audio.'); });
    server.on('upgrade', (request, socket, head) => { void this.upgrade(request, socket, head); });
    this.server = server;
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => { server.off('error', reject); this.port = (server.address() as { port: number }).port; resolve(this.port); });
    });
  }

  get url(): string { return `ws://127.0.0.1:${this.port}${AUDIO_PORT_PATH}`; }

  /** Whether the socket is open (links of places do not need it). */
  get listening(): boolean { return this.server !== null && this.port !== 0; }

  /** Why this port cannot carry a caller's audio now (no live WebRTC voice is free), or undefined. A place asks BEFORE it does anything a host would see. */
  callerVoiceProblem(): string | undefined {
    const candidates = this.deps.voice()?.candidates() ?? [];
    return noCallerVoice(candidates);
  }

  /** A place inside the runtime links in over `wire` (the same frames as a socket client). `agentId`: the agent it works for, as a proven socket client would; `place`: the leg's name in the call row; `quiet`: the voice listens and speaks when addressed. */
  link(wire: PortWire, options: PlaceLink = {}): void {
    const link = new PortLink(wire, this.deps, () => this.links.delete(link), options.agentId, options);
    this.links.add(link);
  }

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
    const wss = this.wss;
    if (!wss) { refuse(503, 'Service Unavailable'); return; }
    wss.handleUpgrade(request, socket, head, (ws) => {
      const link = new PortLink(ws as unknown as PortWire, this.deps, () => this.links.delete(link), agentId, null);
      this.links.add(link);
    });
  }

  /** The socket closes with the clients that came through it; links of places go on. */
  stopListening(): void {
    for (const link of [...this.links]) if (!link.inside) { link.close('The Audio Port closed.'); this.links.delete(link); }
    this.wss?.close();
    this.wss = null;
    this.server?.close();
    this.server = null;
    this.port = 0;
  }

  close(): void {
    for (const link of [...this.links]) link.close('The Audio Port closed.');
    this.links.clear();
    this.stopListening();
  }
}

/** One client of the port: its attach, its call's audio both ways and its state frames. */
/**
 * Why the Audio Port finds no live voice. F3 (hand check 07.12.2026): a plan login that is set up but busy says so ("2 calls
 * already run on this login") – never the advice to switch on what is already on.
 */
export function noPortVoice(candidates: EngineCandidate[]): string {
  const busy = candidates.find((candidate) => candidate.offer.id === 'codex-live' && candidate.account && !candidate.offer.available && candidate.offer.why);
  if (busy) return `No live voice is free for the Audio Port: ${busy.offer.label} – ${busy.offer.why}. End one of those calls and try again.`;
  return `The Audio Port needs a live voice: turn on "${PLAN_VOICE_LABEL}" on your ChatGPT account, or allow realtime voice with an API key. The free voice has no port leg yet.`;
}
/** The sentence when a socket voice would take every leg for the person (shared with the Meet place's check before it knocks). */
const CALLER_REFUSED = 'This voice cannot carry a caller yet: it takes everything it hears for your own voice. Audio of a caller or an app needs ChatGPT Live or GPT-Live; your own voice attaches with source "person".';

/** Why audio of a caller or an app (never the person) cannot be carried now: it needs a live WebRTC voice. Undefined when one is free. */
export function noCallerVoice(candidates: EngineCandidate[]): string | undefined {
  const auto = autoEngine(candidates);
  if (TRANSPORT[auto] === 'webrtc') return undefined;
  return auto === 'talker' ? noPortVoice(candidates) : CALLER_REFUSED;
}

class PortLink {
  private readonly ws: PortWire;
  private readonly deps: AudioPortDeps;
  private readonly gone: () => void;
  /** The agent that attached (proven at the upgrade); undefined: a client holding only the port's token. */
  private readonly agentId: string | undefined;
  private readonly abort = new AbortController();
  private readonly framer = new Framer();
  /** A place inside Autark (linked over a wire), not a socket client. */
  readonly inside: boolean;
  private readonly device: CallDevice = AUDIO_PORT_DEVICE;
  private readonly quiet: boolean;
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

  constructor(ws: PortWire, deps: AudioPortDeps, gone: () => void, agentId: string | undefined, place: PlaceLink | null) {
    this.ws = ws;
    this.inside = place !== null;
    if (place?.place) this.device = { key: AUDIO_PORT_LEG, name: place.place };
    this.quiet = place?.quiet === true;
    this.agentId = agentId;
    this.deps = deps;
    this.gone = gone;
    ws.on('message', (data, binary) => {
      if (binary) this.audio(Buffer.from(data as Uint8Array));
      else void this.control(typeof data === 'string' ? data : Buffer.from(data).toString('utf8'));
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
    const candidates = voice?.candidates() ?? [];
    const auto = autoEngine(candidates);
    if (voice && TRANSPORT[auto] === 'webrtc') { await this.attachWebrtc(voice, conversationId, take); return; }
    if (auto === 'talker') throw new WorkforceError('unavailable', noPortVoice(candidates));
    if (!personSource(this.source)) throw new WorkforceError('unavailable', CALLER_REFUSED);
    await this.attachSocket(conversationId, take);
  }

  private async attachWebrtc(voice: VoiceCalls, conversationId: string, take: string | undefined): Promise<void> {
    // a running call: the Audio Port joins it (call-log.ts attach – it is no person, so it never answers a ring or moves a call)
    const callId = take ? this.deps.log.attach(conversationId, take, this.device, { signal: this.abort.signal }).callId : this.deps.log.start(conversationId, this.device, this.abort.signal);
    this.callId = callId;
    const leg = this.newLeg();
    this.leg = leg;
    if (this.muted) leg.setMuted(true);
    const offer = await leg.offer();
    const connected = await voice.connect(callId, AUDIO_PORT_DEVICE.key, offer, { source: this.source });
    if (this.closed) return;
    await leg.answer(connected.sdp);
    if (this.quiet) { try { callHub(this.deps.services())?.setVoiceMode(callId, 'quiet'); } catch (error) { try { this.deps.services().log.warn('audio port: quiet voice not set', { callId, error: String(error) }); } catch { /* no log */ } } } // the voice listens; it speaks when addressed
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
      const connected = await voice.connect(callId, AUDIO_PORT_DEVICE.key, offer, { source: this.source, renew: true });
      if (this.closed) { next.close(); return; }
      await next.answer(connected.sdp);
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
      // voice hears the end of the last turn and its transcript still comes (the session waits LAST_WORDS_MS for it).
      leg.setMuted(true);
      leg.setOutputCut(true);
      const timer = setTimeout(() => leg.close(), LAST_WORDS_MS);
      timer.unref?.();
    } else leg?.close();
    this.abort.abort(); // the port leaves its call (the call ends with its last device)
    this.send({ t: 'ended', ...(reason ? { reason } : {}) });
    try { this.ws.close(1000); } catch { /* gone */ }
    this.gone();
  }
}
