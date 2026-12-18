// FROZEN: ui/meeting/guest-link.ts as released with 0.3.68 (protocol 1), only its import paths changed. The tests run it
// against today's code, so an app or page of that version keeps chatting. Never: changed along with the app.
//
// Owns: the encrypted guest session. Never: company access or persistence.
// A disposable meeting endpoint, never a company device. Only the URL fragment carries the invitation.
// The relay sees fresh identities and ciphertext. Each guest has a separate channel to the host;
// only text deliberately typed in the guest panel is broadcast. No chat history, RPC or company keys.
import { b64url, fromB64url, fromUtf8, random, readU32, same, utf8 } from '../../src/shared/bytes.ts';
import { fingerprint, newDeviceKey, sign } from '../../src/shared/link/crypto.ts';
import { boxText, fromSender, helloText, newBox, openJson, sealJson, toBox, type CounterCipher } from '../../src/shared/link/seal.ts';
import { Tunnel } from '../../src/shared/link/tunnel.ts';
import { callSignal } from '../../src/shared/model/call.ts';
import { DEFAULT_RELAY, DEFAULT_STUN, RELAY_WATCHDOG_MS } from '../../src/shared/model/relay.ts';
import { PeopleAudio, type PeerLike } from '../../src/ui/chat/call/people-audio.ts';

const INFO = 'autark-guest-v1';
const KEY = /^[\w-]{43}$/;
const FP = /^[a-f0-9]{64}$/;
export interface GuestLine { name: string; text: string }
interface Events {
  ready(link?: string): void;
  line(line: GuestLine): void;
  count(n: number): void;
  ended(): void;
}
interface Peer { name: string; cipher: CounterCipher; wire?: Tunnel; voice?: boolean }
type Invitation = { fragment: string; name: string };
const cleanName = (s: unknown) => typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 40) : '';

export async function guestLink(events: Events, invite?: Invitation, relay = DEFAULT_RELAY) {
  const guest = !!invite;
  const [host, boxKey, token] = (invite?.fragment ?? '').split('.');
  const name = cleanName(invite?.name);
  if (guest && (!name || !FP.test(host) || !KEY.test(boxKey) || !KEY.test(token))) throw new Error('Invalid invitation');
  const device = await newDeviceKey();
  const me = await fingerprint(device.pub);
  const box = await newBox();
  const secret = b64url(random(32));
  const peers = new Map<string, Peer>();
  const used = new Set<string>();
  const channels = new Map<number, Tunnel>();
  const ws = new WebSocket(relay);
  ws.binaryType = 'arraybuffer';
  let closed = false;
  let ready = false;
  let audio: PeopleAudio | undefined;
  let mic: MediaStream | undefined;
  const players = new Map<string, HTMLAudioElement>();
  const send = (frame: object) => { if (!closed) ws.send(JSON.stringify(frame)); };
  const publish = (frame: object) => {
    const body = JSON.stringify(frame);
    for (const wire of channels.values()) wire.send(body);
  };
  function updateVoice() {
    audio?.update(me, [...peers].filter(([, p]) => p.voice && p.wire).map(([id, p]) => ({ id, name: p.name })));
  }
  // Direct audio is optional on both ends. Never forward another call's tracks, camera or agent voice.
  function voice(stream?: MediaStream, muted = false, stun: readonly string[] = DEFAULT_STUN) {
    audio?.close();
    audio = undefined;
    mic?.getTracks().forEach((track) => track.stop());
    mic = stream;
    for (const player of players.values()) player.srcObject = null;
    players.clear();
    if (closed) { stream?.getTracks().forEach((track) => track.stop()); return; }
    publish({ voice: !!stream });
    if (!stream) return;
    audio = new PeopleAudio({
      peer: () => new RTCPeerConnection({ iceServers: stun.length ? [{ urls: [...stun] }] : [] }) as unknown as PeerLike,
      mic: async () => stream,
      play(id, media) {
        const player = players.get(id) ?? new Audio();
        player.srcObject = media;
        if (media) { players.set(id, player); void player.play().catch(() => undefined); }
        else players.delete(id);
      },
      async send(to, signal) {
        const wire = peers.get(to)?.wire;
        wire?.send(JSON.stringify({ signal }));
        return !!wire;
      },
    });
    audio.setMuted(muted);
    updateVoice();
  }
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(watchdog);
    for (const wire of channels.values()) wire.ended();
    channels.clear();
    peers.clear();
    voice();
    ws.close();
    events.ended();
  }
  let watchdog = setTimeout(close, 25_000);
  function connected(link?: string) {
    ready = true;
    clearTimeout(watchdog);
    watchdog = setTimeout(close, RELAY_WATCHDOG_MS);
    events.ready(link);
  }
  function textLine(author: string, value: unknown) {
    if (typeof value !== 'string' || value.length > 1000 || !value.trim()) return;
    const line = { name: author, text: value.trim() };
    events.line(line);
    if (!guest) publish(line);
  }
  function forget(id: string) {
    if (closed || !peers.delete(id)) return;
    if (guest) return close();
    send({ t: 'update', peers: [...peers.keys()] });
    updateVoice();
    events.count(channels.size);
  }
  function attach(id: string, tid: number) {
    const peer = peers.get(id);
    if (!peer || peer.wire || channels.has(tid)) return;
    const wire = new Tunnel(tid, id, {
      send(frame) { if (ws.bufferedAmount > 512_000) wire.close(); else ws.send(new Uint8Array(frame)); },
      close: () => send({ t: 'close', tid }),
    }, peer.cipher);
    peer.wire = wire;
    channels.set(tid, wire);
    wire.onClose(() => { channels.delete(tid); forget(id); });
    wire.onMessage((bytes, text) => {
      if (!text || closed) return;
      let frame;
      try { frame = JSON.parse(fromUtf8(bytes)); } catch { return; }
      if (!frame || typeof frame !== 'object') return;
      if (guest && !ready) {
        if (frame.welcome !== true) return close();
        connected();
      }
      if (typeof frame.voice === 'boolean') { peer.voice = frame.voice; updateVoice(); }
      const signal = callSignal(frame.signal);
      if (peer.voice && signal) audio?.receive(id, signal);
      textLine(guest ? cleanName(frame.name) : peer.name, frame.text);
    });
    if (!guest) {
      wire.send(JSON.stringify({ welcome: true, voice: !!audio }));
      events.count(channels.size);
    }
  }

  async function receive(data: string | ArrayBuffer) {
    if (closed) return;
    if (ready) { clearTimeout(watchdog); watchdog = setTimeout(close, RELAY_WATCHDOG_MS); }
    if (data instanceof ArrayBuffer) {
      const bytes = new Uint8Array(data);
      // Only a single sealed text frame, never raw tunnel binary.
      if (bytes[4] === 1) channels.get(readU32(bytes))?.receive(bytes);
      return;
    }
    const f = JSON.parse(data);
    switch (f.t) {
      case 'beat': return send({ t: 'beat' });
      case 'challenge': {
        const signed = async (value: string) => b64url(await sign(device.privateKey, utf8(value)));
        return send({ t: 'hello', v: 1, pub: b64url(device.pub), sig: await signed(helloText(f.n)),
          box: box.pub, boxSig: await signed(boxText(box.pub)), findable: !guest, peers: guest ? [host] : [] });
      }
      case 'ready': {
        if (f.fp !== me || ready || peers.size) return close();
        if (!guest) return connected('https://openautark.com/meet/#' + [me, box.pub, secret].join('.'));
        const { e, cipher } = await toBox(boxKey, INFO);
        peers.set(host, { cipher, name: 'Host' });
        return send({ t: 'pair', ref: 1, to: host, e, c: await sealJson(cipher, { token, name, fp: me }) });
      }
      case 'pair': {
        if (guest) return;
        const refuse = () => send({ t: 'pairReply', ref: f.ref, error: 'failed' });
        if (peers.size >= 8 || peers.has(f.from) || !FP.test(f.from) || !KEY.test(f.e) || used.size >= 1024 || used.has(f.e)) return refuse();
        const cipher = await fromSender(box, f.e, INFO);
        if (!cipher || b64url(fromB64url(f.e)) !== f.e) return refuse();
        const request = await openJson(cipher, f.c) as { token?: string; name?: string; fp?: string } | undefined;
        const label = cleanName(request?.name);
        if (!label || request?.fp !== f.from || typeof request?.token !== 'string' || !same(utf8(request.token), utf8(secret))) return refuse();
        // One admission per ephemeral key: never restart the cipher's counters for a replay.
        used.add(f.e);
        peers.set(f.from, { cipher, name: 'Guest · ' + label });
        send({ t: 'update', peers: [...peers.keys()] });
        return send({ t: 'pairReply', ref: f.ref, c: 'ok' });
      }
      case 'pairReply':
        if (guest) return f.c === 'ok' ? send({ t: 'open', ref: 2, to: host }) : close();
        return;
      case 'opened': if (guest) attach(host, f.tid); return;
      case 'incoming': if (!guest) attach(f.from, f.tid); return;
      case 'closed': channels.get(f.tid)?.ended(); return;
      case 'presence': if (!f.online) forget(f.fp); return;
      case 'error': if (guest || !ready) close();
    }
  }
  let queue = Promise.resolve();
  ws.onmessage = ({ data }) => { queue = queue.then(() => receive(data)).catch(close); };
  ws.onclose = ws.onerror = close;
  return {
    close, voice, mute: (on: boolean) => audio?.setMuted(on),
    send(text: string) {
      if (!ready || closed || !channels.size || !text.trim() || text.length > 1000) return false;
      if (guest) publish({ text }); else textLine('Host', text);
      return true;
    },
  };
}

export type GuestSession = Awaited<ReturnType<typeof guestLink>>;
