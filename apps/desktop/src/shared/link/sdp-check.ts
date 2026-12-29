// An SDP from the other side before WebRTC sees it (28.12.2026): only the lines of one plain data channel, only addresses, no
// names, and everything written new, so nothing of the other side's text reaches the browser's parser but checked values.
// Same rules as the server's intro.ts had, with the smaller caps of a relay message: 16 candidates and 5,300 characters as the
// SDP stands in the JSON (CR and LF count two). `typ relay` only in try 2, and only in the made-up ranges our own passing PC
// hands out (runtime/calls/relay/allocations.ts): behind them nothing outside that PC can be reached.
// Bytes: test/link-vectors/find-v1.json, `sdp`.
// Owns: which SDP is taken. Never: WebRTC, which try runs, or whose fingerprint it is.

import { ipKind, isPort } from './find/address.ts';
import { MAX_SDP } from './find/messages.ts';

export const MAX_CANDIDATES = 16;
const IP = '[a-fA-F0-9:.]{2,45}';
const CANDIDATE = new RegExp(`^a=candidate:([a-fA-F0-9]{1,32}) 1 (?:udp|UDP) ([1-9]\\d{0,9}) (${IP}) (\\d{1,5}) typ (host|srflx|relay)(?: raddr (${IP}) rport (\\d{1,5}))?(?: generation 0)?(?: ufrag ([A-Za-z0-9+/]{4,16}))?(?: network-id \\d{1,5})?(?: network-cost \\d{1,4})?$`);
const MADE_UP = /^(?:192\.0\.2|198\.51\.100|203\.0\.113)\./;
const FIELD = /^a=(end-of-candidates|mid:0|sctp-port:5000|ice-options:trickle(?: renomination)?|ice-ufrag:[a-zA-Z0-9+/]{4,16}|ice-pwd:[a-zA-Z0-9+/]{22,32}|fingerprint:sha-256 (?:[A-Fa-f0-9]{2}:){31}[A-Fa-f0-9]{2}|setup:(?:actpass|active|passive)|max-message-size:\d{1,9})$/;
const NEEDED = ['mid', 'ice-ufrag', 'ice-pwd', 'fingerprint', 'setup', 'sctp-port'];

function candidate(line: string, ufrag: string, attempt: 1 | 2): string | undefined {
  const match = CANDIDATE.exec(line);
  if (!match) return undefined;
  const [, foundation, priority, ip, port, kind, related, relatedPort, fragment] = match;
  if (!ipKind(ip!) || !isPort(port!, 1024) || Number(priority) > 0x7fffffff || (fragment && fragment !== ufrag)) return undefined;
  if (kind === 'relay' && (attempt !== 2 || !MADE_UP.test(ip!))) return undefined;
  if (related && (kind === 'host' || !ipKind(related) || Number(relatedPort) > 65_535)) return undefined;
  return `a=candidate:${foundation} 1 udp ${priority} ${ip} ${port} typ ${kind}${related ? ` raddr ${related} rport ${Number(relatedPort)}` : ''}`;
}

const WORTH = ['srflx', 'relay', 'host'];
/**
 * Our own SDP as the other side will take it: without candidates it would refuse (a name instead of an address, TCP, a low port)
 * and without those beyond its caps, the last of its addresses at home first. Undefined: nothing is left, or a line in it is not a known one.
 */
export function fitSdp(sdp: string, op: 'offer' | 'answer', attempt: 1 | 2): string | undefined {
  const lines = sdp.split(/\r?\n/).filter(Boolean);
  const ufrag = lines.find((line) => line.startsWith('a=ice-ufrag:'))?.slice('a=ice-ufrag:'.length) ?? '';
  const kind = (line: string): number => WORTH.indexOf(/ typ (\w+)/.exec(line)![1]!);
  const fit = lines.filter((line) => candidate(line, ufrag, attempt)).sort((one, other) => kind(one) - kind(other)).slice(0, MAX_CANDIDATES);
  const rest = lines.filter((line) => !line.startsWith('a=candidate:'));
  for (; fit.length; fit.pop()) {
    const text = checkSdp([...rest, ...fit, ''].join('\r\n'), op, attempt);
    if (text !== undefined && checkSdp(text, op, attempt) === text) return text;
  }
  return undefined;
}

/** The SDP written new from its checked values, or undefined. `attempt`: 1 direct, 2 through a passing PC. */
export function checkSdp(value: unknown, op: 'offer' | 'answer', attempt: 1 | 2): string | undefined {
  if (typeof value !== 'string' || /[^\x20-\x7e\r\n]/.test(value) || value.length + (value.match(/[\r\n]/g)?.length ?? 0) > MAX_SDP) return undefined;
  const lines = value.replace(/\r?\n$/, '').split(/\r?\n/);
  if (lines[0] !== 'v=0' || !/^o=- \d{1,20} \d{1,10} IN IP4 (?:0\.0\.0\.0|127\.0\.0\.1)$/.test(lines[1] ?? '') || lines[2] !== 's=-' || lines[3] !== 't=0 0') return undefined;
  const optional = new Set(['a=group:BUNDLE 0', 'a=extmap-allow-mixed', 'a=msid-semantic:WMS *', 'a=msid-semantic: WMS']);
  let at = 4;
  while (optional.delete(lines[at] ?? '')) at++;
  const [, port] = /^m=application (\d{1,5}) UDP\/DTLS\/SCTP webrtc-datachannel$/.exec(lines[at++] ?? '') ?? [];
  const [, family, address] = /^c=IN IP([46]) (\S{2,45})$/.exec(lines[at++] ?? '') ?? [];
  if (!port || !isPort(port) || !address || ipKind(address) !== Number(family)) return undefined;
  const fields = new Map<string, string>();
  const candidates: string[] = [];
  for (const line of lines.slice(at)) {
    if (line.startsWith('a=candidate:')) { candidates.push(line); continue; }
    const name = FIELD.exec(line)?.[1]!.split(':', 1)[0];
    if (name === undefined || fields.has(name)) return undefined;
    fields.set(name, line);
  }
  if (!candidates.length || candidates.length > MAX_CANDIDATES || !NEEDED.every((name) => fields.has(name))) return undefined;
  if ((fields.get('setup') === 'a=setup:actpass') !== (op === 'offer')) return undefined;
  const ufrag = fields.get('ice-ufrag')!.slice('a=ice-ufrag:'.length);
  const clean = candidates.map((line) => candidate(line, ufrag, attempt));
  if (!clean.every((line) => line !== undefined)) return undefined;
  return [
    'v=0', lines[1], 's=-', 't=0 0', 'a=group:BUNDLE 0', 'm=application 9 UDP/DTLS/SCTP webrtc-datachannel', 'c=IN IP4 0.0.0.0',
    ...NEEDED.map((name) => fields.get(name)), ...(fields.has('max-message-size') ? [fields.get('max-message-size')] : []),
    ...clean, 'a=end-of-candidates', '',
  ].join('\r\n');
}
