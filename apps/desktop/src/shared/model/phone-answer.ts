// 3.1.161: the AI answers the person's phone calls (workspace PHONE-ANSWER-DESIGN.md, Konrad 10.12.2026: no settings
// screen – an agent tool, call.phone, sets it up). The one checked-in shape of settings.json `calls.phone`, the
// fields the setup skill reads (devices/phone-calls), the generated ones it never asks for, and the carrier codes that send
// the person's missed calls to the receiving number. A door into this PC: it never travels to another PC
// (settings-scope.ts: 'here') – the PC where it is set is the one that answers.
// Owns: that shape, its defaults and the code plan. Never: a secret value (authTokenRef is a secret:// handle), I/O.

/** Providers with a shipped adapter. Others (Telnyx, Vonage, Plivo, SIP) present the same seam later. */
export const PHONE_PROVIDERS = ['twilio'] as const;
export type PhoneProvider = typeof PHONE_PROVIDERS[number];

/** The languages of the fixed announcements (disclosure, unavailable). */
export const PHONE_LANGUAGES = ['de', 'en'] as const;
export type PhoneLanguage = typeof PHONE_LANGUAGES[number];

export const PHONE_HANDLING = ['agent', 'message-only'] as const;
export type PhoneHandling = typeof PHONE_HANDLING[number];

/** settings.json calls.phone. Off by default; every field optional in the file. */
export interface PhoneAnswerSettings {
  /** Incoming calls: the AI answers. Off (default): every call gets the fixed unavailable announcement. */
  answer?: boolean;
  /** Absent in older installations: keep taking messages, without transcripts or tool use. */
  handling?: PhoneHandling;
  /** The one agent whose voice answers; no substitute when it is gone. */
  agentId?: string;
  /** Owner's advice for the answering agent, not a greeting to read out. */
  guidance?: string;
  /** Requested no-answer delay for the carrier code, not the carrier's current rule. */
  ringSeconds?: number;
  /** Allowed hours on this PC's clock, start inclusive, end exclusive, overnight wraps; absent: all day. */
  hours?: { from: string; to: string };
  /** The announcements' language; absent: this PC's display language when German, else English. */
  language?: PhoneLanguage;
  provider?: PhoneProvider;
  /** The number callers reach (E.164), owned by the person's own provider account. */
  receivingNumber?: string;
  /** Twilio: the account the number belongs to (AC…). An id, not a secret. */
  accountSid?: string;
  /** Twilio: the Auth Token as a secret:// handle (never an API key secret) – checks every request's signature. */
  authTokenRef?: string;
  /** The public HTTPS origin in front of this PC's phone port (an ingress or tunnel), e.g. https://example.org. */
  publicUrl?: string;
  /** Generated, read-only: the route in the webhook's path (128 bit, base64url). */
  routeId?: string;
  /** Generated, read-only: this PC's phone port on 127.0.0.1, picked once on the first set so a tunnel to it holds. */
  port?: number;
}

export const E164 = /^\+[1-9]\d{6,14}$/;
export const TWILIO_ACCOUNT_SID = /^AC[0-9a-fA-F]{32}$/;
export const ROUTE_ID = /^[A-Za-z0-9_-]{22}$/;
export const SECRET_HANDLE = /^secret:\/\/[A-Za-z0-9_.:-]{1,120}$/;
/** The public origin in front of the phone port: https, a host, no path. */
export const HTTPS_ORIGIN = /^https:\/\/[^/?#\s]+$/;
export const HOUR = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The webhook path Twilio posts a call to, and the stream path prefix of one call. */
export const voicePath = (routeId: string): string => `/t/${routeId}/voice`;
export const streamPath = (routeId: string, binding: string): string => `/t/${routeId}/stream/${binding}`;

/** The probe path that proves the public address reaches this PC's phone port (one-time token). */
export const probePath = (routeId: string, token: string): string => `/t/${routeId}/probe/${token}`;

/** A quick tunnel's address changes on every restart – the webhook then dies without a sign. */
export const QUICK_TUNNEL = /\.trycloudflare\.com$/i;

/** No-answer timer the carrier waits before it forwards (GSM: 5–30 s in 5 s steps). */
export const RING_SECONDS_DEFAULT = 20;
export const RING_SECONDS: readonly number[] = [5, 10, 15, 20, 25, 30];
export const PHONE_GUIDANCE_MAX = 2000;

export interface ForwardCode {
  purpose: 'no-answer' | 'busy' | 'unreachable';
  set: string; check: string; erase: string;
  /** The same codes as tel: links for phone.open {url} – the dialer opens prefilled. */
  setLink: string; checkLink: string; eraseLink: string;
}

/** A code as a tel: link ('#' is %23 in a URI). */
export const telLink = (code: string): string => `tel:${code.replace(/#/g, '%23')}`;

/**
 * How a code reaches the person's Android phone with their one confirm: phone.open with its tel: link opens the dialer
 * with the code prefilled (ACTION_DIAL) and the person's tap on Call is the confirm. An agent never presses Call on a code
 * that sets or erases a rule; a check code (*#61#) only reads.
 */
export const DIAL_WITH_CONFIRM = 'phone.open {url: the tel: link} on the person\'s Android phone – the dialer opens with the code prefilled; the person taps Call';

/**
 * The standard GSM codes (3GPP TS 22.030) that send missed calls to `target`, each with its check and erase code – the
 * person's line may differ (carrier, tariff, landline); the setup skill saves the old rules first (forwarding.md).
 * The number goes in as 00… : a prefilled dialer (Samsung, seen 10.12.2026) silently drops a '+' inside a code.
 */
export function forwardCodes(target: string, seconds = RING_SECONDS_DEFAULT): ForwardCode[] | undefined {
  if (!E164.test(target)) return undefined;
  const number = `00${target.slice(1)}`;
  const timer = Math.min(30, Math.max(5, Math.round(seconds / 5) * 5));
  const one = (purpose: ForwardCode['purpose'], service: string, set: string): ForwardCode =>
    ({ purpose, set, check: `*#${service}#`, erase: `##${service}#`, setLink: telLink(set), checkLink: telLink(`*#${service}#`), eraseLink: telLink(`##${service}#`) });
  return [
    one('no-answer', '61', `**61*${number}**${timer}#`),
    one('busy', '67', `**67*${number}#`),
    one('unreachable', '62', `**62*${number}#`),
  ];
}
