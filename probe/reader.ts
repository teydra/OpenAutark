// THROWAWAY: the real hearing and the real reading for the emulator run of task 2.1.169. It runs on the PC that holds the ChatGPT
// login, because the runner has none: the shipped request code, the login read from its own file for each request, and the answer
// back – never the login. The tunnel's address stands in a public branch, so everybody may knock: only a job of this repository, on
// this branch, in this workflow gets in, shown by the token GitHub signs for it (OIDC), checked before a byte of the body is read.
// Only the following questions: /hear takes a short WAV, /read (including the closing check) takes a ReadingAsk, /name takes the first words of a take, /after takes
// the line the phone said last and the first words said after it; what the model is told is built here.
//
//   node probe/reader.ts --audience <word> --ref refs/heads/ci/hey-listen-again-1 [--port 8130] [--home ~/.codex] [--hours 5]
//
// Its log says what kind of request came, how long it took and why one was refused: no words, no token, no account.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { createPublicKey, verify, type JsonWebKey } from 'node:crypto';
import { hedged, leanBody, leanRead, LEAN_URL } from '../apps/desktop/src/runtime/engines/lean-codex.ts';
import { readLoginToken } from '../apps/desktop/src/runtime/calls/voice/login-token.ts';
import { BACK_SCHEMA, BACK_SYSTEM, backInput, DONE_SCHEMA, DONE_SYSTEM, doneInput, mayBeLater, readingInput, readingOf, readingSchema, readingSystem, TIME_SCHEMA, TIME_SYSTEM, timeInput, withBack, withDone, withLater, withTime, type ReadingAsk, type SpokenPlace, type SpokenReading } from '../apps/desktop/src/runtime/calls/spoken-reading.ts';
import { CLOSING_SCHEMA, CLOSING_SYSTEM, closingInput, closingOf, type Closing, type ClosingAsk } from '../apps/desktop/src/runtime/calls/spoken-closing.ts';
import { pieces } from '../apps/desktop/src/runtime/calls/spoken-words.ts';
import { AFTER_SCHEMA, AFTER_SYSTEM, afterInput, afterSure } from '../apps/desktop/src/runtime/calls/spoken-after.ts';
import { NAME_CHARS, NAME_SCHEMA, NAME_SYSTEM, nameInput, nameSure } from '../apps/desktop/src/runtime/calls/spoken-name.ts';
import { endpointHeard } from '../apps/desktop/src/runtime/voice/transcribe-endpoint.ts';
import { PLAN_TRANSCRIBE_URL, tokenExpiry } from '../apps/desktop/src/runtime/voice/plan-transcribe.ts';
import { serviceLanguage } from '../apps/desktop/src/runtime/voice/local/service.ts';
import type { ModelInfo } from '../apps/desktop/src/shared/model/providers.ts';

export const ISSUER = 'https://token.actions.githubusercontent.com';
export const REPOSITORY = 'teydra/OpenAutark';
export const WORKFLOW = '.github/workflows/hey-spoken.yml';
const ZONE = 'Europe/Vienna';

// ---------------------------------------------------------------- who may ask
export type Keys = (kid: string) => Promise<JsonWebKey | undefined>;
export interface Rules { audience: string; ref: string; keys: Keys; now?: () => number }

/** Why this Authorization header is refused; undefined when it is a token of our own job. */
export async function refusal(header: string | undefined, rules: Rules): Promise<string | undefined> {
  const token = /^Bearer ([\w-]{1,2000}\.[\w-]{1,8000}\.[\w-]{1,2000})$/i.exec(header ?? '')?.[1];
  if (!token) return 'no token';
  const [head, body, signature] = token.split('.');
  let top: Record<string, unknown>, claims: Record<string, unknown>;
  try {
    top = JSON.parse(Buffer.from(head, 'base64url').toString('utf8'));
    claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch { return 'malformed'; }
  if (!top || typeof top !== 'object' || !claims || typeof claims !== 'object') return 'malformed';
  if (top.alg !== 'RS256' || typeof top.kid !== 'string') return 'algorithm';
  const jwk = await rules.keys(top.kid);
  if (jwk?.kty !== 'RSA') return 'unknown key';
  try {
    if (!verify('RSA-SHA256', Buffer.from(`${head}.${body}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signature, 'base64url'))) return 'signature';
  } catch { return 'signature'; }
  const now = (rules.now?.() ?? Date.now()) / 1000;
  if (claims.iss !== ISSUER) return 'issuer';
  if (claims.aud !== rules.audience) return 'audience';
  if (typeof claims.exp !== 'number' || claims.exp <= now) return 'expired';
  if (typeof claims.nbf !== 'number' || claims.nbf > now + 60) return 'not valid yet';
  if (claims.repository !== REPOSITORY) return 'repository';
  if (claims.ref !== rules.ref) return 'ref';
  if (claims.event_name !== 'push') return 'event';
  if (claims.workflow_ref !== `${REPOSITORY}/${WORKFLOW}@${rules.ref}`) return 'workflow';
  return undefined;
}

/** GitHub's published keys, kept; an unknown key id looks again, at most once a minute. */
export function githubKeys(): Keys {
  let known = new Map<string, JsonWebKey>(), looked = 0;
  return async (kid) => {
    if (!known.has(kid) && Date.now() - looked > 60_000) {
      looked = Date.now();
      try {
        const reply = await fetch(`${ISSUER}/.well-known/jwks`, { redirect: 'error', signal: AbortSignal.timeout(10_000) });
        const { keys } = await reply.json() as { keys: Array<JsonWebKey & { kid: string }> };
        known = new Map(keys.map((key) => [key.kid, key]));
      } catch { looked = 0; }
    }
    return known.get(kid);
  };
}

// ---------------------------------------------------------------- what may be asked
const MAX_SECONDS = 40;
export const MAX_WAV = 44 + 1024 + MAX_SECONDS * 32_000;
export const MAX_ASK = 64 * 1024;

/** The seconds of a 16 kHz mono 16-bit WAV of at most 40 s; undefined for anything else. */
export function wavSeconds(bytes: Buffer): number | undefined {
  if (bytes.length < 44 || bytes.length > MAX_WAV || bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WAVE') return undefined;
  let form = false;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const name = bytes.toString('latin1', at, at + 4), size = bytes.readUInt32LE(at + 4), from = at + 8;
    if (name === 'fmt ') {
      if (size < 16 || from + 16 > bytes.length) return undefined;
      form = bytes.readUInt16LE(from) === 1 && bytes.readUInt16LE(from + 2) === 1 && bytes.readUInt32LE(from + 4) === 16_000 && bytes.readUInt16LE(from + 14) === 16;
    }
    if (name === 'data') {
      const seconds = Math.min(size, bytes.length - from) / 32_000;
      return form && seconds > 0 && seconds <= MAX_SECONDS ? seconds : undefined;
    }
    at = from + size + (size % 2);
  }
  return undefined;
}

/** spoken-model.ts DICTATED, which it keeps to itself. */
const DICTATED = new Set(['tell', 'add', 'task', 'note']);

const line = (value: unknown, most: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= most;

/** A ReadingAsk built anew from what came, field by field; undefined when it is anything else. */
export function askOf(text: string): ReadingAsk | undefined {
  let came: Record<string, unknown>;
  try { came = JSON.parse(text); } catch { return undefined; }
  if (!came || typeof came !== 'object' || !line(came.words, 7_000) || !Array.isArray(came.places) || came.places.length > 60) return undefined;
  if (typeof came.now !== 'number' || !(came.now > 1.7e12 && came.now < 2e12) || came.zone !== ZONE) return undefined;
  const asked = came.question as { text?: unknown; wish?: unknown } | null | undefined;
  let question: ReadingAsk['question'];
  if (asked !== undefined) {
    if (!asked || typeof asked !== 'object' || !line(asked.text, 300) || (asked.wish !== 'call' && asked.wish !== 'join' && asked.wish !== 'tell')) return undefined;
    question = { text: asked.text, wish: asked.wish };
  }
  const places: SpokenPlace[] = [];
  for (const one of came.places as Array<Record<string, unknown> | null>) {
    if (!one || (one.kind !== 'chat' && one.kind !== 'task') || !line(one.id, 60) || !line(one.name, 120) || !line(one.label, 200)) return undefined;
    places.push({ kind: one.kind, id: one.id, name: one.name, label: one.label, ...(one.people === true ? { people: true } : {}) });
  }
  return { words: came.words, final: came.final === true, ...(question ? { question } : {}), ...(came.locked === true ? { locked: true } : {}), ...(came.doubt === true ? { doubt: true } : {}), ...(came.called === true ? { called: true } : {}), ...(came.amid === true ? { amid: true } : {}), ...(came.moonwalk === true ? { moonwalk: true } : {}), places, now: came.now, zone: ZONE };
}

/** The words of a /name question, at most as many as the app asks about; undefined when it is anything else. */
export function wordsOf(text: string): string | undefined {
  let came: Record<string, unknown>;
  try { came = JSON.parse(text); } catch { return undefined; }
  return came && typeof came === 'object' && line(came.words, NAME_CHARS) ? came.words : undefined;
}

/** The two texts of an /after question, no longer than calls.said lets them be; undefined when it is anything else. */
export function afterOf(text: string): { line: string; words: string } | undefined {
  let came: Record<string, unknown>;
  try { came = JSON.parse(text); } catch { return undefined; }
  return came && typeof came === 'object' && line(came.line, 200) && line(came.words, NAME_CHARS) ? { line: came.line, words: came.words } : undefined;
}

// ---------------------------------------------------------------- the services, as the app asks them
/** What the log needs beside the answer. wrote: the time as the model wrote it, also one that the app then drops. refused: how often
 *  the server said HTTP 429, waited: the time before it was asked again. */
export interface Note { wrote?: string; refused?: number; waited?: number }
export interface Services {
  /** soon: the name alone, which the phone waits for two seconds only – a refusal is then its answer. */
  hear(wav: Buffer, language: string, note: Note, soon?: boolean): Promise<{ text: string; hint: string }>;
  closing(ask: Pick<ClosingAsk, 'words' | 'chats' | 'draft'>, note: Note): Promise<Closing | undefined>;
  read(ask: ReadingAsk, note: Note): Promise<SpokenReading | undefined>;
  /** One answer to "does it begin with the name" (spoken-model.ts nameModel): how sure, undefined when not in the form. */
  name(words: string, note: Note): Promise<number | undefined>;
  /** One answer to "do the words go on with that line" (spoken-model.ts afterModel): how sure, undefined when not in the form. */
  after(line: string, words: string, note: Note): Promise<number | undefined>;
}

/** The time in the model's answer as it stands there: only a time's own signs, anything else is named and not passed on. */
export function atWritten(answer: string): string {
  let at: unknown;
  try { at = (JSON.parse(answer) as { at?: unknown }).at; } catch { return 'not the form'; }
  return typeof at !== 'string' ? 'none' : /^[\dTZ:.+ -]{0,32}$/.test(at) ? at : 'not a time';
}

const WAITS_MS = [1_000, 2_000, 4_000];
/** The server's "too many requests" says nothing about the app: asked again while there is time until `by`, then it is HTTP 429. */
export async function patient<T>(once: () => Promise<T>, by: number, note: Note, waits = WAITS_MS): Promise<T> {
  for (let turn = 0; ; turn++) {
    try { return await once(); } catch (error) {
      if (!(error instanceof Error) || (error.message !== 'HTTP 429' && (error as { code?: unknown }).code !== 'rate_limited')) throw error;
      note.refused = (note.refused ?? 0) + 1;
      const wait = waits[turn];
      if (wait === undefined || Date.now() + wait + 1_000 > by) throw new Error('HTTP 429');
      note.waited = (note.waited ?? 0) + wait;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

/** spoken-model.ts LEAN_MS and HEDGE_MS. Its last resort, the decisions' model, is not here: no answer then is no answer. */
const LEAN_MS = 6_000, HEDGE_MS = 2_500, NAME_MS = 4_000;
const luna = { model: 'gpt-6-luna', efforts: ['low', 'medium', 'high'] } as unknown as ModelInfo;

const frontier = { ...luna, model: 'gpt-6.3-astra' };

export function planServices(home: string): Services {
  const login = () => readLoginToken({ provider: 'codex', home } as never);
  const system = Intl.DateTimeFormat().resolvedOptions().locale;
  /** One question to the plan, as leanCodex asks it: hedged, and over after `most`. */
  const lean = async (what: { system: string; input: string; schema: Record<string, unknown> }, most: number, note: Note, model = luna): Promise<string> => {
    const { token, accountId } = login();
    const body = JSON.stringify(leanBody({ ...what, effort: 'low' as never }, model));
    const over = new AbortController();
    const timer = setTimeout(() => over.abort(), most), by = Date.now() + most;
    const once = async (signal: AbortSignal) => {
      const reply = await fetch(LEAN_URL, {
        method: 'POST', redirect: 'error', signal, body,
        headers: { Authorization: `Bearer ${token}`, 'chatgpt-account-id': accountId, 'Content-Type': 'application/json', Accept: 'text/event-stream', originator: 'autark' },
      });
      const text = await reply.text();
      if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
      return leanRead(text).text;
    };
    try {
      return await hedged((signal) => patient(() => once(signal), by, note), model === luna ? HEDGE_MS : 4_000, over.signal);
    } catch (error) {
      if (over.signal.aborted) throw new Error(note.refused ? 'HTTP 429' : 'TimeoutError'); // the app's own time limit, unless the server's refusals used it up
      throw error;
    } finally { clearTimeout(timer); over.abort(); }
  };
  return {
    async hear(wav, language, note, soon) {
      const { token, accountId } = login();
      const hint = serviceLanguage(language, system);
      const heard = await patient(() => endpointHeard({ url: PLAN_TRANSCRIBE_URL, key: token, headers: { 'ChatGPT-Account-Id': accountId }, ...(hint ? { language: hint } : {}), dictation: true, fetch, timeoutMs: 20_000 },
        { count: 1, piece: () => ({ bytes: wav, mime: 'audio/wav', name: 'dictation.wav' }) }), Date.now() + (soon ? 2_000 : 14_000), note);
      return { text: heard.text, hint: hint ?? '' };
    },
    async closing(ask, note) {
      const text = await lean({ system: CLOSING_SYSTEM, input: closingInput(ask), schema: CLOSING_SCHEMA }, 7_000, note, frontier);
      return closingOf(text, ask);
    },
    async read(ask, note) {
      if (ask.moonwalk) return readingOf(await lean({ system: readingSystem(ask), input: readingInput(ask), schema: readingSchema(ask) }, LEAN_MS, note), ask); // asked alone, as spoken-model.ts does
      // as spoken-model.ts: the time and "is that all" are asked beside the reading, at the same moment
      const beside = (system: string, input: string, schema: Record<string, unknown>) => lean({ system, input, schema }, LEAN_MS, note).catch(() => undefined);
      const time = ask.question ? undefined : beside(TIME_SYSTEM, timeInput(ask), TIME_SCHEMA);
      const done = ask.question || ask.final || ask.amid ? undefined : beside(DONE_SYSTEM, doneInput(ask), DONE_SCHEMA);
      const back = ask.question || pieces(ask.words).length < 2 ? undefined : beside(BACK_SYSTEM, backInput(ask), BACK_SCHEMA);
      const text = await lean({ system: readingSystem(ask), input: readingInput(ask), schema: readingSchema(ask) }, LEAN_MS, note);
      note.wrote = atWritten(text);
      const read = readingOf(text, ask);
      const meant = read && (read.want === 'call' || read.want === 'join' || DICTATED.has(read.want)) ? withBack(read, await back, ask) : read;
      const reading = meant && (meant.back || mayBeLater(meant, ask)) ? withLater(meant, await time, ask) : meant;
      if (!reading || !DICTATED.has(reading.want)) return reading;
      return withDone(reading.want === 'task' || reading.want === 'note' ? withTime(reading, await time, ask) : reading, await done);
    },
    name: async (words, note) => nameSure(await lean({ system: NAME_SYSTEM, input: nameInput(words), schema: NAME_SCHEMA }, NAME_MS, note)),
    after: async (said, words, note) => afterSure(await lean({ system: AFTER_SYSTEM, input: afterInput(said, words), schema: AFTER_SCHEMA }, NAME_MS, note)),
  };
}

// ---------------------------------------------------------------- the door
export interface Limits { requests: number; atOnce: number }

export function door(rules: Rules, services: Services, limits: Limits, log: (line: string) => void): http.Server {
  let served = 0, busy = 0;
  const server = http.createServer(async (request, response) => {
    const end = (status: number, body: unknown) => {
      if (response.headersSent) return;
      const text = JSON.stringify(body);
      response.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), ...(status === 200 ? {} : { Connection: 'close' }) });
      response.end(text);
      if (status !== 200) request.resume();
    };
    const started = Date.now(), note: Note = {};
    try {
      const url = new URL(request.url ?? '/', 'http://reader');
      const why = await refusal(request.headers.authorization, rules);
      if (why) { log(`refused: ${why}`); end(401, { error: 'refused' }); return; }
      const what = request.method === 'POST' ? { '/hear': 'hear', '/read': 'read', '/name': 'name', '/after': 'after', '/row': 'row' }[url.pathname] : undefined;
      if (!what) { log('refused: no such thing here'); end(404, { error: 'nothing here' }); return; }
      const language = url.searchParams.get('lang') ?? '';
      if (what === 'hear' && !/^[a-z]{2}$/.test(language)) { log('refused: language'); end(400, { error: 'language' }); return; }
      if (served >= limits.requests) { log('refused: this run has had its requests'); end(429, { error: 'enough' }); return; }
      if (busy >= limits.atOnce) { log('refused: too many at once'); end(503, { error: 'busy' }); return; }
      served++; busy++;
      try {
        const most = what === 'hear' ? MAX_WAV : MAX_ASK;
        const parts: Buffer[] = [];
        let size = 0;
        for await (const part of request) {
          size += (part as Buffer).length;
          if (size > most) { log(`refused: ${what} too large`); end(413, { error: 'too large' }); request.destroy(); return; }
          parts.push(part as Buffer);
        }
        const body = Buffer.concat(parts);
        if (what === 'hear') {
          const seconds = wavSeconds(body);
          if (seconds === undefined) { log('refused: not such a recording'); end(400, { error: 'recording' }); return; }
          const heard = await services.hear(body, language, note, url.searchParams.get('soon') === '1');
          const ms = Date.now() - started;
          log(`hear ${language}, hint ${heard.hint || 'none'}: ${seconds.toFixed(1)} s of sound in ${ms} ms, ${heard.text.length} characters`);
          end(200, { ...heard, ...note, ms });
        } else if (what === 'row') { // a finished case, so that it can be read here before the run is over
          log(`row ${JSON.stringify(JSON.parse(body.toString('utf8'))).slice(0, 4000)}`);
          end(200, { ok: true });
        } else if (what === 'name') {
          const words = wordsOf(body.toString('utf8'));
          if (!words) { log('refused: not such words'); end(400, { error: 'question' }); return; }
          const sure = await services.name(words, note);
          const ms = Date.now() - started;
          log(`name: ${sure === undefined ? 'not the form' : sure} in ${ms} ms`);
          end(200, { sure: sure ?? null, ...note, ms });
        } else if (what === 'after') {
          const asked = afterOf(body.toString('utf8'));
          if (!asked) { log('refused: not such words'); end(400, { error: 'question' }); return; }
          const sure = await services.after(asked.line, asked.words, note);
          const ms = Date.now() - started;
          log(`after: ${sure === undefined ? 'not the form' : sure} in ${ms} ms`);
          end(200, { sure: sure ?? null, ...note, ms });
        } else {
          const ask = askOf(body.toString('utf8'));
          if (!ask) { log('refused: not such a question'); end(400, { error: 'question' }); return; }
          if (url.searchParams.get('closing') === '1') {
            if (ask.question || ask.places.some((p) => p.kind !== 'chat')) { end(400, { error: 'closing' }); return; }
            const closing = await services.closing({ words: ask.words, chats: ask.places, draft: url.searchParams.get('draft') === '1' }, note);
            const ms = Date.now() - started;
            log('closing: ' + (closing?.order ?? 'no order') + ' in ' + ms + ' ms');
            end(200, { closing: closing ?? null, ...note, ms });
            return;
          }
          const reading = await services.read(ask, note);
          const ms = Date.now() - started;
          log(`read: ${reading ? reading.want : 'not the form'} in ${ms} ms`);
          end(200, { reading: reading ?? null, ...note, ms });
        }
      } finally { busy--; if (note.refused) log(`the server refused ${note.refused} times (HTTP 429), waited ${note.waited ?? 0} ms`); }
    } catch (error) {
      // the shipped code's own sentences and "HTTP 429" hold no secret; anything longer is not passed on
      const words = error instanceof Error && /^(HTTP \d+|TimeoutError|The [\w ]+\.[\w .›:()-]*|Could not reach [\w ]+\.)$/.test(error.message) ? error.message : 'failed';
      log(`failed after ${Date.now() - started} ms: ${words}`);
      end(502, { error: words });
    }
  });
  server.headersTimeout = 10_000;
  server.requestTimeout = 30_000;
  server.maxConnections = 60;
  return server;
}

if (import.meta.main) {
  const arg = (name: string, fallback = ''): string => { const at = process.argv.indexOf(`--${name}`); return at >= 0 ? process.argv[at + 1] ?? fallback : fallback; };
  const audience = arg('audience'), ref = arg('ref'), home = arg('home', path.join(homedir(), '.codex')), port = Number(arg('port', '8130')), hours = Number(arg('hours', '5'));
  const log = (text: string) => console.log(`${new Date().toISOString().slice(11, 19)} ${text}`);
  if (!/^[\w-]{12,80}$/.test(audience) || !/^refs\/heads\/ci\/hey-(understands|listen-again|unclear)-\d+$/.test(ref)) { console.error('--audience and --ref are needed'); process.exit(2); }
  const expiry = tokenExpiry(readLoginToken({ provider: 'codex', home } as never).token);
  if (expiry !== undefined && expiry < Date.now() + 60_000) { console.error('this login has run out: use Codex once with it, or name another --home'); process.exit(3); }
  if (expiry !== undefined && expiry < Date.now() + hours * 3_600_000) log(`the login's token runs out in ${((expiry - Date.now()) / 3_600_000).toFixed(1)} h; Codex renews it only when it is used`);
  const plan = planServices(home), hidden = arg('hide'); // a file on this PC with one pattern: names of the login's owner, which the hearing makes up for a mumble and which have no place in a public log
  const pattern = hidden ? new RegExp(readFileSync(hidden, 'utf8').trim(), 'gi') : undefined;
  const services: Services = !pattern ? plan : { ...plan, hear: async (...asked) => {
    const heard = await plan.hear(...asked), text = heard.text.replace(pattern, 'Somewhere');
    if (text !== heard.text) log('hear: a name of the owner was made up, and hidden');
    return { ...heard, text };
  } };
  const server = door({ audience, ref, keys: githubKeys() }, services, { requests: 4_000, atOnce: 12 }, log);
  server.listen(port, '127.0.0.1', () => log(`the reader stands on 127.0.0.1:${port} for ${ref}, pid ${process.pid}, for at most ${hours} h`));
  setTimeout(() => { log('its time is over'); process.exit(0); }, hours * 3_600_000);
}
