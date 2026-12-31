// What the app itself sent and heard over UDP, from a `tcpdump -w` file of the Mac under the Simulator: one block per own port with ICE
// or STUN packets, times and counts only. Outside addresses become A, B …, their ports A1, A2 …; no address is printed.
// usage: node udp-lines.mjs <pcap file>
import { readFileSync } from 'node:fs';

const file = readFileSync(process.argv[2]);
const little = file.readUInt32LE(0) === 0xa1b2c3d4;
if (!little || file.readUInt32LE(20) !== 1) throw new Error('not a little-endian Ethernet pcap file');
const COOKIE = 0x2112a442;
const KIND = { 1: 'ask', 257: 'ok', 273: 'error', 17: 'note' };
const rows = [];
for (let at = 24; at + 16 <= file.length;) {
  const t = file.readUInt32LE(at) * 1000 + Math.floor(file.readUInt32LE(at + 4) / 1000);
  const size = file.readUInt32LE(at + 8);
  const p = file.subarray(at + 16, at + 16 + size);
  at += 16 + size;
  if (p.length < 42 || p.readUInt16BE(12) !== 0x0800 || p[23] !== 17) continue; // IPv4 and UDP
  const ip = 14 + (p[14] & 15) * 4;
  const body = p.subarray(ip + 8);
  const stun = body.length >= 20 && body[0] < 4 && body.readUInt32BE(4) === COOKIE;
  rows.push({
    t, src: p.subarray(26, 30).join('.'), dst: p.subarray(30, 34).join('.'), sp: p.readUInt16BE(ip), dp: p.readUInt16BE(ip + 2),
    kind: stun ? KIND[body.readUInt16BE(0)] ?? 'stun' : 'data',
  });
}
// the Mac's own address: the one most packets come from or go to
const seen = {};
for (const r of rows) for (const a of [r.src, r.dst]) seen[a] = (seen[a] ?? 0) + 1;
const own = Object.entries(seen).sort((a, b) => b[1] - a[1])[0]?.[0];
const ports = new Map();
for (const r of rows) {
  const out = r.src === own;
  const mine = out ? r.sp : r.dp;
  if (!ports.has(mine)) ports.set(mine, []);
  ports.get(mine).push({ t: r.t, way: out ? 'out' : 'in', kind: r.kind, to: out ? r.dst : r.src, port: out ? r.dp : r.sp });
}
const names = new Map();
const name = (a, p) => {
  if (p === 3478 || p === 19302) return 'STUN server';
  if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a)) return 'home';
  if (/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a)) return 'vpn';
  let e = names.get(a);
  if (!e) names.set(a, e = { n: String.fromCharCode(65 + names.size), ports: [] });
  if (!e.ports.includes(p)) e.ports.push(p);
  return e.n + (e.ports.indexOf(p) + 1);
};
let block = 0;
for (const part of ports.values()) {
  if (!part.some((r) => r.kind !== 'data')) continue;
  const start = part[0].t;
  console.log(`OWN PORT ${++block}, first packet at ${new Date(start).toISOString().slice(11, 23)} UTC, last after ${part.at(-1).t - start} ms`);
  const sums = new Map();
  for (const r of part) {
    const key = `${r.way.padEnd(3)} ${r.kind.padEnd(5)} ${name(r.to, r.port)}`;
    if (!sums.has(key)) sums.set(key, []);
    sums.get(key).push(r.t - start);
  }
  for (const [key, at] of sums) console.log(`  ${key}  ${at.length}x at ${at.slice(0, 9).join(',')}${at.length > 9 ? ` … ${at.at(-1)}` : ''} ms`);
}
// One try of the app = the own ports that ask a STUN server within the same half second (one per network of the Mac). In: data (DTLS)
// came back on one of them. The app repeats a lost try, so the lost ones before an "in" belong to the same step.
const tries = [];
for (const part of [...ports.values()].filter((p) => p.some((r) => r.kind !== 'data' && r.way === 'out')).sort((a, b) => a[0].t - b[0].t)) {
  let one = tries.at(-1);
  if (!one || part[0].t - one.from > 500) tries.push(one = { from: part[0].t, to: part.at(-1).t, in: false });
  one.to = Math.max(one.to, part.at(-1).t);
  if (part.some((r) => r.kind === 'data' && r.way === 'in')) one.in = true;
}
let step = [], nr = 0;
const tell = () => console.log(`STEP ${++nr}: ${step.length} ${step.length === 1 ? 'try' : 'tries'}, ${step.filter((x) => !x.in).length} lost, from ${new Date(step[0].from).toISOString().slice(11, 21)} UTC, ${step.map((x) => `${x.in ? 'in' : 'lost'} ${((x.to - x.from) / 1000).toFixed(1)} s`).join(', ')}`);
for (const one of tries) { step.push(one); if (one.in) { tell(); step = []; } }
if (step.length) tell();
console.log(`TRIES ${tries.length} in all, ${tries.filter((x) => !x.in).length} lost, ${tries.filter((x) => x.in).length} connections opened`);
if (!block) console.log(`no STUN or ICE packet among ${rows.length} UDP packets`);
