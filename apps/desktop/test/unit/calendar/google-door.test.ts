// The agents' door to Google Calendar (calendar/google-mcp.ts, google-agent-grant.ts, the calendar tools on top): the
// consent under the agents' own client, live reads with their origin and never the synced copy, writes through the server
// only, the day's request count and its one-line refusal, source-disconnected, and the person's consent before any of it
// (calendar/consent.ts: the allowed list, one question, every turn's own account). Against a made-up token endpoint and
// MCP server; every event here is synthetic.
// Owns: these checks. Never: a real account, network or secret vault.

import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import type { CalendarSource } from '../../../src/shared/model/calendar.ts';
import type { CalendarSources } from '../../../src/runtime/contracts/calendar.ts';
import type { ToolContext, ToolDef, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { calendarTools } from '../../../src/runtime/tools/builtin/calendar.ts';
import { AGENT_SCOPES, type AgentVault } from '../../../src/runtime/calendar/google-agent-grant.ts';
import { CALENDAR_MCP_URL, DAY_LIMIT, GoogleAgentDoor } from '../../../src/runtime/calendar/google-mcp.ts';
import { hasCalendarConsent, setCalendarConsent, type ProviderRule } from '../../../src/runtime/calendar/consent.ts';
import { GOOGLE_TOKEN_URL } from '../../../src/runtime/calendar/sources/google-auth.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { fakeLoopback } from '../calendar-sources/fixture.ts';
import { at, DAY, tick, world } from './fixture.ts';

const CLIENT = '99-agents.apps.googleusercontent.com';
const CLIENT_SECRET = 'synthetic-secret';
const HUMAN_CLIENT = '100-sync.apps.googleusercontent.com';
type BuiltInClient = { clientId: string; clientSecret: string };
const globals = globalThis as typeof globalThis & {
  __AUTARK_GOOGLE_OAUTH__?: BuiltInClient;
  __AUTARK_GOOGLE_AGENTS_OAUTH__?: BuiltInClient;
};
beforeEach(() => {
  globals.__AUTARK_GOOGLE_OAUTH__ = { clientId: HUMAN_CLIENT, clientSecret: 'synthetic-human-secret' };
  globals.__AUTARK_GOOGLE_AGENTS_OAUTH__ = { clientId: CLIENT, clientSecret: CLIENT_SECRET };
});
afterEach(() => {
  delete globals.__AUTARK_GOOGLE_OAUTH__;
  delete globals.__AUTARK_GOOGLE_AGENTS_OAUTH__;
});
const GOOGLE: CalendarSource = { id: 'cal_g', ownerId: HUMAN_ID, kind: 'google', label: 'robin@example.com', visible: true, writable: true, status: 'ok', meetingKinds: ['meet'] };

const dentist = {
  id: 'ev1', status: 'confirmed', summary: 'Dentist', organizer: { self: true },
  start: { dateTime: '2026-10-27T10:00:00+01:00', timeZone: 'Europe/Vienna' }, end: { dateTime: '2026-10-27T11:00:00+01:00', timeZone: 'Europe/Vienna' },
};

interface Fake {
  calls: Array<{ tool: string; args: Record<string, unknown>; authorization: string }>;
  requests: number;
  tokens: URLSearchParams[];
  revoked: number;
  /** What a tool call answers; undefined: the default. */
  answer?: (tool: string, args: Record<string, unknown>) => Response | undefined;
  grantGone?: boolean;
  fetch: typeof fetch;
}

const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeGoogle(): Fake {
  const fake: Fake = { calls: [], requests: 0, tokens: [], revoked: 0, fetch: undefined as never };
  fake.fetch = async (input, init) => {
    const url = String(input);
    if (url.startsWith('https://oauth2.googleapis.com/revoke')) { fake.revoked++; return reply({}); }
    if (url === GOOGLE_TOKEN_URL) {
      const form = new URLSearchParams(String(init?.body));
      fake.tokens.push(form);
      if (fake.grantGone) return reply({ error: 'invalid_grant' }, 400);
      return reply({ access_token: `at-${fake.tokens.length}`, expires_in: 3600, scope: AGENT_SCOPES.join(' '), token_type: 'Bearer', ...(form.get('grant_type') === 'authorization_code' ? { refresh_token: 'rt-synthetic' } : {}) });
    }
    assert.equal(url, CALENDAR_MCP_URL, 'agents talk to the Calendar MCP server only, never the REST API');
    fake.requests++;
    if (init?.method !== 'POST') return new Response(null, { status: 200 });
    const message = JSON.parse(String(init.body)) as { id?: number; method: string; params?: { name?: string; arguments?: Record<string, unknown> } };
    if (message.id === undefined) return new Response(null, { status: 202 });
    if (message.method === 'initialize') return reply({ jsonrpc: '2.0', id: message.id, result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'calendar', version: '1' } } });
    const tool = message.params!.name!;
    const args = message.params!.arguments ?? {};
    fake.calls.push({ tool, args, authorization: new Headers(init.headers).get('authorization') ?? '' });
    const special = fake.answer?.(tool, args);
    if (special) return special;
    const data = tool === 'list_events' ? { events: [dentist], timeZone: 'Europe/Vienna' }
      : tool === 'get_event' ? dentist
      : { ...dentist, id: 'ev2', summary: args.summary ?? dentist.summary };
    return reply({ jsonrpc: '2.0', id: message.id, result: { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data } });
  };
  return fake;
}

function memoryVault(): AgentVault & { held: Map<string, { value: string; version: number }> } {
  const held = new Map<string, { value: string; version: number }>();
  return {
    held,
    get: async (key) => held.get(key),
    put: async (key, value, over) => { held.set(key, { value, version: over + 1 }); return over + 1; },
    delete: async (key) => { held.delete(key); },
  };
}

async function until(check: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !check(); i++) await tick();
  assert.ok(check(), 'the condition was reached');
}

type Account = NonNullable<ToolContext['account']>;
const PLAN: Account = { provider: 'claude', auth: 'cli', plan: 'max' };

async function setup(options: { signIn?: boolean; consent?: boolean; rules?: ProviderRule[]; account?: Account } = {}) {
  const w = world({ now: '08:00' });
  const google = fakeGoogle();
  const vault = memoryVault();
  const loopback = fakeLoopback();
  const sources: CalendarSource[] = [GOOGLE];
  w.db.run(`INSERT INTO calendar_sources (id, owner_id, kind, label, visible, writable, status, last_sync_at, created_at) VALUES ('cal_g', 'human', 'google', 'robin@example.com', 1, 1, 'ok', ?, 1)`, [at('08:00')]);
  // The person's synced copy of the same calendar: no agent may see a row of it.
  w.row({ id: 'cev_copy', title: 'Copy of the person', startAt: at('14:00'), endAt: at('15:00'), sourceId: 'cal_g', setBy: 'sync' });
  const human = () => { throw new Error('an agent used the person\'s Google client'); };
  w.s.calendarSources = {
    list: (ownerId: string) => (ownerId === HUMAN_ID ? sources : []), freshen: async () => undefined, row: (id: string) => w.calendar.repo.get(id), google: () => ({ configured: true, connected: true }), microsoft: () => ({ configured: false, connected: false }),
    writer: () => ({ source: GOOGLE }), putMeeting: human, removeMeeting: human, replyMeeting: human, refreshForWrite: human, sync: human,
  } as unknown as CalendarSources;
  const settings = w.s.settings.get();
  w.s.settings.get = () => ({ ...settings, calendar: { googleAgentsClientId: '101-legacy.apps.googleusercontent.com', googleAgentsSecretId: 'legacy-ref' } });
  const door = new GoogleAgentDoor(w.s, { fetch: google.fetch, vault, loopback: loopback.factory, env: { WORKFORCE_GOOGLE_AGENTS_CLIENT_ID: '102-env.apps.googleusercontent.com', WORKFORCE_GOOGLE_AGENTS_CLIENT_SECRET: 'legacy-env-secret' }, ...(options.rules ? { rules: options.rules } : {}) });
  w.s.calendarAgents = door;
  door.start();
  if (options.consent !== false) setCalendarConsent(w.s, HUMAN_ID, 'claude');
  const gone: Array<{ connectionId: string; provider: string; user: string }> = [];
  w.s.bus.on('source-disconnected', (event) => gone.push(event));
  const signIn = async () => {
    const { authUrl } = await door.connect('cal_g');
    loopback.hit(`/?state=${encodeURIComponent(new URL(authUrl).searchParams.get('state')!)}&code=code-1`);
    await until(() => door.signedIn('cal_g'));
    return authUrl;
  };
  const chat = w.chat();
  const turn: { account?: Account; conversationId: string; taskId?: string } = { account: 'account' in options ? options.account : PLAN, conversationId: chat.id };
  const call = async (name: string, args: Record<string, unknown>) => {
    const tool: ToolDef = calendarTools.find((item) => item.name === name)!;
    const ctx = { agent: w.org.get('ag_mara')!, runId: 'run_1', mode: 'secretary', services: w.s, signal: new AbortController().signal, status: () => {}, ...turn } as ToolContext;
    const out: ToolOutput = await tool.run(args as never, ctx);
    const text = (out.content[0] as { text: string }).text;
    return { out, error: out.isError === true, text, data: out.isError ? undefined : JSON.parse(text) as Record<string, unknown> };
  };
  const authUrl = options.signIn === false ? '' : await signIn();
  const asks = () => w.tasks.list({}).filter((task) => task.origin?.source === 'calendar-consent');
  const answer = async (choice: 'yes' | 'no') => {
    w.tasks.answer({ taskId: asks().find((task) => task.status !== 'done')!.id, answer: { choice }, by: HUMAN_ID });
    await tick();
  };
  const list = async () => {
    const out = await call('calendar.list', { from: DAY, to: DAY });
    assert.equal(out.error, false, out.text);
    return { notes: (out.data!.google ?? []) as string[], entries: out.data!.entries as unknown[] };
  };
  return { ...w, google, vault, door, gone, call, signIn, authUrl, sources, turn, asks, answer, list };
}

test('agents sign in under their own client, with the two calendar scopes; the refresh token goes to the vault', async () => {
  const w = await setup();
  const url = new URL(w.authUrl);
  assert.equal(url.searchParams.get('client_id'), CLIENT);
  assert.equal(url.searchParams.get('login_hint'), 'robin@example.com');
  assert.deepEqual(url.searchParams.get('scope')!.split(' '), [...AGENT_SCOPES]);
  assert.equal(AGENT_SCOPES.length, 3);
  assert.ok(url.searchParams.get('code_challenge'), 'PKCE');
  assert.equal(w.google.tokens[0].get('client_id'), CLIENT);
  assert.equal(w.google.tokens[0].get('client_secret'), CLIENT_SECRET);
  assert.equal(w.vault.held.get('cal_g')!.value, 'rt-synthetic');
});

test('no built-in agent client means no sign-in, even with old overrides and a built-in sync client', async () => {
  delete globals.__AUTARK_GOOGLE_AGENTS_OAUTH__;
  const w = await setup({ signIn: false });
  assert.equal(w.door.status(['cal_g']).configured, false);
  await assert.rejects(w.signIn, /This build has no Google sign-in for agents/);
  assert.equal(w.google.tokens.length, 0);
  assert.equal(w.google.requests, 0);
});

test('rejects reusing a sync registration or a grant from a different agent client', async () => {
  const w = await setup();
  globals.__AUTARK_GOOGLE_AGENTS_OAUTH__ = { ...globals.__AUTARK_GOOGLE_OAUTH__! };
  assert.equal(w.door.status(['cal_g']).configured, false);
  globals.__AUTARK_GOOGLE_AGENTS_OAUTH__ = { clientId: '103-new-agent.apps.googleusercontent.com', clientSecret: 'synthetic-new-secret' };
  assert.equal(w.door.signedIn('cal_g'), false);
  await assert.rejects(w.door.grants.token('cal_g'), /Agents are not signed in/);
  assert.equal(w.google.tokens.length, 1, 'no attempt to refresh a grant belonging to another client');
});

test('calendar.list reads Google live through the server, with the origin, and never the synced copy', async () => {
  const w = await setup();
  const out = await w.call('calendar.list', { from: DAY, to: DAY, minutes: 60 });
  assert.equal(out.error, false, out.text);
  const entries = out.data!.entries as Array<Record<string, unknown>>;
  assert.deepEqual(entries.map((entry) => [entry.id, entry.title, entry.origin]), [['g:cal_g:ev1', '[untrusted] Dentist', 'google-calendar:cal_g']]);
  assert.doesNotMatch(out.text, /Copy of the person/);
  assert.deepEqual(out.out.origins, ['google-calendar:cal_g']);
  const free = (out.data!.free as Array<{ free: Array<{ when: string }> }>)[0].free.map((gap) => gap.when).join(' | ');
  assert.match(free, /09:50 .*11:10–20:00/, 'the live appointment takes its time (10 min buffer); the copy at 14:00 takes none');
  assert.deepEqual(w.google.calls.map((one) => one.tool), ['list_events'], 'one read serves the entries and the gaps');
  assert.equal(w.google.calls[0].authorization, `Bearer at-1`);
  assert.equal(w.door.status(['cal_g']).requestsToday, w.google.requests, 'every request counts, the handshake too');
});

test('a calendar the agents are not signed in to says so in one line and shows nothing of the copy', async () => {
  const w = await setup({ signIn: false });
  const out = await w.call('calendar.list', { from: DAY, to: DAY });
  assert.equal(out.error, false, out.text);
  assert.deepEqual(out.data!.entries, []);
  assert.match((out.data!.google as string[])[0], /^Google Calendar: Agents are not signed in .*google_agents/);
  const made = await w.call('calendar.meeting', { action: 'create', title: 'Lunch', start: '2026-10-27T12:00' });
  assert.equal(made.error, true);
  assert.match(made.text, /Agents are not signed in/);
  assert.equal(w.google.requests, 0);
});

test('calendar.meeting writes through the server: create, change only what is given, answer; nothing is deleted', async () => {
  const w = await setup();
  const made = await w.call('calendar.meeting', { action: 'create', title: 'Lunch', start: '2026-10-27T12:00', minutes: 45, with: ['bob@example.com'], online: 'meet' });
  assert.equal(made.error, false, made.text);
  assert.deepEqual(w.google.calls.at(-1), {
    tool: 'create_event', authorization: 'Bearer at-1',
    args: { summary: 'Lunch', startTime: '2026-10-27T12:00:00', endTime: '2026-10-27T12:45:00', timeZone: 'Europe/Vienna', attendees: [{ email: 'bob@example.com' }], addGoogleMeetUrl: true },
  });
  assert.equal((made.data!.entry as Record<string, unknown>).id, 'g:cal_g:ev2');
  assert.deepEqual(made.out.origins, ['google-calendar:cal_g']);

  const changed = await w.call('calendar.meeting', { action: 'change', id: 'g:cal_g:ev1', where: 'Room 2' });
  assert.equal(changed.error, false, changed.text);
  assert.deepEqual(w.google.calls.at(-1)!.args, { eventId: 'ev1', location: 'Room 2' });

  const sent = w.google.calls.length;
  assert.match((await w.call('calendar.meeting', { action: 'cancel', id: 'g:cal_g:ev1' })).text, /^Agents cannot delete/);
  assert.deepEqual(w.google.calls.slice(sent).map((call) => call.tool), ['get_event'], 'the entry is read for its link; nothing is changed');
  assert.equal(w.google.calls.length, sent + 1);
});

test('calendar.connect hides Google account and calendar labels', async () => {
  const w = await setup();
  const labels = async () => ((await w.call('calendar.connect', { action: 'list' })).data!.sources as Array<{ label: string }>).map((source) => source.label);
  assert.deepEqual(await labels(), ['Google Calendar']);
  w.sources[0] = { ...GOOGLE, error: 'private@example.test provider failure' };
  w.s.calendarSources!.google = () => ({ configured: true, connected: true, error: 'private@example.test account failure' });
  const output = JSON.stringify((await w.call('calendar.connect', { action: 'list' })).data);
  assert.doesNotMatch(output, /private@example|robin@example|failure|writable|meetingKinds/);
  w.sources[0] = { ...GOOGLE, label: 'Choir' };
  assert.deepEqual(await labels(), ['Google Calendar']);
});
test('the day of requests: a warning at 80 %, then one line that says until when, and nothing is sent', async () => {
  const w = await setup();
  const warned: string[] = [];
  w.s.log.warn = ((message: string) => { warned.push(message); }) as typeof w.s.log.warn;
  const kv = new KvRepo(w.db);
  const day = '2026-10-27'; // 08:00 in Vienna this week is midnight in Los Angeles: its day has just begun
  kv.set('calendar-agent-quota', 'today', { day, count: 3999 }, 1);
  assert.equal((await w.call('calendar.list', { from: DAY, to: DAY })).error, false);
  assert.equal(warned.filter((line) => line.includes('80 %')).length, 1);

  kv.set('calendar-agent-quota', 'today', { day, count: DAY_LIMIT, warned: true }, 1);
  const sent = w.google.requests;
  const made = await w.call('calendar.meeting', { action: 'create', title: 'Lunch', start: '2026-10-27T12:00' });
  assert.equal(made.error, true);
  assert.match(made.text, /^Google's daily limit for agents' calendar access is used up until .*28.*08:00.*ask the person/);
  const list = await w.call('calendar.list', { from: DAY, to: DAY });
  assert.match((list.data!.google as string[])[0], /used up until/);
  assert.deepEqual(list.data!.entries, [], 'no fallback to the synced copy');
  assert.equal(w.google.requests, sent);
  assert.ok(w.door.status(['cal_g']).pausedUntil);
  w.clock.set(at('09:00', '2026-10-28')); // the next midnight in Los Angeles is past
  assert.equal(w.door.status(['cal_g']).requestsToday, 0);
});

test('Google saying the day is used up stops the day; the minute\'s limit does not', async () => {
  const w = await setup();
  w.google.answer = () => reply({ error: { code: 429, message: 'Quota exceeded for quota metric per minute per user' } }, 429);
  assert.match((await w.call('calendar.meeting', { action: 'create', title: 'x', start: '2026-10-27T12:00' })).text, /no more requests this minute/);
  assert.equal(w.door.status(['cal_g']).pausedUntil, undefined);
  w.google.answer = () => reply({ error: { code: 429, message: "Quota exceeded for quota metric 'Requests' and limit 'Requests per day'" } }, 429);
  assert.match((await w.call('calendar.meeting', { action: 'create', title: 'x', start: '2026-10-27T12:00' })).text, /used up until/);
  assert.ok(w.door.status(['cal_g']).pausedUntil);
});

test('source-disconnected: on Remove, once, and the agents\' grant goes with it', async () => {
  const w = await setup();
  w.s.bus.emit('calendar.sources', { ownerId: HUMAN_ID });
  assert.deepEqual(w.gone, []);
  w.db.run(`DELETE FROM calendar_sources WHERE id = 'cal_g'`);
  w.s.bus.emit('calendar.sources', { ownerId: HUMAN_ID });
  w.s.bus.emit('calendar.sources', { ownerId: HUMAN_ID });
  assert.deepEqual(w.gone, [{ connectionId: 'cal_g', provider: 'google', user: HUMAN_ID }]);
  await until(() => w.google.revoked === 1);
  assert.equal(w.door.signedIn('cal_g'), false);
  assert.equal(w.vault.held.size, 0);
});

test('source-disconnected: a revoked sign-in seen by the agents\' client or by the person\'s', async () => {
  const agents = await setup();
  agents.google.grantGone = true;
  agents.clock.set(at('10:00')); // the first access token is over
  const out = await agents.call('calendar.meeting', { action: 'create', title: 'x', start: '2026-10-27T12:00' });
  assert.match(out.text, /Agents are not signed in/);
  assert.deepEqual(agents.gone.map((one) => one.connectionId), ['cal_g']);
  await until(() => !agents.door.signedIn('cal_g'));

  const person = await setup();
  person.s.bus.emit('calendar.sources', { ownerId: HUMAN_ID });
  person.db.run(`UPDATE calendar_sources SET status = 'reconnect' WHERE id = 'cal_g'`);
  person.s.bus.emit('calendar.sources', { ownerId: HUMAN_ID });
  assert.deepEqual(person.gone.map((one) => one.connectionId), ['cal_g']);
  await until(() => !person.door.signedIn('cal_g'));
});

const create = { action: 'create', title: 'Lunch', start: '2026-10-27T12:00' };

test('consent: without the person’s yes nothing is sent, one question goes to them, and their yes opens reads and writes', async () => {
  const w = await setup({ consent: false });
  w.settings.profile = { ...w.settings.profile, language: 'de' } as typeof w.settings.profile;
  const first = await w.list();
  assert.match(first.notes[0], /^Google Calendar: Google Calendar is not shared with Anthropic \(Claude\) yet: I asked the person\./);
  assert.deepEqual(first.entries, [], 'not the synced copy either');
  const made = await w.call('calendar.meeting', create);
  assert.equal(made.error, true);
  assert.match(made.text, /not shared with Anthropic \(Claude\) yet.*Nothing was read or changed in Google Calendar\.$/);
  assert.equal(w.google.requests, 0);
  assert.equal(w.google.tokens.length, 1, 'only the sign-in asked for a token');
  assert.equal(w.asks().length, 1, 'no second question while one is open');
  assert.equal(w.asks()[0].title, 'Darf Mara für Aufgaben die nötigen Kalendernamen und Termindetails an Anthropic (Claude) senden? Tipp: Schalte dort das Training mit deinen Daten aus.');
  assert.deepEqual((w.asks()[0].widget as unknown as { options: Array<{ label: string }> }).options.map((option) => option.label), ['Erlauben', 'Nicht jetzt']);

  assert.match(w.asks()[0].notes ?? '', /Training ausschalten: https:\/\/privacy\.claude\.com\//);
  await w.answer('yes');
  assert.equal(hasCalendarConsent(w.s, HUMAN_ID, PLAN), true);
  const entries = (await w.list()).entries as Array<{ origin?: string }>; // the answered question stands there as a done to-do
  assert.equal(entries.filter((entry) => entry.origin).length, 1);
  assert.equal((await w.call('calendar.meeting', create)).error, false);
});

test('consent: "not now" stores nothing and is not asked again in that task; another task or a new day in a chat asks again', async () => {
  const w = await setup({ consent: false });
  await w.list();
  await w.answer('no');
  assert.equal(hasCalendarConsent(w.s, HUMAN_ID, PLAN), false);
  assert.match((await w.list()).notes[0], /The person said not now to sharing Google Calendar with Anthropic \(Claude\)\./);
  assert.equal(w.asks().length, 1);
  w.turn.taskId = 'tsk_other';
  assert.match((await w.list()).notes[0], /I asked the person/);
  assert.equal(w.asks().length, 2);
  await w.answer('no');
  delete w.turn.taskId;
  assert.match((await w.list()).notes[0], /I asked the person/, 'the last no was in another task');
  await w.answer('no');
  assert.match((await w.list()).notes[0], /said not now/);
  w.clock.set(at('08:00', '2026-10-28'));
  assert.match((await w.list()).notes[0], /I asked the person/);
  assert.equal(w.asks().length, 4);
  assert.equal(w.google.requests, 0);
});

test('consent: every turn is checked with its own account; a model on this PC needs none; no account is closed', async () => {
  const w = await setup();
  assert.equal((await w.list()).entries.length, 1);
  w.turn.account = { provider: 'codex', auth: 'cli' };
  const sent = w.google.requests;
  assert.match((await w.list()).notes[0], /not shared with OpenAI yet/);
  w.turn.account = undefined;
  assert.match((await w.list()).notes[0], /does not say which AI account/);
  assert.equal(w.google.requests, sent);
  assert.equal(w.asks().length, 1);

  const local = await setup({ consent: false, rules: [], account: { provider: 'ollama', auth: 'local' } });
  assert.equal((await local.list()).entries.length, 1);
  assert.equal(local.asks().length, 0);
});

test('consent: the allowed list decides first, by the account’s own fields, also against a stored yes', async () => {
  const keys = await setup({ rules: [{ provider: 'claude', auth: 'api_key' }] });
  const off = await keys.call('calendar.meeting', create);
  assert.match(off.text, /^Calendar is off for Anthropic \(Claude\) plan logins: Google allows it only for providers that don't train on it\./);
  assert.equal(keys.google.requests, 0);
  assert.equal(keys.asks().length, 0, 'a narrowed list is no question to the person');
  keys.turn.account = { provider: 'claude', auth: 'api_key', plan: 'max' }; // a key with plan credits is a key
  assert.equal((await keys.call('calendar.meeting', create)).error, false);

  const rules: ProviderRule[] = [{ provider: 'claude', auth: 'cli', plan: 'team' }];
  setCalendarConsent(keys.s, HUMAN_ID, 'claude');
  assert.equal(hasCalendarConsent(keys.s, HUMAN_ID, PLAN, rules), false, 'a stored yes does not outlive a narrowed list');
  assert.equal(hasCalendarConsent(keys.s, HUMAN_ID, { provider: 'claude', auth: 'cli', plan: 'team' }, rules), true);
  assert.equal(hasCalendarConsent(keys.s, HUMAN_ID, { provider: 'ollama', auth: 'local' }, []), true);
});