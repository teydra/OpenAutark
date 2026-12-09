// Microsoft calendars as a two-way source (29.11.2026): Outlook.com, Microsoft 365 and Teams meetings over Microsoft Graph.
// The sign-in is the shared island (sources/oauth-account.ts: browser consent on the loopback, PKCE, refresh token in the
// vault, access token in memory) with a public client – an app registration's client id, never a secret. This provider
// keeps what is Microsoft's own: reading the sync window (the whole window every time – syncs are rare), writing an
// entry into the main calendar (with attendees Outlook sends the invitations; `online` asks for a Teams link), removing
// it (the organizer's removal cancels it), answering an invitation and other people's free/busy (getSchedule). The
// client id: settings.calendar.microsoftClientId, WORKFORCE_MICROSOFT_CLIENT_ID, or the one built in. Without any, a
// connect is refused with the way that works then (MICROSOFT_ICS_WAY: the published ICS address, added by link).
// Owns: the Microsoft client of the sources. Never: a token in a log or an error text; a client secret.

import { WorkforceError } from '../../../../shared/errors.ts';
import type { CalendarEvent, FreeBusy, MeetingInput, MeetingReply } from '../../../../shared/model/calendar.ts';
import type { SourceOccurrence } from '../apply.ts';
import { AccountConsent, AccountTokens, ReconnectNeeded, type OAuthClient, type OAuthPreset } from '../oauth-account.ts';
import type { ProviderDeps, ReadResult, SignInProvider, SyncWindow } from '../provider.ts';
import type { SourceRecord, SourceState } from '../repo.ts';
import { GraphApi, SCHEDULE_BATCH } from './graph-api.ts';
import { eventBody, occurrenceOf, utcInstant } from './graph-events.ts';

/**
 * Autark's own multi-tenant public client goes here once it is registered (Microsoft Entra › App registrations:
 * supported accounts "any organizational directory and personal Microsoft accounts", platform "Mobile and desktop
 * applications" with the redirect URIs http://127.0.0.1 and http://localhost – the port is ignored for loopback – no
 * client secret, delegated permissions offline_access, User.Read, Calendars.ReadWrite).
 */
export const BUILT_IN_MICROSOFT_CLIENT_ID = '';

export const MICROSOFT_ICS_WAY = 'Microsoft sign-in needs a Microsoft app for Autark, which this build does not have yet, so an Outlook calendar connects through its published ICS address (Outlook on the web › Settings › Calendar › Shared calendars › Publish a calendar), added as a calendar by link (ICS).';

/** A granted scope without Graph's prefix, lower case. */
const plain = (scope: string) => scope.replace(/^https:\/\/graph\.microsoft\.com\//i, '').toLowerCase();

export const MICROSOFT_PRESET: OAuthPreset = {
  kind: 'microsoft', name: 'Microsoft', label: 'Outlook',
  authUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
  tokenUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
  tokenHost: 'login.microsoftonline.com',
  scopes: ['offline_access', 'User.Read', 'Calendars.ReadWrite'],
  params: { prompt: 'select_account' },
  scopeInTokenCalls: true,
  enough: (granted) => granted.some((scope) => ['calendars.readwrite', 'calendars.read'].includes(plain(scope))),
};

const BUSY_NOT = 'Their calendar does not share free/busy with this account.';
/** getSchedule statuses that block a slot ('free', 'workingElsewhere' – working remotely – and 'unknown' do not). */
const BLOCKING: ReadonlySet<string> = new Set(['busy', 'tentative', 'oof']);

export class MicrosoftCalendar implements SignInProvider {
  private readonly d: ProviderDeps;
  private readonly tokens: AccountTokens;
  private readonly consent: AccountConsent;

  constructor(d: ProviderDeps) {
    this.d = d;
    this.tokens = new AccountTokens({
      fetch: d.fetch, clock: d.s.clock, secrets: d.s.secrets, preset: MICROSOFT_PRESET,
      client: async (sourceId) => this.client(d.repo.state(sourceId).clientId),
    });
    this.consent = new AccountConsent({ d, preset: MICROSOFT_PRESET, tokens: this.tokens, client: async (clientId) => ({ clientId }), describe: (token) => this.describe(token) });
  }

  /** The configured client id (settings first, then the environment, then the built-in one). */
  clientId(): string | undefined {
    let fromSettings: string | undefined;
    try { fromSettings = this.d.s.settings.get().calendar?.microsoftClientId?.trim() || undefined; } catch { /* no settings: the environment only */ }
    return fromSettings ?? (this.d.env.WORKFORCE_MICROSOFT_CLIENT_ID?.trim() || undefined) ?? (BUILT_IN_MICROSOFT_CLIENT_ID || undefined);
  }

  /** A public client: the id only, never a secret. */
  private client(clientId = this.clientId()): OAuthClient {
    if (!clientId) throw new WorkforceError('unavailable', MICROSOFT_ICS_WAY);
    return { clientId };
  }

  get waiting(): boolean { return this.consent.waiting; }
  get lastError(): string | undefined { return this.consent.lastError; }

  async connect(ownerId: string, clientId?: string): Promise<{ authUrl: string }> {
    const id = clientId?.trim() || this.clientId();
    if (!id) throw new WorkforceError('unavailable', MICROSOFT_ICS_WAY);
    return this.consent.connect(ownerId, id);
  }

  stop(): void { this.consent.stop(); }

  /** What the account says of itself after the consent: its address and the kind of online meeting it makes. */
  private async describe(accessToken: string): Promise<{ label?: string; state?: Partial<SourceState> }> {
    const api = new GraphApi(this.d.fetch, async () => accessToken);
    const me = await api.me();
    const address = (me.mail || me.userPrincipalName || '').trim();
    const state: Partial<SourceState> = address ? { address: address.toLowerCase() } : {};
    try {
      const calendar = await api.calendar();
      const allowed = calendar.allowedOnlineMeetingProviders ?? [];
      const known = (kind: string | undefined) => (kind && kind !== 'unknown' ? kind : undefined);
      const kind = allowed.includes('teamsForBusiness') ? 'teamsForBusiness' : known(calendar.defaultOnlineMeetingProvider) ?? allowed.find((one) => known(one));
      if (kind) state.meetingProvider = kind;
    } catch { /* the account still works without a meeting kind */ }
    return { ...(address ? { label: address } : {}), state };
  }

  private api(source: SourceRecord): GraphApi {
    const secretId = source.secretId;
    if (!secretId) throw new ReconnectNeeded('Microsoft');
    return new GraphApi(this.d.fetch, (fresh) => this.tokens.access(source.id, secretId, fresh));
  }

  async read(source: SourceRecord, window: SyncWindow, zone: string): Promise<ReadResult> {
    const events = await this.api(source).view(window.from, window.to);
    return { full: events.flatMap((event) => occurrenceOf(event, zone) ?? []) };
  }

  cannotWrite(source: SourceRecord): string | undefined {
    if (source.status === 'reconnect') return 'Microsoft sign-in expired. Connect again.';
    const scopes = this.d.repo.state(source.id).scopes;
    if (scopes?.length && !scopes.some((scope) => plain(scope) === 'calendars.readwrite')) return 'Outlook was connected read only. Connect it again to allow writing.';
    return undefined;
  }

  async put(source: SourceRecord, input: MeetingInput, row?: CalendarEvent): Promise<SourceOccurrence> {
    const api = this.api(source);
    if (row && !row.externalId) throw new WorkforceError('bad_request', 'That entry has no Outlook counterpart.');
    const body = eventBody(input, this.d.zone(), this.d.repo.state(source.id).meetingProvider, Boolean(row?.meeting?.joinUrl));
    const written = row ? await api.change(row.externalId!, body) : await api.create(body);
    return this.entry(await api.get(written.id));
  }

  /** With a reason and invited people the cancellation carries it (POST …/cancel); else the plain delete, which also tells them. */
  async remove(source: SourceRecord, row: CalendarEvent, reason?: string): Promise<void> {
    if (!row.externalId) return;
    const api = this.api(source);
    if (reason && row.meeting?.attendees?.length) await api.cancel(row.externalId, reason); else await api.remove(row.externalId);
  }

  async reply(source: SourceRecord, row: CalendarEvent, answer: MeetingReply, comment?: string): Promise<SourceOccurrence | undefined> {
    if (!row.externalId) throw new WorkforceError('bad_request', 'That entry has no Outlook counterpart.');
    const api = this.api(source);
    await api.respond(row.externalId, answer === 'accepted' ? 'accept' : answer === 'tentative' ? 'tentativelyAccept' : 'decline', comment?.trim() || undefined);
    return answer === 'declined' ? undefined : this.entry(await api.get(row.externalId));
  }

  async freeBusy(source: SourceRecord, addresses: readonly string[], from: number, to: number): Promise<FreeBusy[]> {
    const api = this.api(source);
    const out: FreeBusy[] = [];
    for (let at = 0; at < addresses.length; at += SCHEDULE_BATCH) {
      const batch = addresses.slice(at, at + SCHEDULE_BATCH);
      const answers = new Map((await api.schedule(batch, from, to)).map((one) => [(one.scheduleId ?? '').toLowerCase(), one]));
      for (const address of batch) {
        const one = answers.get(address.toLowerCase());
        if (!one || one.error) { out.push({ address, unknown: BUSY_NOT }); continue; }
        const busy = (one.scheduleItems ?? []).filter((item) => BLOCKING.has(String(item.status)))
          .map((item) => ({ startAt: utcInstant(item.start), endAt: utcInstant(item.end) })).filter((item) => Number.isFinite(item.startAt) && Number.isFinite(item.endAt));
        out.push({ address, busy });
      }
    }
    return out;
  }

  async disconnect(source: SourceRecord): Promise<void> {
    this.tokens.forget(source.id); // Microsoft has no token revoke endpoint
  }

  private entry(event: Parameters<typeof occurrenceOf>[0]): SourceOccurrence {
    const found = occurrenceOf(event, this.d.zone());
    if (!found) throw new WorkforceError('unavailable', 'Outlook did not return the entry.');
    return found;
  }
}
