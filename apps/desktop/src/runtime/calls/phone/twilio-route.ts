// One Twilio route on the answering PC: the voice webhook and the stream upgrade, each checked with Twilio's signature against
// the configured public URL (never a Host header), then AccountSid and the receiving number. Only a valid webhook reserves the
// one call slot, deduplicates retries by CallSid and issues a single-use stream path; the stream's START must match call,
// account and format before media flows. Every refusal is the same fixed TwiML; a bad signature or wrong route gets none.
// Slot states: pending → upgraded → active → free; a finished CallSid is kept briefly so a late retry cannot open a second call.
// Owns: those checks and the slot. Never: the voice, the note, settings or secrets (injected), an HTTP or WS server.

import { randomBytes } from 'node:crypto';
import type { PhoneHandling, PhoneLanguage } from '../../../shared/model/phone-answer.ts';
import { voicePath, streamPath } from '../../../shared/model/phone-answer.ts';
import type { Admission } from './admit.ts';
import { countRefusal, type PhoneStats } from './provider.ts';
import { streamTwiml, unavailableTwiml } from './twiml.ts';
import { validTwilioSignature, type SignedParams } from './twilio-signature.ts';

/** The route's config as the PC reads it now (settings.calls.phone). */
export interface TwilioRouteConfig {
  routeId: string;
  /** https://host[:port] – the origin Twilio is configured with. */
  publicUrl: string;
  accountSid: string;
  receivingNumber: string;
  language: PhoneLanguage;
  handling: PhoneHandling;
}

export interface TwilioRouteDeps {
  config(): TwilioRouteConfig | undefined;
  /** The Auth Token, resolved on this PC for this one check. */
  authToken(): Promise<string>;
  /** Hours, agent, voice, provider – read now. */
  admit(): Admission;
  now(): number;
  stats: PhoneStats;
  /** Tests: the binding's random part. */
  random?: () => string;
}

/** What a webhook or upgrade request carried, exactly as received. */
export interface SignedRequest { path: string; query: string; params: SignedParams; signature?: string }
export interface WebhookAnswer { status: number; twiml?: string }

// The disclosure is spoken before the upgrade. Leave room for it as well as START.
export const PENDING_MS = 20_000;
export const START_MS = 5_000;
export const RETIRED_MS = 120_000;
const RETIRED_MAX = 128;

export interface Slot {
  callSid: string;
  agentId: string;
  binding: string;
  handling: PhoneHandling;
  state: 'pending' | 'upgraded' | 'active';
  until: number;
  callerNumber?: string;
}

export class TwilioRoute {
  private readonly deps: TwilioRouteDeps;
  private slot: Slot | null = null;
  private readonly retired = new Map<string, number>();

  constructor(deps: TwilioRouteDeps) { this.deps = deps; }

  get busy(): boolean { this.expire(); return !!this.slot; }

  private refuse(reason: string, language: PhoneLanguage): WebhookAnswer {
    countRefusal(this.deps.stats, reason, this.deps.now());
    return { status: 200, twiml: unavailableTwiml(language) };
  }

  private expire(): void {
    const slot = this.slot;
    const now = this.deps.now();
    if (slot && slot.state !== 'active' && now >= slot.until) this.free(slot.state === 'pending' ? 'stream-never-came' : 'start-never-came');
    for (const [sid, until] of this.retired) if (until <= now) this.retired.delete(sid);
  }

  /** Ends the slot (the call ended or never started); its CallSid stays retired for a while. */
  free(reason?: string, callSid?: string): void {
    const slot = this.slot;
    if (!slot || (callSid && slot.callSid !== callSid)) return;
    this.slot = null;
    if (this.retired.size >= RETIRED_MAX) this.retired.delete(this.retired.keys().next().value!);
    this.retired.set(slot.callSid, this.deps.now() + RETIRED_MS);
    if (reason && slot.state !== 'active') countRefusal(this.deps.stats, reason, this.deps.now());
  }

  private async signed(config: TwilioRouteConfig, url: string, request: SignedRequest): Promise<boolean> {
    let token = '';
    try { token = await this.deps.authToken(); } catch { return false; }
    return validTwilioSignature(token, request.signature, url, request.params);
  }

  /** POST /t/<route>/voice. */
  async webhook(request: SignedRequest): Promise<WebhookAnswer> {
    const config = this.deps.config();
    if (!config || request.path !== voicePath(config.routeId)) return { status: 404 };
    if (!(await this.signed(config, `${config.publicUrl}${request.path}${request.query}`, request))) {
      countRefusal(this.deps.stats, 'bad-signature', this.deps.now());
      return { status: 403 };
    }
    const field = (name: string) => request.params.find(([key]) => key === name)?.[1];
    if (field('AccountSid') !== config.accountSid || field('To') !== config.receivingNumber) {
      countRefusal(this.deps.stats, 'wrong-account-or-number', this.deps.now());
      return { status: 403 };
    }
    const callSid = field('CallSid');
    if (!callSid || !/^CA[0-9a-fA-F]{32}$/.test(callSid)) return { status: 400 };
    this.expire();
    const slot = this.slot;
    if (slot?.callSid === callSid) { // Twilio's retry: the same answer, no second slot or path
      return slot.state === 'pending' ? { status: 200, twiml: streamTwiml(config.language, this.streamUrl(config, slot.binding), slot.handling) } : { status: 200, twiml: unavailableTwiml(config.language) };
    }
    if (slot) return this.refuse('busy', config.language);
    if (this.retired.has(callSid)) return this.refuse('retired-call', config.language);
    let admission: Admission;
    try { admission = this.deps.admit(); } catch { admission = { ok: false, reason: 'off' }; }
    if (!admission.ok) return this.refuse(admission.reason, config.language);
    const binding = this.deps.random?.() ?? randomBytes(16).toString('base64url');
    const from = field('From');
    this.slot = { callSid, agentId: admission.agentId, handling: config.handling, binding, state: 'pending', until: this.deps.now() + PENDING_MS, ...(from && /^\+[1-9]\d{6,14}$/.test(from) ? { callerNumber: from } : {}) };
    return { status: 200, twiml: streamTwiml(config.language, this.streamUrl(config, binding), config.handling) };
  }

  private streamUrl(config: TwilioRouteConfig, binding: string): string {
    return `${config.publicUrl.replace(/^http/, 'ws')}${streamPath(config.routeId, binding)}`;
  }

  /** The WebSocket upgrade of /t/<route>/stream/<binding>: true lets it through (the slot is then upgraded). */
  async upgrade(request: Pick<SignedRequest, 'path' | 'query' | 'signature'>): Promise<boolean> {
    const config = this.deps.config();
    this.expire();
    const slot = this.slot;
    if (!config || !slot || slot.state !== 'pending' || request.path !== streamPath(config.routeId, slot.binding)) return false;
    const url = `${this.streamUrl(config, slot.binding)}${request.query}`;
    if (!(await this.signed(config, url, { ...request, params: [] }))) { countRefusal(this.deps.stats, 'bad-stream-signature', this.deps.now()); return false; }
    if (this.slot !== slot || slot.state !== 'pending') return false; // gone or taken while the token resolved
    slot.state = 'upgraded';
    slot.until = Math.min(slot.until, this.deps.now() + START_MS);
    return true;
  }

  /** The stream's START: it must be the upgraded slot's call, on the configured account, in μ-law 8 kHz mono. */
  start(start: { callSid?: unknown; accountSid?: unknown; encoding?: unknown; sampleRate?: unknown; channels?: unknown }): Slot | undefined {
    const config = this.deps.config();
    this.expire();
    const slot = this.slot;
    if (!config || !slot || slot.state !== 'upgraded') return undefined;
    // Never open a transcribed call after the caller heard the message-only notice (or vice versa).
    if (slot.handling !== config.handling) { this.free('handling-changed'); return undefined; }
    if (start.callSid !== slot.callSid || start.accountSid !== config.accountSid) { this.free('start-mismatch'); return undefined; }
    if (start.encoding !== 'audio/x-mulaw' || Number(start.sampleRate) !== 8000 || Number(start.channels ?? 1) !== 1) { this.free('wrong-format'); return undefined; }
    slot.state = 'active';
    this.deps.stats.answered += 1;
    return slot;
  }
}
