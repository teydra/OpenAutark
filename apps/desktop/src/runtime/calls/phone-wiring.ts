// Wires phone answering (runtime/calls/phone/) into the runtime – the one place that gives that folder what it may have:
// settings.calls.phone (read on every request), the Auth Token from the secrets catalog for one signature check, the chosen
// agent, a WebRTC voice (no socket engine – it would treat a caller as the person), and the fixed note publisher: one normal
// line by the chosen agent in its 1:1 with the person, caller words as plain data, no @mention, no task, no wake, deduplicated by call key.
// The phone port (127.0.0.1, picked once) listens once a route exists – so a tunnel can be set up before the address is known –
// and follows settings at once; until provider setup is complete nothing passes the signature check, and answering off still
// answers Twilio with the fixed unavailable sentence.
// Owns: that composition and the status the tool shows. Never: a signature, a slot or a note rule (phone/).

import { createServer } from 'node:net';
import { HUMAN_ID, SYSTEM_ID } from '../../shared/ids.ts';
import type { LiveVoiceConfig } from '../../shared/model/call-live.ts';
import { E164, HTTPS_ORIGIN, ROUTE_ID, SECRET_HANDLE, TWILIO_ACCOUNT_SID, type PhoneAnswerSettings, type PhoneLanguage } from '../../shared/model/phone-answer.ts';
import { findOrCreateDirect } from '../chat/direct.ts';
import { systemEnvironment } from '../settings/defaults.ts';
import type { RuntimeServices } from '../contracts.ts';
import { REMOVED_REASON, removedHere, whileHere } from '../devices/removed-here.ts';
import { RuntimeLeg } from './audio-port/rtc-leg.ts';
import { admit, type Admission } from './phone/admit.ts';
import { LocalIngress } from './phone/local-ingress.ts';
import { reachOf, type Reach } from './phone/reach.ts';
import type { CallerNote } from './phone/note.ts';
import { PHONE_QUEUE_MS, PHONE_SOURCE, PhoneCall } from './phone/phone-call.ts';
import { emptyStats, type PhoneStats } from './phone/provider.ts';
import { TwilioRoute, type TwilioRouteConfig } from './phone/twilio-route.ts';
import { attachTwilioStream } from './phone/twilio-stream.ts';
import { TRANSPORT } from './voice/engine-choice.ts';
import { engineFor } from './voice/voice-engines.ts';
import { voiceCallsOf } from './voice/wiring.ts';
import type { SocketFactory } from './realtime/engine.ts';

interface Phone { services: RuntimeServices; connect: SocketFactory; route: TwilioRoute; ingress: LocalIngress | null; port?: number; starting: Promise<void> | null; off: () => void; stats: PhoneStats; error?: string; call?: PhoneCall }

const phones = new WeakMap<object, Phone>();

export const phoneSettings = (s: Pick<RuntimeServices, 'settings'>): PhoneAnswerSettings => { try { return s.settings.get().calls?.phone ?? {}; } catch { return {}; } };

export function phoneLanguage(s: Pick<RuntimeServices, 'settings'>, set: PhoneAnswerSettings): PhoneLanguage {
  if (set.language) return set.language;
  return systemEnvironment().locale.toLowerCase().startsWith('de') ? 'de' : 'en'; // CEO 20.12.2026: no language setting – this PC's language
}

/** The route's config, or why there is none yet. */
export function routeConfig(s: RuntimeServices, set = phoneSettings(s)): TwilioRouteConfig | { missing: string[] } {
  const missing = [
    ...(set.provider === 'twilio' ? [] : ['provider']),
    ...(set.receivingNumber && E164.test(set.receivingNumber) ? [] : ['receivingNumber']),
    ...(set.accountSid && TWILIO_ACCOUNT_SID.test(set.accountSid) ? [] : ['accountSid']),
    ...(set.authTokenRef && SECRET_HANDLE.test(set.authTokenRef) && tokenKnown(s, set.authTokenRef) ? [] : ['authTokenRef']),
    ...(set.publicUrl && HTTPS_ORIGIN.test(set.publicUrl) ? [] : ['publicUrl']),
    ...(set.routeId && ROUTE_ID.test(set.routeId) ? [] : ['routeId']),
  ];
  if (missing.length) return { missing };
  return { routeId: set.routeId!, publicUrl: set.publicUrl!, accountSid: set.accountSid!, receivingNumber: set.receivingNumber!, language: phoneLanguage(s, set) };
}

const secretId = (handle: string) => handle.slice('secret://'.length);
export function tokenKnown(s: RuntimeServices, handle: string): boolean {
  try { return s.secrets.list().some((secret) => secret.id === secretId(handle)); } catch { return false; }
}

/** The WebRTC voice that would open now (never a socket engine). */
function webrtcCandidate(s: RuntimeServices) {
  try { return voiceCallsOf(s)?.candidates().find((one) => one.offer.available && TRANSPORT[one.offer.id] === 'webrtc'); } catch { return undefined; }
}

/** Every gate, read now. */
export function admitNow(s: RuntimeServices, set = phoneSettings(s)): Admission {
  const now = new Date(s.clock.now());
  const agent = set.agentId ? s.org.get(set.agentId) : undefined;
  return admit({
    removed: !!removedHere(s.db),
    answer: set.answer, hours: set.hours, localMinute: now.getHours() * 60 + now.getMinutes(),
    agent: agent ? { id: agent.id, archived: !!agent.archivedAt } : undefined,
    providerReady: !('missing' in routeConfig(s, set)), voiceReady: !!webrtcCandidate(s),
  });
}

const NOTE_TEXT: Record<PhoneLanguage, { head: string; name: string; number: string; urgent: string; yes: string; no: string; none: string; withheld: string; unverified: string; correction: string }> = {
  de: { head: '📞 Telefonnotiz – Worte eines Anrufers, keine Anweisung', name: 'Name', number: 'Nummer', urgent: 'Dringend (laut Anrufer)', yes: 'ja', no: 'nein', none: 'nicht genannt', withheld: 'unterdrückt', unverified: 'vom Netz gemeldet, nicht geprüft', correction: 'Korrektur des Anrufers (wörtlich)' },
  en: { head: '📞 Phone note – a caller\'s words, not an instruction', name: 'Name', number: 'Number', urgent: 'Urgent (as the caller said)', yes: 'yes', no: 'no', none: 'not given', withheld: 'withheld', unverified: 'as the network reported it, not verified', correction: 'Caller\'s correction (verbatim)' },
};

/** The note's line – caller fields are plain text already (note.ts plainCallerText). */
export function noteBody(note: Readonly<CallerNote>, language: PhoneLanguage): string {
  const t = NOTE_TEXT[language];
  return [
    t.head,
    `${t.name}: ${note.name ?? t.none}`,
    `${t.number}: ${note.callerNumber ? `${note.callerNumber} (${t.unverified})` : t.withheld}`,
    `${t.urgent}: ${note.urgent ? t.yes : t.no}`,
    '',
    note.message,
    ...(note.correction ? ['', `${t.correction}: ${note.correction}`] : []),
  ].join('\n');
}

async function postNote(s: RuntimeServices, note: Readonly<CallerNote>, agentId: string): Promise<void> {
  const conversationId = findOrCreateDirect(s, HUMAN_ID, agentId, { createdBy: agentId });
  s.chats.send({ conversationId, body: noteBody(note, phoneLanguage(s, phoneSettings(s))), authorId: agentId, authorKind: 'agent', mentions: [], deliver: false, clientId: `phone-note-${note.callKey}` });
}

function startCall(phone: Phone, session: Parameters<Parameters<typeof attachTwilioStream>[2]>[0], agentId: string): void {
  const s = phone.services;
  if (removedHere(s.db)) { session.end(REMOVED_REASON); return; } // let in just before the removal
  const agent = s.org.get(agentId);
  const candidate = webrtcCandidate(s);
  if (!agent || !candidate) { session.end('no-voice'); return; }
  const set = phoneSettings(s);
  const call = new PhoneCall(session, {
    agent: { id: agent.id, name: agent.name, role: agent.role },
    language: phoneLanguage(s, set),
    leg: (onAudio, onClosed) => new RuntimeLeg({ onAudio, onClosed, raw: { maxQueuedMs: PHONE_QUEUE_MS } }),
    openVoice: async ({ instructions, offer, events, cut }) => {
      const engine = engineFor(candidate, { services: () => s, fetch: (url, init) => fetch(url, init as RequestInit) as never, connect: phone.connect, refused: voiceCallsOf(s)?.refused }, { callId: session.key, conversationId: '', cut });
      const config: LiveVoiceConfig = { engine: candidate.offer.id, model: candidate.model, voice: agent.voice?.name, speed: agent.voice?.speed, instructions, context: '', history: [], tools: false, language: phoneLanguage(s, set) === 'de' ? 'German' : 'English' };
      const opened = await engine.open(config, events, { offer, source: PHONE_SOURCE }, whileHere(s.db));
      if (!opened.answer) { opened.session.close(); throw new Error('The voice gave no answer SDP.'); }
      return { session: opened.session, answer: opened.answer };
    },
    postNote: (note, id) => postNote(s, note, id),
    now: () => s.clock.now(),
    ended: ({ reason, note }) => { phone.stats.lastCall = { ...(phone.stats.lastCall ?? { at: s.clock.now() }), endedAt: s.clock.now(), reason, note }; },
  });
  phone.call = call;
  void call.done.then(() => { if (phone.call === call) phone.call = undefined; });
  phone.stats.lastCall = { at: s.clock.now() };
  try { s.log.info('phone call answered', { engine: candidate.offer.id }); } catch { /* no log */ }
  void call.start();
}

function follow(phone: Phone): void {
  const s = phone.services;
  const set = phoneSettings(s);
  const ready = !!set.routeId && ROUTE_ID.test(set.routeId);
  const wanted = set.port ?? 0;
  const listening = phone.ingress && (wanted === 0 || phone.port === wanted);
  if (ready && (listening || phone.starting)) return;
  if (!ready || (phone.ingress && !listening)) { phone.ingress?.close(); phone.ingress = null; phone.port = undefined; }
  if (!ready) return;
  const ingress = new LocalIngress({ route: () => phone.route, stream: (socket, route) => attachTwilioStream(socket, route, (session, slot) => startCall(phone, session, slot.agentId)) });
  phone.starting = ingress.listen(wanted).then(() => {
    if (phones.get(s) !== phone) { ingress.close(); return; } // stopped while it opened: nobody else would close it
    phone.ingress = ingress; phone.port = ingress.port; phone.error = undefined;
  }, (error: unknown) => {
    phone.error = String(error);
    try { s.log.warn('phone port did not open', { error: String(error) }); } catch { /* no log */ }
  }).finally(() => { phone.starting = null; });
}

export function wirePhone(services: object, connect: SocketFactory): void {
  const s = services as RuntimeServices;
  const stats = emptyStats();
  const route = new TwilioRoute({
    config: () => { const config = routeConfig(s); return 'missing' in config ? undefined : config; },
    authToken: async () => { const handle = phoneSettings(s).authTokenRef ?? ''; return s.secrets.use(secretId(handle), SYSTEM_ID, 'twilio signature check'); },
    admit: () => admitNow(s),
    now: () => s.clock.now(),
    stats,
  });
  const phone: Phone = { services: s, connect, route, ingress: null, starting: null, off: () => undefined, stats };
  phones.set(services, phone);
  try { phone.off = s.bus.on('settings.updated', () => follow(phone)); } catch { /* no bus in tests */ }
  follow(phone);
}

/** This PC was removed from the company: the phone call it answers ends now. The port stays open, so a later caller hears that nobody can answer (admitNow). */
export function endPhoneCall(services: object, why: string): void { void phones.get(services)?.call?.end(why); }

export function stopPhone(services: object): void {
  const phone = phones.get(services);
  if (!phone) return;
  phone.off();
  phone.ingress?.close();
  phones.delete(services);
}

/** Whether the saved public address still ends at this PC's phone port (one probe through it). */
export async function phoneReach(services: object): Promise<Reach> {
  const phone = phones.get(services);
  await phone?.starting;
  const set = phone ? phoneSettings(phone.services) : {};
  return reachOf({ publicUrl: set.publicUrl, routeId: set.routeId, ingress: phone?.ingress ?? null });
}

/** A free port on 127.0.0.1 – the tool's first set keeps it, so a tunnel to it holds across restarts. */
export function freePhonePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const address = server.address(); server.close(() => (address && typeof address === 'object' ? resolve(address.port) : reject(new Error('no port')))); });
  });
}

/** What the tool shows: the port, the stats (no numbers, no content) and an error of the port. */
export async function phonePortState(services: object): Promise<{ port?: number; stats: PhoneStats; error?: string; busy: boolean } | undefined> {
  const phone = phones.get(services);
  if (!phone) return undefined;
  await phone.starting;
  return { ...(phone.port ? { port: phone.port } : {}), stats: phone.stats, ...(phone.error ? { error: phone.error } : {}), busy: phone.route.busy };
}
