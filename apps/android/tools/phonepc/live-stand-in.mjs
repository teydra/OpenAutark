// ChatGPT's own voice service as a call over the plan login meets it (apps/desktop/src/runtime/calls/voice/live-webrtc.ts), for
// voice.mjs --live: the door that takes the page's WebRTC offer, the control socket beside the call, and the dictation of the same login.
// The other end of the call is a real one, a browser without a window (voice/live-peer.html): what the phone's microphone hears comes to
// it by WebRTC and is compared here with the known sentences; a known one is written down and answered aloud on the same way back.
// Owns: these doors, that browser, and what was heard at them (`seen`). Never: ChatGPT itself, a real login, what must hold (voice.mjs).

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import { until } from './company.mjs';
import { LIVE_PORT } from './live-runtime.mjs';
import { sleep } from './stand-in.mjs';
import { decoded, listener, RATE, recogniser } from './voice-stand-in.mjs';

const PAGE = readFileSync(new URL('./voice/live-peer.html', import.meta.url));
const CHROME = [
  '--headless=new', '--no-first-run', '--no-sandbox', '--disable-gpu', '--autoplay-policy=no-user-gesture-required',
  // Its own addresses as they are: the phone sits behind the emulator's small network and cannot look up a .local name.
  '--disable-features=WebRtcHideLocalIpsWithMdns', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
];
const bytesOf = (samples) => Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).toString('base64');
const samplesOf = (text) => new Int16Array(Uint8Array.from(Buffer.from(text, 'base64')).buffer);

/** An invented login, shaped as Codex keeps one: `token` and `account` are what the service asks for. Nothing in it opens anything. */
export function inventedLogin() {
  const part = (value) => Buffer.from(JSON.stringify(value)).toString('base64url'), some = (bytes) => `stand-in-${randomBytes(bytes).toString('hex')}`;
  const token = some(12), account = some(6), id = `${part({ alg: 'none' })}.${part({ sub: account, email: 'nobody@example.com' })}.none`;
  return { token, account, file: { auth_mode: 'chatgpt', OPENAI_API_KEY: null, last_refresh: new Date().toISOString(), tokens: { id_token: id, access_token: token, refresh_token: some(12), account_id: account } } };
}

/** `sentences` as in voiceStandIn, and so are `keep` and `seen`. `login`: inventedLogin(). `profile`: an empty folder for the browser.
 *  `turn('open' | 'login run out' | 'gone')`: how the doors behave from here on. */
export async function liveStandIn({ sentences, WebSocketServer, login, profile, log, keep, port = LIVE_PORT, host = '127.0.0.1' }) {
  const seen = { dictated: [], calls: [], refused: 0, asked: [] }, legs = new Map(), recognised = recogniser(sentences);
  let page, doors = 'open', no = 0;
  const allowed = (request) => request.headers.authorization === `Bearer ${login.token}` && request.headers['chatgpt-account-id'] === login.account;
  const tell = (message) => { if (page?.readyState !== 1) throw new Error('the browser at the other end is not there'); page.send(JSON.stringify(message)); };

  const server = http.createServer(async (request, response) => {
    const answer = (status, body, more = {}) => { const raw = typeof body === 'string'; response.writeHead(status, { 'content-type': raw ? 'application/sdp' : 'application/json', ...more }); response.end(raw ? body : JSON.stringify(body)); };
    const { pathname } = new URL(request.url, 'http://x');
    try {
      if (pathname === '/peer') { response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return response.end(PAGE); }
      seen.asked.push(`${request.method} ${pathname}`);
      if (doors === 'gone') return request.socket.destroy();
      if (doors === 'login run out' || !allowed(request)) {
        seen.refused += 1; log(`   the ChatGPT stand-in refused ${request.method} ${pathname}: ${allowed(request) ? 'the login has run out' : 'another login, or none'}`);
        return answer(401, { error: { message: 'Provided authentication token is expired. Please try signing in again.', code: 'token_expired' } });
      }
      if (request.method === 'POST' && pathname === '/backend-api/codex/realtime/calls') {
        const { sdp, session } = await new Response(request).json(), id = `rtc_${randomBytes(9).toString('hex')}`;
        if (!/^m=audio/m.test(sdp ?? '')) return answer(400, { error: { message: 'an offer without a sound line' } });
        const addresses = (text) => (text.match(/^a=candidate/gm) ?? []).length;
        const leg = { id, mine: { ms: 0, loudMs: 0, sentences: [], answered: 0, open: true, ice: [], peer: [] } };
        legs.set(id, leg);
        const given = await new Promise((resolve, reject) => { leg.answered = resolve; leg.refused = reject; setTimeout(() => reject(new Error('no answer from the browser within 15 s')), 15_000); tell({ t: 'offer', id, sdp }); });
        log(`   the ChatGPT stand-in got a call for ${session?.model}: ${addresses(sdp)} addresses in the offer, ${addresses(given)} in its answer`);
        leg.hear = listener(leg.mine, { began: () => undefined, ended: (heard) => { said(leg, heard).catch((error) => log(`   it could not answer: ${error.message}`)); } });
        return answer(201, given, { location: `/v1/realtime/calls/${id}` });
      }
      if (request.method === 'POST' && pathname === '/backend-api/transcribe') {
        const form = await new Response(request, { headers: { 'content-type': request.headers['content-type'] } }).formData();
        const { what } = recognised(await decoded(Buffer.from(await form.get('file').arrayBuffer())));
        seen.dictated.push(what); log(`   the ChatGPT stand-in got a recording: ${JSON.stringify(what)}`);
        return answer(200, { text: what.text });
      }
      log(`   the ChatGPT stand-in was asked for ${request.method} ${pathname}, which it does not have`);
      return answer(503, { error: { message: 'nothing here' } });
    } catch (error) { log(`   the ChatGPT stand-in failed: ${error.stack ?? error}`); return answer(500, { error: { message: 'failed' } }); }
  });

  /** A call counts once both its ways are there: the sound by WebRTC, and the control socket. */
  const counted = (leg) => {
    if (leg.counted || !leg.ws || leg.mine.peer.at(-1) !== 'connected') return;
    leg.counted = true; seen.calls.push(leg.mine);
    log(`   the call ${leg.id} stands: ICE ${leg.mine.ice.join(' > ')}, peer ${leg.mine.peer.join(' > ')}`);
  };
  const over = (leg, why) => {
    if (!leg.mine.open) return;
    leg.mine.open = false; if (page?.readyState === 1) tell({ t: 'close', id: leg.id });
    log(`   the call ${leg.id} ended (${why}): ${JSON.stringify({ ...leg.mine, sentences: leg.mine.sentences.length })}`);
  };
  const say = (leg, type, more = {}) => { if (leg.ws?.readyState === 1) leg.ws.send(JSON.stringify({ type, event_id: `event_${++no}`, ...more })); };
  async function said(leg, heard) {
    const { what: is, one } = recognised(heard), what = { ...is, file: keep?.(heard) }, person = { id: `turn_${++no}`, role: 'user' }, agent = { id: `turn_${++no}`, role: 'assistant' };
    leg.mine.sentences.push(what); log(`   the ChatGPT stand-in heard in the call: ${JSON.stringify(what)}`);
    if (!one) return;
    say(leg, 'turn.created', { turn: person });
    say(leg, 'input_transcript.delta', { delta: what.text });
    say(leg, 'turn.done', { turn: { ...person, transcript: what.text } });
    if (!one.answer) return;
    say(leg, 'turn.created', { turn: agent });
    tell({ t: 'say', id: leg.id, pcm: bytesOf(one.answer.samples) });
    say(leg, 'output_transcript.delta', { delta: one.answer.text });
    await sleep(one.answer.samples.length / RATE * 1000);
    say(leg, 'output_audio.done');
    say(leg, 'turn.done', { turn: { ...agent, transcript: one.answer.text } });
    leg.mine.answered += 1;
  }

  const sockets = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    const { pathname } = new URL(request.url, 'http://x'), leg = legs.get(/^\/v1\/live\/(rtc_\w+)$/.exec(pathname)?.[1]);
    if (pathname === '/peer') return sockets.handleUpgrade(request, socket, head, fromPage);
    if (doors !== 'open' || !leg || !allowed(request)) return socket.end(`HTTP/1.1 ${leg ? 401 : 404} no\r\n\r\n`);
    return sockets.handleUpgrade(request, socket, head, (ws) => {
      leg.ws = ws; counted(leg);
      ws.on('error', () => undefined);
      ws.on('message', (data) => {
        const event = JSON.parse(String(data));
        if (event.type === 'session.close') { say(leg, 'session.closed'); over(leg, 'closed by Autark'); ws.close(); }
        else log(`   the ChatGPT stand-in was told: ${event.type}${event.channel ? ` (${event.channel})` : ''}`);
      });
      ws.on('close', () => { if (leg.ws === ws) over(leg, 'its control socket is gone'); });
    });
  });
  function fromPage(ws) {
    page = ws;
    ws.on('error', () => undefined);
    ws.on('message', (data) => {
      const { t, id, ...more } = JSON.parse(String(data)), leg = legs.get(id);
      if (t === 'sound') leg?.hear?.(samplesOf(more.pcm));
      else if (t === 'answer') leg?.answered(more.sdp);
      else if (t === 'failed') { log(`   the browser at the other end: ${more.why}`); leg?.refused(new Error(more.why)); }
      else if (t === 'state' && leg) { leg.mine[more.of].push(more.is); if (more.is === 'failed') log(`   the call ${id}: ${more.of} failed`); counted(leg); }
      else if (t === 'path') log(`   the sound of ${id} goes ${more.path}`);
    });
  }

  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  const chrome = spawn(process.env.CHROME ?? 'google-chrome', [...CHROME, `--user-data-dir=${profile}`, `http://${host}:${port}/peer`], { stdio: ['ignore', 'ignore', 'pipe'] });
  let lastWords = '';
  chrome.stderr.on('data', (text) => { lastWords = (lastWords + text).slice(-2000); });
  chrome.once('error', (error) => { lastWords = error.message; });
  const close = () => { chrome.kill('SIGKILL'); for (const ws of sockets.clients) ws.terminate(); server.closeAllConnections(); server.close(); };
  try { await until(() => page?.readyState, (ready) => ready === 1, 'the browser at the other end of the call', 60_000); } catch (error) { close(); throw new Error(`${error.message}; it said: ${lastWords}`); }
  return { port, seen, turn: (to) => { doors = to; log(`   the ChatGPT stand-in from here on: ${to}`); }, close };
}
