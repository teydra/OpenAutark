// A STUN server on this PC: it tells a browser the address it is seen at. A page without a microphone hides its own addresses
// (mDNS names), so without one a guest's browser has nothing to offer; on the internet DEFAULT_STUN (shared/model/relay.ts) answers.
//   const stun = await localStun(); stun.url; stun.close();
// Owns: the answer to a binding request. Never: a relay (TURN).
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { ATTR, METHOD, addressBytes, build, parse, writeAddress } from '../../../src/runtime/calls/relay/stun.ts';

export async function localStun() {
  const own = Object.values(networkInterfaces()).flat().find((one) => one.family === 'IPv4' && !one.internal)?.address ?? '127.0.0.1';
  const socket = createSocket('udp4');
  socket.on('message', (data, from) => {
    const asked = parse(data);
    if (asked?.kind !== 'request' || asked.method !== METHOD.binding) return;
    socket.send(build('success', METHOD.binding, asked.id, [[ATTR.mapped, writeAddress(addressBytes(from.address), from.port, asked.id)]]), from.port, from.address);
  });
  await new Promise((resolve) => { socket.bind(0, own, resolve); });
  return { url: 'stun:' + own + ':' + socket.address().port, close: () => socket.close() };
}
