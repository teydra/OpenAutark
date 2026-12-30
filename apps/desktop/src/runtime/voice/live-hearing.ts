// The live line (task 3.1.71): the words of a sentence while it is spoken, from the person's ChatGPT plan login at OpenAI's realtime
// transcription. Measured 29.12.2026 on this PC: ready after 0.8–1.0 s, first word 0.4–1.3 s after he begins, last word about 0.5 s after he
// ends; a stored Deepgram key goes first (live-deepgram.ts); the week's Codex quota and the credits did not move. OpenAI documents it for API keys only, so it may close any day: whoever
// uses it keeps a way without it (main/moon-ear.ts reads the sentence by voice.transcribe).
// A page asks about ten times a second; a line nobody asks for closes itself, and so does one OpenAI ends (after an hour at the latest).
// Owns: the socket, its login (the one a dictation uses, plan-transcribe.ts) and which words belong to which piece.
// Never: stores or logs sound, words, token or account id, answers with the login, or reaches for a paid key other than the Deepgram one entered for hearing.

import WebSocket from 'ws';
import type { RuntimeServices } from '../contracts.ts';
import type { Account } from '../../shared/model/providers.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { planHears } from '../../shared/model/models-uses.ts';
import { assertChargeAllowed } from '../accounts/paid-lock.ts';
import { deepgramEar, openDeepgram, restDeepgram, type DeepgramLine } from './live-deepgram.ts';
import { planAccount, planLoginOf, refreshPlanLogin } from './plan-transcribe.ts';

export const LIVE_HEARING_URL = 'wss://api.openai.com/v1/realtime?intent=transcription';
const MODEL = 'gpt-live-transcribe';
const OPEN_MS = 8000; // from dialling to "ready", as on the phone (MoonLine.java READY_MS)
const IDLE_MS = 15_000;
const LINES = 4;

export interface LiveStep { line: string; sound?: string; end?: boolean; close?: boolean; language?: string }
export interface LiveTold { state: 'opening' | 'up' | 'gone'; items: Array<{ n: number; words: string }> }

interface Line { state: LiveTold['state']; socket?: WebSocket; deepgram?: DeepgramLine; ids: string[]; words: string[]; fresh: Set<number>; committed: number; idle?: NodeJS.Timeout; late?: NodeJS.Timeout }
const lines = new Map<string, Line>();

/** The line ends; it stays known until the page was told once, or its next question would dial again at once and it would never wait. */
function drop(line: Line): void {
  line.state = 'gone';
  clearTimeout(line.late);
  line.deepgram?.stop();
  try { line.socket?.terminate(); } catch { /* closed already */ }
}

function forget(id: string, line: Line): void {
  drop(line);
  clearTimeout(line.idle);
  if (lines.get(id) === line) lines.delete(id);
}

/** One message of OpenAI; false when the line cannot be trusted any more. */
export function liveMessage(line: Pick<Line, 'state' | 'ids' | 'words' | 'fresh' | 'committed'>, message: Record<string, unknown>): boolean {
  const type = String(message.type), item = String(message.item_id ?? '');
  const place = () => { if (!line.ids.includes(item)) line.ids.push(item); return line.ids.indexOf(item); };
  if (type === 'session.updated') line.state = 'up';
  else if (type === 'error') return false;
  else if (type === 'input_audio_buffer.committed') return place() === line.committed++; // the pieces keep the order they were sent in
  else if (type.endsWith('input_audio_transcription.delta') && typeof message.delta === 'string') {
    const n = place();
    line.words[n] = (line.words[n] ?? '') + message.delta;
    line.fresh.add(n);
  }
  return true;
}

function open(s: RuntimeServices, language: string | undefined, url: string, openMs: number): Line {
  const line: Line = { state: 'opening', ids: [], words: [], fresh: new Set(), committed: 0 };
  const dial = (again: boolean): void => {
    const account = planAccount(s), login = account && planLoginOf(account);
    if (!account || !login) throw new WorkforceError('unavailable', 'No ChatGPT plan login is signed in here.');
    assertChargeAllowed(s.settings, account, 'dictation', { now: Date.now() });
    // OpenAI can take the connection and never say it is ready; the page's asking would keep such a line open for good
    clearTimeout(line.late);
    line.late = setTimeout(() => { if (line.state === 'opening') { s.log.info('live hearing not ready in time', {}); drop(line); } }, openMs);
    line.late.unref();
    const socket = line.socket = new WebSocket(url, { handshakeTimeout: openMs, followRedirects: false, maxPayload: 1024 * 1024,
      headers: { Authorization: `Bearer ${login.token}`, ...(login.accountId ? { 'chatgpt-account-id': login.accountId } : {}) } });
    const lost = () => { if (line.socket === socket && line.state !== 'gone') drop(line); };
    socket.on('open', () => socket.send(JSON.stringify({ type: 'session.update', session: { type: 'transcription', audio: { input: {
      format: { type: 'audio/pcm', rate: 24_000 }, transcription: { model: MODEL, delay: 'minimal', ...(language ? { language } : {}) }, turn_detection: null } } } })));
    socket.on('message', (data) => {
      let message: unknown;
      try { message = JSON.parse(String(data)); } catch { return; }
      if (line.state !== 'gone' && !liveMessage(line, message as Record<string, unknown>)) lost();
    });
    socket.on('error', (error) => {
      if (line.socket !== socket || line.state !== 'opening') { lost(); return; }
      if (again || !/\b401\b/.test(error.message)) { s.log.info('live hearing not available', { refused: /\b40[13]\b/.test(error.message) }); lost(); return; }
      line.socket = undefined; // a login that ran out: its own Codex server renews it, once
      void refreshPlanLogin(s, account).then((fresh) => { if (!fresh) drop(line); else if (line.state === 'opening') dial(true); }).catch(() => drop(line));
    });
    socket.on('close', lost);
  };
  dial(false);
  return line;
}

/** The same at Deepgram; its words are sorted into pieces there. */
function openAtDeepgram(s: RuntimeServices, account: Account, language: string | undefined, openMs: number): Line {
  const line: Line = { state: 'opening', ids: [], words: [], fresh: new Set(), committed: 0 };
  line.late = setTimeout(() => { if (line.state === 'opening') { s.log.info('live hearing not ready in time', {}); restDeepgram(); drop(line); } }, openMs);
  line.late.unref();
  line.deepgram = openDeepgram(s, account, language, openMs, { up: () => { if (line.state === 'opening') line.state = 'up'; }, lost: () => drop(line) });
  line.words = line.deepgram.words;
  line.fresh = line.deepgram.fresh;
  return line;
}

/** Sound for the line `step.line` (opened by its first call), and every piece whose words grew since the last call. */
export function liveHearing(s: RuntimeServices, step: LiveStep, url = LIVE_HEARING_URL, openMs = OPEN_MS): LiveTold {
  let line = lines.get(step.line);
  if (step.close) { if (line) forget(step.line, line); return { state: 'gone', items: [] }; }
  if (line?.state === 'gone') { forget(step.line, line); return { state: 'gone', items: [] }; }
  if (!line) {
    if (step.sound || step.end || [...lines.values()].filter((one) => one.state !== 'gone').length >= LINES) return { state: 'gone', items: [] }; // it was closed meanwhile
    const deepgram = deepgramEar(s, step.language);
    if (!deepgram && !planHears(s.settings.get().routing)) return { state: 'gone', items: [] }; // the person chose another ear
    line = deepgram ? openAtDeepgram(s, deepgram, step.language, openMs) : open(s, step.language, url, openMs);
    lines.set(step.line, line);
  }
  clearTimeout(line.idle);
  const mine = line;
  line.idle = setTimeout(() => forget(step.line, mine), IDLE_MS);
  line.idle.unref();
  if (line.state === 'up' && line.deepgram) line.deepgram.send(step.sound, step.end === true);
  else if (line.state === 'up') {
    if (step.sound) line.socket!.send(JSON.stringify({ type: 'input_audio_buffer.append', audio: step.sound }));
    if (step.end) line.socket!.send(JSON.stringify({ type: 'input_audio_buffer.commit' }));
  }
  const items = [...line.fresh].map((n) => ({ n, words: line.words[n]! }));
  line.fresh.clear();
  return { state: line.state, items };
}
