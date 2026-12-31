// Same UDP socket asks several STUN servers: one mapped port = endpoint-independent mapping; different ports = symmetric NAT. Prints no address.
import dgram from 'node:dgram'; import { randomBytes } from 'node:crypto'; import { lookup } from 'node:dns/promises';
const servers = [['stun.cloudflare.com', 3478], ['stun.l.google.com', 19302], ['stun1.l.google.com', 19302], ['stun.nextcloud.com', 3478]];
const s = dgram.createSocket('udp4'); await new Promise((r) => s.bind(0, r)); const got = new Map();
s.on('message', (m) => { const id = m.subarray(8, 20).toString('hex'); for (let i = 20; i + 4 <= m.length;) { const type = m.readUInt16BE(i), len = m.readUInt16BE(i + 2); if (type === 0x0020) got.set(id, { port: m.readUInt16BE(i + 6) ^ 0x2112, ip: m.readUInt32BE(i + 8) }); i += 4 + len + ((4 - len % 4) % 4); } });
const asked = [];
for (const [host, port] of servers) { try { const { address } = await lookup(host, 4); const id = randomBytes(12); const q = Buffer.concat([Buffer.from([0, 1, 0, 0, 0x21, 0x12, 0xa4, 0x42]), id]); asked.push(id.toString('hex')); for (let k = 0; k < 3; k++) { s.send(q, port, address); await new Promise((r) => setTimeout(r, 250)); } } catch { asked.push('none'); } }
await new Promise((r) => setTimeout(r, 1500));
const all = asked.map((id) => got.get(id)).filter(Boolean); const ports = new Set(all.map((x) => x.port)), ips = new Set(all.map((x) => x.ip));
console.log(`REVIEWER-E2E nat: ${all.length} of ${servers.length} answered, ${ports.size} mapped ports, ${ips.size} outside addresses, own port kept: ${all.some((x) => x.port === s.address().port)}`); s.close();
