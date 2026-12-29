// Owns: One guest link, one reliable ordered data channel. Only the ICE/DTLS description leaves it for the way over the
// relays. The host's word and the guest's proof of the link come first, one text each; every message after them is sealed.
import { fromUtf8, utf8 } from '../../shared/bytes.ts';
import type { CounterCipher } from '../../shared/link/seal.ts';
import type { Pass } from '../../shared/link/find/messages.ts';
import { DEFAULT_STUN } from '../../shared/model/relay.ts';
import type { Json } from './guest-endpoint.ts';

const MAX_SEALED = 16 * 1024;
const MAX_PENDING = 512_000;

// Project browser SDP onto the server's single data-section profile. Never send local hostnames or TCP candidates; there are
// relay candidates only with a login at a PC that passes on. With only mDNS addresses and no public candidate there is no route.
// No max-message-size: Firefox writes 1073741823, more digits than shared/link/sdp-check.ts takes, and without the line
// it is 64 KiB, four times our largest frame.
export function localSdp(sdp: string): string {
  const lines = sdp.split(/\r?\n/);
  const candidates = lines.filter((line) => /^a=candidate:[\da-f]+ 1 udp \d+ [\da-f:.]+ \d+ typ (?:host|srflx|relay)(?: |$)/i.test(line));
  if (!candidates.length || !lines.includes('a=mid:0')) throw new Error('No direct guest route');
  return [
    'v=0', 'o=- 1 1 IN IP4 0.0.0.0', 's=-', 't=0 0', 'a=group:BUNDLE 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
    ...lines.filter((line) => /^a=(?:mid|ice-ufrag|ice-pwd|fingerprint|setup|sctp-port):/.test(line)),
    ...candidates.slice(0, 32), 'a=end-of-candidates', '',
  ].join('\r\n');
}

const dtls = (sdp: string | undefined) => {
  const hash = /^a=fingerprint:sha-256 ([\da-f:]{95})$/im.exec(sdp ?? '')?.[1];
  if (!hash) throw new Error('Missing guest fingerprint');
  return hash.toLowerCase();
};

export class GuestWire {
  private readonly pc: RTCPeerConnection;
  private readonly dc: RTCDataChannel;
  private readonly relayed: boolean;
  private readonly deadline = setTimeout(() => this.close(), 18_000);
  private readonly ended: () => void;
  private sending = Promise.resolve();
  private receiving = Promise.resolve();
  private queued = 0;
  private cipher?: CounterCipher;
  closed = false;

  /** `pass`: this side's login at a PC that passes on, when no direct way opened. */
  constructor(ended: () => void, pass?: Pass) {
    this.ended = ended;
    this.relayed = !!pass;
    const through = pass ? [{ urls: pass.urls, username: pass.user, credential: pass.word }] : [];
    this.pc = new RTCPeerConnection({ iceServers: [{ urls: [...DEFAULT_STUN] }, ...through] });
    this.dc = this.pc.createDataChannel('autark-guest', { negotiated: true, id: 0, ordered: true });
    this.dc.binaryType = 'arraybuffer';
    this.dc.onclose = this.dc.onerror = () => this.close();
    this.pc.onconnectionstatechange = () => {
      if (['failed', 'closed'].includes(this.pc.connectionState)) this.close();
    };
  }

  async describe(type: 'offer' | 'answer'): Promise<string> {
    await this.pc.setLocalDescription(type === 'offer' ? await this.pc.createOffer() : await this.pc.createAnswer());
    if (this.pc.iceGatheringState !== 'complete') await new Promise<void>((resolve) => {
      const finish = () => { clearTimeout(timer); this.pc.onicegatheringstatechange = null; resolve(); };
      const timer = setTimeout(finish, 4_000);
      this.pc.onicegatheringstatechange = () => { if (this.pc.iceGatheringState === 'complete') finish(); };
    });
    if (this.closed) throw new Error('Guest left');
    return localSdp(this.pc.localDescription!.sdp);
  }

  async remote(type: 'offer' | 'answer', sdp: unknown): Promise<void> {
    if (typeof sdp !== 'string' || sdp.length > 14 * 1024 || !/^m=application /m.test(sdp) ||
        /^m=(?!application )/m.test(sdp) || (!this.relayed && / typ relay\b/.test(sdp))) throw new Error('Not a guest introduction');
    await this.pc.setRemoteDescription({ type, sdp });
  }

  // Bind the invitation proof to this pair of DTLS endpoints, in offer/answer order.
  context(): string {
    const local = this.pc.localDescription!;
    const remote = this.pc.remoteDescription!;
    const [guest, host] = local.type === 'offer' ? [local, remote] : [remote, local];
    return 'autark-guest-direct-v1|' + dtls(guest.sdp) + '|' + dtls(host.sdp);
  }

  /** Says who the host is as soon as the channel stands; `check` gets the guest's proof. */
  asHost(word: object, check: (proof: Json) => Promise<void>): void {
    this.dc.onopen = () => { if (!this.closed) this.dc.send(JSON.stringify(word)); };
    this.first(check);
  }

  /** `prove` gets the host's word and makes the proof, or throws: this is not the host. */
  asGuest(prove: (word: Json) => Promise<object>): void {
    this.first(async (word) => {
      const proof = await prove(word);
      if (!this.closed) this.dc.send(JSON.stringify(proof));
    });
  }

  /** The other side's one text; anything after it before `onMessage` ends the channel. */
  private first(read: (said: Json) => Promise<void>): void {
    this.dc.onmessage = ({ data }) => {
      this.dc.onmessage = () => this.close();
      if (typeof data !== 'string' || data.length > 2048) return this.close();
      void Promise.resolve().then(() => read(JSON.parse(data) as Json)).catch(() => this.close());
    };
  }

  onMessage(cipher: CounterCipher, got: (frame: Json) => void): void {
    clearTimeout(this.deadline);
    this.cipher = cipher;
    this.dc.onmessage = ({ data }) => {
      if (!(data instanceof ArrayBuffer) || data.byteLength > MAX_SEALED || (this.queued += data.byteLength + 128) > MAX_PENDING) return this.close();
      this.receiving = this.receiving.then(async () => {
        if (this.closed) return;
        const bytes = await cipher.open(new Uint8Array(data));
        this.queued -= data.byteLength + 128;
        if (!bytes) return this.close();
        if (this.closed) return;
        let frame: unknown;
        try { frame = JSON.parse(fromUtf8(bytes)); } catch { return; }
        if (frame && typeof frame === 'object') got(frame as Json);
      }).catch(() => this.close());
    };
  }

  send(data: string): void {
    if (this.closed || !this.cipher) return;
    const bytes = utf8(data);
    if (bytes.length + 16 > MAX_SEALED || (this.queued += bytes.length + 128) > MAX_PENDING) return this.close();
    this.sending = this.sending.then(async () => {
      if (this.closed) return;
      const frame = await this.cipher!.seal(bytes);
      this.queued -= bytes.length + 128;
      if (this.closed) return;
      if (this.dc.bufferedAmount > MAX_PENDING) return this.close();
      this.dc.send(frame);
    }).catch(() => this.close());
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.deadline);
    this.dc.close();
    this.pc.close();
    this.ended();
  }
}
