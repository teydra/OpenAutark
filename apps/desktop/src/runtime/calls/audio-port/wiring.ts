// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.9, package P4): wires the Audio Port – other apps on this PC send and
// hear a call's audio over ws://127.0.0.1 (PCM16 24 kHz, server.ts) – into today's calls (runtime/calls/wiring.ts
// createCalls calls wireAudioPort last; stopCalls calls stopAudioPort). It listens while settings.calls.audioPort is on
// (off by default), on calls.audioPortNumber or a free port, and follows the switch at once. Its token lives in the
// secrets catalog (AUDIO_PORT_SECRET), made on first use; calls.audioPort {rotate} makes a new one.
// Owns: that wiring, the port's lifetime and its token. Never: the port's protocol (server.ts), another package's wiring.

import { randomBytes } from 'node:crypto';
import type { RuntimeServices } from '../../contracts.ts';
import { SYSTEM_ID } from '../../../shared/ids.ts';
import type { CallParts } from '../wiring.ts';
import { voiceCallsOf } from '../voice/wiring.ts';
import { AudioPortServer } from './server.ts';

/** The catalog entry holding the Audio Port's token. */
export const AUDIO_PORT_SECRET = 'autark-audio-port';

interface Port { server: AudioPortServer | null; starting: Promise<void> | null; off: () => void; services: RuntimeServices; calls: CallParts }

const ports = new WeakMap<object, Port>();

const settingOn = (s: RuntimeServices) => { try { const calls = s.settings.get().calls; return { on: calls?.audioPort === true, number: calls?.audioPortNumber }; } catch { return { on: false, number: undefined }; } };

/** The port's token from the catalog; a new one when there is none or `rotate`. */
async function token(s: RuntimeServices, rotate = false): Promise<string> {
  if (!rotate) {
    const known = (() => { try { return s.secrets.list().some((secret) => secret.id === AUDIO_PORT_SECRET); } catch { return false; } })();
    if (known) { try { const value = await s.secrets.use(AUDIO_PORT_SECRET, SYSTEM_ID, '127.0.0.1'); if (value) return value; } catch { /* make a new one */ } }
  }
  const value = randomBytes(24).toString('base64url');
  await s.secrets.save({ id: AUDIO_PORT_SECRET, label: 'Autark Audio Port token', kind: 'token', value, description: 'Lets apps on this PC send and hear call audio on the Audio Port (ws://127.0.0.1…/calls/audio). Settings › Calls shows it; rotate it there.', route: 'autark' });
  return value;
}

function follow(port: Port): void {
  const { on, number } = settingOn(port.services);
  const listening = port.server && port.server.port && (number === undefined || port.server.port === number);
  if (on && (listening || port.starting)) return;
  if (!on || (port.server && !listening)) { port.server?.close(); port.server = null; }
  if (!on) return;
  const server = new AudioPortServer({ services: () => port.services, log: port.calls.log, realtime: port.calls.realtime, voice: () => voiceCallsOf(port.services), token: () => token(port.services) });
  port.starting = server.listen(number ?? 0).then(() => { port.server = server; }, (error: unknown) => {
    try { port.services.log.warn('audio port did not open', { error: String(error) }); } catch { /* no log */ }
  }).finally(() => { port.starting = null; });
}

/** Opens the Audio Port when settings.calls.audioPort is on, and follows the switch. */
export function wireAudioPort(services: object, calls: CallParts): void {
  const s = services as RuntimeServices;
  const port: Port = { server: null, starting: null, off: () => undefined, services: s, calls };
  ports.set(services, port);
  try { port.off = s.bus.on('settings.updated', () => follow(port)); } catch { /* no bus in tests */ }
  follow(port);
}

/** Closes the Audio Port. */
export function stopAudioPort(services: object): void {
  const port = ports.get(services);
  if (!port) return;
  port.off();
  port.server?.close();
  port.server = null;
  ports.delete(services);
}

/** calls.audioPort: whether it listens, its address and (for this PC's own owner connection) its token; rotate makes a new token. */
export async function audioPortInfo(services: object, options: { rotate?: boolean; withToken: boolean }): Promise<{ on: boolean; url?: string; token?: string }> {
  const port = ports.get(services);
  if (!port) return { on: false };
  await port.starting;
  const value = options.rotate ? await token(port.services, true) : options.withToken ? await token(port.services) : undefined;
  const server = port.server;
  return { on: !!server, ...(server ? { url: server.url } : {}), ...(value ? { token: value } : {}) };
}
