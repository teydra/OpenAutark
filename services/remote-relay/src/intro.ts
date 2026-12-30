// An introduction is a single, complete ICE/DTLS description each way. Parse the narrow
// data-channel profile used by werift and libwebrtc and build it again. Never pass on the
// original text, an unknown attribute, free-form session text, media or relay candidates.
import { isIP } from 'node:net';

const CANDIDATE = /^a=candidate:([a-fA-F0-9]{1,32}) 1 (?:udp|UDP) ([1-9]\d{0,9}) ([a-fA-F0-9:.]{2,45}) ([1-9]\d{0,4}) typ (host|srflx)(?: raddr ([a-fA-F0-9:.]{2,45}) rport (\d{1,5}))?(?: generation 0)?(?: ufrag ([A-Za-z0-9+/]{4,16}))?(?: network-id \d{1,5})?(?: network-cost \d{1,4})?$/;

function candidate(line: string, ufrag: string): string | undefined {
  const match = CANDIDATE.exec(line);
  if (!match) return;
  const [, foundation, priority, ip, port, kind, related, otherPort, fragment] = match;
  if (!isIP(ip) || +port < 1024 || +port > 65535 || +priority > 0x7fffffff || (fragment && fragment !== ufrag)) return;
  if (related && (kind !== 'srflx' || !isIP(related) || +otherPort > 65535)) return;
  return `a=candidate:${foundation} 1 udp ${priority} ${ip} ${port} typ ${kind}` + (related ? ` raddr ${related} rport ${otherPort}` : '');
}

export function description(value: unknown, op: 'offer' | 'answer'): string | undefined {
  if (typeof value !== 'string' || value.length > 14 * 1024 || /[^\x20-\x7e\r\n]/.test(value)) return;
  const lines = value.replace(/\r?\n$/, '').split(/\r?\n/);
  if (lines.length > 56 || lines[0] !== 'v=0' || !/^o=- \d{1,20} \d{1,10} IN IP4 (?:0\.0\.0\.0|127\.0\.0\.1)$/.test(lines[1])
    || lines[2] !== 's=-' || lines[3] !== 't=0 0') return;
  const optional = new Set(['a=group:BUNDLE 0', 'a=extmap-allow-mixed', 'a=msid-semantic:WMS *', 'a=msid-semantic: WMS']);
  let i = 4;
  while (optional.delete(lines[i])) i++;
  const media = /^m=application (\d{1,5}) UDP\/DTLS\/SCTP webrtc-datachannel$/.exec(lines[i++]);
  if (!media || !+media[1] || +media[1] > 65535) return;
  const address = /^c=IN IP([46]) ([a-fA-F0-9:.]{2,45})$/.exec(lines[i++]);
  if (!address || isIP(address[2]) !== +address[1]) return;
  const fields = new Map<string, string>();
  const candidates: string[] = [];
  for (const line of lines.slice(i)) {
    if (line.startsWith('a=candidate:')) {
      if (candidates.length === 32) return;
      candidates.push(line);
    } else {
      const field = /^a=(end-of-candidates|mid:0|sctp-port:5000|ice-options:trickle(?: renomination)?|ice-ufrag:[a-zA-Z0-9+/]{4,16}|ice-pwd:[a-zA-Z0-9+/]{22,32}|fingerprint:sha-256 (?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}|setup:(?:actpass|active|passive)|max-message-size:\d{1,9})$/.exec(line);
      if (!field) return;
      const name = field[1].split(':', 1)[0];
      if (fields.has(name)) return;
      fields.set(name, line);
    }
  }
  if (!['mid', 'sctp-port', 'ice-ufrag', 'ice-pwd', 'fingerprint', 'setup'].every((name) => fields.has(name))) return;
  if ((fields.get('setup') === 'a=setup:actpass') !== (op === 'offer') || !candidates.length) return;
  const ufrag = fields.get('ice-ufrag')!.slice('a=ice-ufrag:'.length);
  const direct = candidates.map((line) => candidate(line, ufrag));
  if (direct.includes(undefined)) return;
  return [
    'v=0', lines[1], 's=-', 't=0 0', 'a=group:BUNDLE 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
    fields.get('mid'), fields.get('ice-ufrag'), fields.get('ice-pwd'), fields.get('fingerprint'), fields.get('setup'),
    fields.get('sctp-port'), ...(fields.has('max-message-size') ? [fields.get('max-message-size')] : []),
    ...direct, 'a=end-of-candidates', '',
  ].join('\r\n');
}
