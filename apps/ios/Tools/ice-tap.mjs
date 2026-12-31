// Diagnosis only, loaded with NODE_OPTIONS=--import=<this file>: writes when a direct try's descriptions and UDP packets come and go,
// one JSON line each, into the file ICE_TAP names. That file holds addresses and never leaves the machine (ice-lines.mjs prints none).
import dgram from 'node:dgram';
import { appendFileSync } from 'node:fs';

const file = process.env.ICE_TAP;
if (file) {
  let rows = [];
  const { parse, stringify } = JSON;
  const flush = () => { const out = rows; rows = []; try { appendFileSync(file, out.map((r) => stringify(r) + '\n').join('')); } catch { /* diagnosis only */ } };
  const put = (row) => { if (!rows.length) setTimeout(flush, 200).unref(); rows.push({ t: Date.now(), ...row }); };
  process.on('exit', flush);
  const kind = (b) => (b.length >= 20 && b[0] < 4 && b.readUInt32BE(4) === 0x2112a442 ? ({ 1: 'ask', 257: 'ok', 273: 'error', 17: 'note' }[b.readUInt16BE(0)] ?? 'stun') : 'data');
  const local = (s) => { try { return s.address().port; } catch { return 0; } };

  const send = dgram.Socket.prototype.send;
  dgram.Socket.prototype.send = function (...args) {
    try {
      const at = args.findIndex((a, i) => i > 0 && typeof a === 'string');
      if (Buffer.isBuffer(args[0]) && at > 0) put({ way: 'out', kind: kind(args[0]), from: local(this), to: args[at], port: args[at - 1] });
    } catch { /* diagnosis only */ }
    return send.apply(this, args);
  };
  const emit = dgram.Socket.prototype.emit;
  dgram.Socket.prototype.emit = function (name, ...args) {
    try { if (name === 'message' && args[1]) put({ way: 'in', kind: kind(args[0]), from: local(this), to: args[1].address, port: args[1].port }); } catch { /* same */ }
    return emit.call(this, name, ...args);
  };

  const seen = (value, way) => {
    if (value?.t !== 'intro' || typeof value.sdp !== 'string') return;
    const list = value.sdp.split(/\r?\n/).filter((l) => l.startsWith('a=candidate:')).map((l) => l.split(/\s+/)).map((p) => ({ typ: p[7], net: p[2].toLowerCase(), to: p[4], port: Number(p[5]) }));
    put({ way, kind: value.op, list });
  };
  JSON.parse = function (text, ...rest) {
    const value = parse(text, ...rest);
    try { if (typeof text === 'string' && text.length < 40_000 && text.includes('"intro"')) seen(value, 'in'); } catch { /* same */ }
    return value;
  };
  JSON.stringify = function (value, ...rest) {
    try { if (value?.t === 'intro') seen(value, 'out'); } catch { /* same */ }
    return stringify(value, ...rest);
  };
}
