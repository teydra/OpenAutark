// The file of ice-tap.mjs as one timeline per try, without any address: outside addresses become A, B …, their ports A1, A2 …
// usage: node ice-lines.mjs <tap file> [since ms] [until ms]
import { readFileSync } from 'node:fs';

const [file, since = 0, until = Infinity] = process.argv.slice(2);
const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.t >= Number(since) && r.t <= Number(until));
const near = (a) => (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a) ? 'home' : /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a) ? 'vpn' : /^(127\.|::1)/.test(a) ? 'self' : a.includes(':') ? 'v6' : a.endsWith('.local') ? 'mdns' : undefined);
const LEAD = 3000; // the caller gathers before it sends its offer
const offers = rows.filter((r) => r.kind === 'offer');
offers.forEach((offer, i) => {
  const lead = offer.way === 'out' ? LEAD : 0;
  const part = rows.filter((r) => r.t >= offer.t - lead && r.t < Math.min((offers[i + 1]?.t ?? Infinity) - lead, offer.t + 20_000));
  const names = new Map();
  const name = (a, p) => {
    if (near(a)) return near(a);
    let e = names.get(a);
    if (!e) names.set(a, e = { n: String.fromCharCode(65 + names.size), ports: [] });
    if (!e.ports.includes(p)) e.ports.push(p);
    return e.n + (e.ports.indexOf(p) + 1);
  };
  const say = (list) => {
    const count = {};
    for (const c of list) { const k = `${c.net}/${c.typ}/${near(c.to) ?? 'outside'}`; count[k] = (count[k] ?? 0) + 1; }
    return Object.entries(count).map(([k, n]) => `${n}x ${k}`).join(', ') || 'none';
  };
  const answer = part.find((r) => r.kind === 'answer');
  console.log(`TRY ${i + 1} at ${new Date(offer.t).toISOString().slice(11, 23)} offer ${offer.way}: ${say(offer.list)}`);
  console.log(`  answer ${answer ? `${answer.way} after ${answer.t - offer.t} ms: ${say(answer.list)}` : 'none'}`);
  for (const r of [offer, answer]) if (r) for (const c of r.list) if (c.typ === 'srflx') console.log(`  ${r.kind} names outside ${name(c.to, c.port)}`);
  const sums = new Map();
  for (const r of part) {
    if (r.list) continue;
    const key = `${r.way.padEnd(3)} ${r.kind.padEnd(5)} ${name(r.to, r.port)}`;
    const at = sums.get(key) ?? [];
    at.push(r.t - offer.t);
    sums.set(key, at);
  }
  for (const [key, at] of sums) if (!/ (self|v6)$/.test(key)) console.log(`  ${key}  ${at.length}x at ${at.slice(0, 9).join(',')}${at.length > 9 ? ' …' : ''} ms`);
});
