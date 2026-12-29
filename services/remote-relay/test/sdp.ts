// Synthetic werift-style description with a documentation address.
export const sdp = [
  'v=0', 'o=- 12369253 0 IN IP4 0.0.0.0', 's=-', 't=0 0',
  'a=group:BUNDLE 0', 'a=extmap-allow-mixed', 'a=msid-semantic:WMS *',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
  'a=candidate:92486851d8131f20c539844c4 1 udp 2116026367 192.0.2.1 62246 typ host generation 0 ufrag 5051',
  'a=end-of-candidates', 'a=ice-ufrag:5051', 'a=ice-pwd:32476579f3a9bf89c7bd95',
  'a=ice-options:trickle', 'a=fingerprint:sha-256 ' + 'AB:'.repeat(31) + 'FF',
  'a=setup:actpass', 'a=mid:0', 'a=sctp-port:5000', 'a=max-message-size:65536', '',
].join('\r\n');

export const offer = (to: string, ref = 77) => ({ t: 'intro', ref, to, op: 'offer', sdp });
export const answer = (ref: number) => ({ t: 'intro', ref, op: 'answer', sdp: sdp.replace('actpass', 'active') });
