// The ring for a locked iPhone: one empty push to Apple's call service (APNs, VoIP), signed with this server's own key.
// Owns: the key from the environment, the HTTP/2 connections to Apple, the signed provider token and what Apple's answer
// means. Never: storing or logging a device token, or sending anything but the fixed empty body – no name, reason, chat,
// call id or time limit passes here; the iPhone asks its PCs itself.

import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { connect, constants, type ClientHttp2Session, type ClientHttp2Stream } from 'node:http2';

export const RING_TOPIC = 'com.teydralab.autark.voip';
export const RING_BODY = '{"aps":{}}';
const HOSTS = { production: 'https://api.push.apple.com', sandbox: 'https://api.sandbox.push.apple.com' };
/** Apple takes a provider token for an hour and refuses a new one more often than every 20 minutes. */
const SIGNED_MS = 45 * 60_000;
const ANSWER_MS = 5_000;

export type RingEnv = keyof typeof HOSTS;
/** gone: Apple says the token is dead; busy: Apple's own limit. */
export type RingOutcome = 'ok' | 'gone' | 'busy' | 'failed';

export interface Rings {
  send(token: string, env: RingEnv): Promise<RingOutcome>;
  close(): void;
}

/** A token is 32 bytes today; Apple asks not to rely on that. Lowercase hex only: it becomes part of a path. */
export const isRingToken = (value: unknown): value is string => typeof value === 'string' && value.length % 2 === 0 && /^[0-9a-f]{64,200}$/.test(value);
export const isRingEnv = (value: unknown): value is RingEnv => value === 'sandbox' || value === 'production';

export interface RingsOptions {
  /** The APNs auth key (.p8): EC P-256. */
  key: KeyObject;
  keyId: string;
  teamId: string;
  log?: (message: string, data?: Record<string, number | string>) => void;
  now?: () => number;
  /** A stand-in for Apple (tests). Never from the environment or a client. */
  hosts?: Record<RingEnv, string>;
  answerMs?: number;
}

export function createRings(options: RingsOptions): Rings {
  const now = options.now ?? Date.now;
  const log = options.log ?? (() => undefined);
  const hosts = options.hosts ?? HOSTS;
  const sessions = new Map<RingEnv, ClientHttp2Session>();
  let signed: { text: string; at: number } | undefined;
  let closed = false;

  function providerToken(): string {
    const at = now();
    if (!signed || at - signed.at >= SIGNED_MS) {
      const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const data = `${part({ alg: 'ES256', kid: options.keyId })}.${part({ iss: options.teamId, iat: Math.floor(at / 1000) })}`;
      signed = { text: `${data}.${sign('sha256', Buffer.from(data), { key: options.key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`, at };
    }
    return signed.text;
  }

  function sessionTo(env: RingEnv): ClientHttp2Session {
    const held = sessions.get(env);
    if (held && !held.closed && !held.destroyed) return held;
    const session = connect(hosts[env]);
    const forget = () => { if (sessions.get(env) === session) sessions.delete(env); };
    session.on('error', forget);
    session.on('close', forget);
    session.on('goaway', forget);
    sessions.set(env, session);
    return session;
  }

  /** Apple's answer; undefined: none came, and the connection is thrown away (it may have died quietly). */
  function post(token: string, env: RingEnv): Promise<{ status: number; reason: string } | undefined> {
    return new Promise((resolve) => {
      let session: ClientHttp2Session;
      let request: ClientHttp2Stream;
      try {
        session = sessionTo(env);
        request = session.request({
          ':method': 'POST',
          ':path': `/3/device/${token}`,
          authorization: `bearer ${providerToken()}`,
          'apns-push-type': 'voip',
          'apns-topic': RING_TOPIC,
          'apns-priority': '10',
          'apns-expiration': '0',
          'content-type': 'application/json',
        });
      } catch {
        sessions.delete(env);
        resolve(undefined);
        return;
      }
      let status = 0;
      let text = '';
      request.setEncoding('utf8');
      request.on('response', (headers) => { status = Number(headers[':status']); });
      request.on('data', (chunk: string) => { if (text.length < 1000) text += chunk; });
      request.on('error', () => undefined);
      const settle = () => {
        clearTimeout(timer);
        if (!status) session.destroy();
        resolve(status ? { status, reason: reasonOf(text) } : undefined);
      };
      request.on('close', settle);
      // A clock of its own: a request still waiting for its connection never closes, so the stream's timeout would not end it.
      const timer = setTimeout(() => { request.close(constants.NGHTTP2_CANCEL); settle(); }, options.answerMs ?? ANSWER_MS);
      request.end(RING_BODY);
    });
  }

  return {
    async send(token, env) {
      if (closed) return 'failed';
      // Once more on a fresh connection when nothing came back. A push that arrived twice the app sorts out itself.
      const answer = await post(token, env) ?? (closed ? undefined : await post(token, env));
      if (answer?.status === 200) return 'ok';
      if (answer?.status === 410 || (answer?.status === 400 && answer.reason === 'BadDeviceToken')) return 'gone';
      if (answer?.status === 429) return 'busy';
      log('a ring did not reach Apple', answer ? { status: answer.status, reason: answer.reason } : { reason: 'no answer' });
      return 'failed';
    },
    close() {
      closed = true;
      for (const session of sessions.values()) session.destroy();
      sessions.clear();
    },
  };
}

/** Apple's one word for a refusal (e.g. BadDeviceToken); anything else is not repeated. */
function reasonOf(text: string): string {
  try {
    const { reason } = JSON.parse(text) as { reason?: unknown };
    return typeof reason === 'string' && /^[A-Za-z]{1,40}$/.test(reason) ? reason : '';
  } catch { return ''; }
}

/** The .p8 file as its text, its text in base64, or its bare base64 body. */
function keyOf(value: string): KeyObject | undefined {
  try {
    let text = value.trim();
    let key: KeyObject | undefined;
    if (!text.includes('-----BEGIN')) {
      const bytes = Buffer.from(text, 'base64');
      text = bytes.toString('utf8');
      if (!text.includes('-----BEGIN')) key = createPrivateKey({ key: bytes, format: 'der', type: 'pkcs8' });
    }
    key ??= createPrivateKey(text.replaceAll('\\n', '\n')); // some hosts keep a value on one line
    return key.asymmetricKeyType === 'ec' && key.asymmetricKeyDetails?.namedCurve === 'prime256v1' ? key : undefined;
  } catch { return undefined; } // the error could quote what was given: it goes nowhere
}

/** The sender the environment names (RELAY_APNS_*), or none: this server then rings no iPhone, and says why once. */
export function ringsFromEnv(env: Record<string, string | undefined>, log: (message: string, data?: Record<string, number | string>) => void = () => undefined): Rings | undefined {
  const names = ['RELAY_APNS_KEY', 'RELAY_APNS_KEY_ID', 'RELAY_APNS_TEAM_ID'];
  const missing = names.filter((name) => !env[name]?.trim());
  if (missing.length === names.length) return undefined;
  const off = (why: string) => { log(`${why}: no iPhone rings`); return undefined; };
  if (missing.length) return off(`RELAY_APNS_KEY, RELAY_APNS_KEY_ID and RELAY_APNS_TEAM_ID belong together, ${missing.join(' and ')} missing`);
  const key = keyOf(env.RELAY_APNS_KEY!);
  if (!key) return off('RELAY_APNS_KEY is no Apple push key (.p8, as text or base64)');
  const keyId = env.RELAY_APNS_KEY_ID!.trim();
  const teamId = env.RELAY_APNS_TEAM_ID!.trim();
  if (![keyId, teamId].every((id) => /^[A-Z0-9]{10}$/.test(id))) return off('RELAY_APNS_KEY_ID and RELAY_APNS_TEAM_ID are ten capital letters or digits each');
  return createRings({ key, keyId, teamId, log });
}
