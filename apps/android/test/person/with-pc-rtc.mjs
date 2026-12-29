// The JDK phone's RTC binding only. Signalling, framing, keys and My ID remain in Java.
// Both endpoints run on this machine. No public STUN, TURN or signalling service.
export async function phoneRtc(desktop) {
  const { RTCPeerConnection } = await desktop('node_modules/werift/lib/index.mjs');
  const { peerConfig, onlyFromPairs, guardSctp } = await desktop('src/runtime/devices/rendezvous/rtc.ts');
  // This driver runs in its own Node process. My ID on the desktop uses this default.
  const { DEFAULT_STUN } = await desktop('src/shared/model/relay.ts');
  DEFAULT_STUN.length = 0;

  return (child) => {
    const peers = new Map();
    const disconnect = () => { for (const peer of peers.values()) peer.close(); };
    child.once('exit', disconnect);

    function create(rtc) {
      const pc = new RTCPeerConnection(peerConfig([]));
      let channel;
      const tell = (op, fields = {}) => {
        if (child.stdin.writable) child.stdin.write(JSON.stringify({ rtc, op, ...fields }) + '\n');
      };
      const close = () => {
        if (!peers.delete(rtc)) return;
        tell('closed');
        void pc.close().catch(() => {});
      };
      pc.connectionStateChange.subscribe((state) => { if (state === 'failed' || state === 'closed') close(); });
      function attach(dc) {
        if (channel || !dc.ordered || dc.maxPacketLifeTime != null || dc.maxRetransmits != null) return close();
        channel = dc;
        const state = (value) => {
          if (value === 'open') tell('open', { label: dc.label });
          if (value === 'closed') close();
        };
        dc.stateChanged.subscribe(state);
        state(dc.readyState);
        dc.onMessage.subscribe((data) => tell('data', { text: typeof data === 'string', data: Buffer.from(data).toString('base64') }));
      }
      async function receive(frame) {
        switch (frame.op) {
          case 'start':
            if (frame.offer) {
              pc.onDataChannel.subscribe(attach);
              await pc.setRemoteDescription({ type: 'offer', sdp: frame.offer });
            } else attach(pc.createDataChannel('autark', { ordered: true }));
            await pc.setLocalDescription(frame.offer ? await pc.createAnswer() : await pc.createOffer());
            if (!onlyFromPairs(pc) || !guardSctp(pc, close)) return close();
            tell('local', { sdp: pc.localDescription.sdp });
            break;
          case 'answer': await pc.setRemoteDescription({ type: 'answer', sdp: frame.sdp }); break;
          case 'data': {
            const bytes = Buffer.from(frame.data, 'base64');
            channel.send(frame.text ? bytes.toString('utf8') : bytes);
            break;
          }
          case 'close':
            // Like Android, let SCTP drain the last reply before disposing of the peer.
            if (channel?.readyState === 'open') {
              channel.close();
              setTimeout(close, 2_000).unref();
            } else close();
            break;
        }
      }
      return { receive, close };
    }

    return {
      disconnect,
      receive(frame) {
        if (frame.op === 'start') peers.set(frame.rtc, create(frame.rtc));
        const peer = peers.get(frame.rtc);
        if (peer) void peer.receive(frame).catch(peer.close);
      },
    };
  };
}
