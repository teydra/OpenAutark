// Two browser-shaped peers connected only when both descriptions were carried from one to the other. No STUN traffic or media.
// `blocked`: no way out for UDP at all; `shut`: descriptions pass, no channel opens – but through a PC (`rooms`: which login leads
// to which room there) they still meet; `replay`: a guest sends the proof before its own.
import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';

export function directPeers(t: TestContext) {
  const before = globalThis.RTCPeerConnection;
  const peers = new Map<number, Peer>();
  const traffic = { blocked: false, shut: false, mismatch: false, words: [] as string[], proofs: [] as string[], sealed: [] as Uint8Array[], replay: false, rooms: new Map<string, number>() };
  let port = 5000;
  class Channel {
    other?: Channel;
    bufferedAmount = 0;
    closed = false;
    onopen?: () => void;
    onclose?: () => void;
    onmessage?: (event: { data: unknown }) => void;
    send(data: string | Uint8Array) {
      const word = typeof data === 'string' && data.includes('"boxSig"'); // the host's own, before anything is sealed
      if (typeof data !== 'string') traffic.sealed.push(data);
      else (word ? traffic.words : traffic.proofs).push(data);
      const payload = typeof data !== 'string' ? data.slice().buffer : traffic.replay && !word ? traffic.proofs.at(-2) : data;
      queueMicrotask(() => this.other?.onmessage?.({ data: payload }));
    }
    close() {
      if (this.closed) return;
      this.closed = true;
      queueMicrotask(() => this.other?.onclose?.());
    }
  }
  class Peer {
    port = ++port;
    room: number | undefined;
    channel = new Channel();
    iceGatheringState = 'complete';
    localDescription?: RTCSessionDescriptionInit;
    remoteDescription?: RTCSessionDescriptionInit;
    constructor(config: RTCConfiguration) {
      const login = config.iceServers!.find(({ username }) => username);
      assert.equal(/turns?:/.test(JSON.stringify(config)), !!login);
      this.room = login && traffic.rooms.get(login.username!);
      peers.set(this.port, this);
    }
    createDataChannel(label: string, opts: RTCDataChannelInit) {
      assert.equal(label, 'autark-guest');
      assert.deepEqual(opts, { negotiated: true, id: 0, ordered: true });
      return this.channel;
    }
    createOffer() { return { type: 'offer' }; }
    createAnswer() { return { type: 'answer' }; }
    setLocalDescription({ type }: RTCSessionDescriptionInit) {
      this.localDescription = { type, sdp: [
        'v=0', 'o=- 123 2 IN IP4 127.0.0.1', 's=-', 't=0 0', 'a=group:BUNDLE 0', 'a=extmap-allow-mixed',
        'a=msid-semantic: WMS', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
        'a=candidate:1 1 udp 2122260223 hidden.local 5200 typ host generation 0',
        'a=candidate:2 1 tcp 1518280447 192.0.2.1 9 typ host tcptype active generation 0',
        ...(traffic.blocked ? [] : ['a=candidate:3 1 udp 1686052607 192.0.2.1 ' + this.port + ' typ srflx raddr 0.0.0.0 rport 0 generation 0 ufrag abcd network-cost 999']),
        ...(this.room === undefined ? [] : ['a=candidate:4 1 udp 41885439 203.0.113.7 ' + this.port + ' typ relay raddr 0.0.0.0 rport 0 generation 0']),
        'a=ice-ufrag:abcd', 'a=ice-pwd:123456789012345678901234', 'a=ice-options:trickle',
        'a=fingerprint:sha-256 ' + Array(32).fill((this.port % 256).toString(16).padStart(2, '0')).join(':'),
        'a=setup:' + (type === 'offer' ? 'actpass' : 'active'), 'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:262144', '',
      ].join('\r\n') };
    }
    setRemoteDescription(description: RTCSessionDescriptionInit) {
      this.remoteDescription = traffic.mismatch && description.type === 'answer'
        ? { ...description, sdp: description.sdp!.replace(/sha-256 ..:/, 'sha-256 ff:') }
        : description;
      const sdp = description.sdp!;
      assert.doesNotMatch(sdp, /hidden.local| tcp |network-cost/);
      const other = peers.get(Number(/ (\d+) typ (?:srflx|relay)/.exec(sdp)![1]))!;
      this.channel.other = other.channel;
      if (description.type === 'answer') {
        assert.equal(other.channel.other, this.channel);
        if (!traffic.shut || (this.room !== undefined && this.room === other.room)) for (const { channel } of [this, other]) queueMicrotask(() => channel.onopen?.());
      }
    }
    close() { peers.delete(this.port); }
  }
  globalThis.RTCPeerConnection = Peer as unknown as typeof RTCPeerConnection;
  t.after(() => { globalThis.RTCPeerConnection = before; });
  return traffic;
}
