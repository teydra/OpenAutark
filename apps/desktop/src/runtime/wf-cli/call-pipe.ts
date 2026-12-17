// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.9, package P4): `wf call pipe --chat <id> [--source person|app:<name>]`
// – a call's audio through the terminal: raw PCM16 LE mono 24 kHz on stdin goes into the call (the Audio Port,
// runtime/calls/audio-port/server.ts), the call's audio comes out on stdout, state lines go to stderr. The port's address
// and token come from the runtime (calls.audioPort, owner scope – the token is never printed); --url / --token reach a
// port directly (tests, another runtime). From an agent's shell the pipe says which agent it is (with its proof, as its
// Hello does): the port then never takes the audio for the person's, and --source person is refused.
// After stdin ends it waits until the audio sent has played and the voice has been quiet for --tail seconds (default 4),
// then ends the call.
//   ffmpeg -i in.wav -f s16le -ar 24000 -ac 1 - | wf call pipe --chat 4.1.11 | ffplay -f s16le -ar 24000 -ac 1 -
// wf-cli takes node: builtins only, so the socket is Node's own WebSocket (Node 22+; Electron 45) and the token rides in the URL's
// ?token= (the port takes it there as well as in a header) – the URL is never printed.
// Owns: that command's options and its stream loop. Never: prints the token, or writes text to stdout (it is audio).

import { AGENT_PROOF_ENV } from '../../shared/api/protocol.ts';
import { text, type Parsed } from './args.ts';
import { CliError } from './errors.ts';
import type { Ctx } from './commands.ts';

export interface PipeOptions { chat?: string; call?: string; source: string; url?: string; token?: string; tailMs: number }

/** The pipe's options, checked before anything connects. */
export function pipeOptions(parsed: Parsed): PipeOptions {
  const chat = text(parsed, 'chat');
  const call = text(parsed, 'call');
  if (!chat === !call) throw new CliError('bad_request', 'wf call pipe needs --chat <chat id> or --call <call id> (one of them).');
  const source = text(parsed, 'source') ?? 'person';
  if (!/^(person|app:[\w .-]{1,40}|caller:[\w .+()-]{1,40})$/.test(source)) throw new CliError('bad_request', '--source is person, app:<name> or caller:<label>.');
  const url = text(parsed, 'url');
  if (url !== undefined && !/^ws:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}\//.test(url)) throw new CliError('bad_request', '--url must be the Audio Port on this PC (ws://127.0.0.1:<port>/calls/audio).');
  const tail = text(parsed, 'tail');
  const seconds = tail === undefined ? 4 : Number(tail);
  if (!Number.isFinite(seconds) || seconds < 0.5 || seconds > 120) throw new CliError('bad_request', '--tail is seconds from 0.5 to 120.');
  return { ...(chat ? { chat } : {}), ...(call ? { call } : {}), source, ...(url ? { url } : {}), ...(text(parsed, 'token') ? { token: text(parsed, 'token') } : {}), tailMs: Math.round(seconds * 1000) };
}

export interface PipeIo {
  stdin: NodeJS.ReadableStream;
  stdout: { write(chunk: Uint8Array): unknown };
  /** State lines for people (stderr). */
  note(line: string): void;
}

/** Whether a PCM16 frame holds voice, not the silence a WebRTC engine keeps sending between turns. */
export function loud(frame: Uint8Array, threshold = 500): boolean {
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength - (frame.byteLength % 2));
  for (let at = 0; at < view.byteLength; at += 2) if (Math.abs(view.getInt16(at, true)) > threshold) return true;
  return false;
}

const processIo: PipeIo = { stdin: process.stdin, stdout: process.stdout, note: (line) => process.stderr.write(`${line}\n`) };

export async function callPipe(ctx: Ctx, io: PipeIo = processIo): Promise<void> {
  const options = pipeOptions(ctx.parsed);
  if (ctx.agent && text(ctx.parsed, 'source') === 'person') throw new CliError('forbidden', 'An agent\'s audio is never the person\'s own voice: leave --source out (it is heard as yours) or name what it is with app:<name> or caller:<label>.');
  let { url, token } = options;
  if (!url || !token) {
    const info = await ctx.rpc.call('calls.audioPort', {}) as { on: boolean; url?: string; token?: string };
    if (!info.on || !info.url) throw new CliError('unavailable', 'The Audio Port is off. Turn it on: wf call settings.update \'{"calls":{"audioPort":true}}\' (or in Settings › General).');
    url ??= info.url;
    token ??= info.token;
    if (!token) throw new CliError('forbidden', 'The Audio Port\'s token is only given to this PC\'s own connection; pass --token.');
  }
  const address = new URL(url);
  address.searchParams.set('token', token);
  if (ctx.agent) { address.searchParams.set('agent', ctx.agent); address.searchParams.set('proof', process.env[AGENT_PROOF_ENV]?.trim() ?? ''); }
  const ws = new WebSocket(address.href);
  ws.binaryType = 'arraybuffer';
  await new Promise<void>((resolve, reject) => {
    let attachedAt = 0;
    let sentBytes = 0;
    let lastAudio = 0;
    let inputDone = false;
    let speaking = false;
    let carry: Buffer | null = null;
    let over = false;
    const finish = (error?: Error) => {
      if (over) return;
      over = true;
      clearInterval(timer);
      ctx.signal.removeEventListener('abort', stop);
      try { ws.close(1000); } catch { /* gone */ }
      if (error) reject(error); else resolve();
    };
    const stop = () => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'end' })); finish(); };
    ctx.signal.addEventListener('abort', stop, { once: true });
    const timer = setInterval(() => {
      if (!inputDone || !attachedAt || speaking) return;
      const played = attachedAt + sentBytes / 48; // 48 bytes per ms at 24 kHz PCM16
      if (Date.now() > Math.max(played, lastAudio) + options.tailMs) stop();
    }, 200);
    const send = (chunk: Buffer) => {
      let data = carry ? Buffer.concat([carry, chunk]) : chunk;
      carry = null;
      if (data.byteLength % 2) { carry = data.subarray(data.byteLength - 1); data = data.subarray(0, data.byteLength - 1); }
      for (let at = 0; at < data.byteLength; at += 960) { const piece = data.subarray(at, at + 960); sentBytes += piece.byteLength; ws.send(new Uint8Array(piece)); }
    };
    let opened = false;
    ws.addEventListener('open', () => { opened = true; ws.send(JSON.stringify({ t: 'attach', ...(options.chat ? { chatId: options.chat } : { callId: options.call }), source: options.source })); });
    // Node's WebSocket hides the HTTP status of a refused upgrade: before open it is a wrong token, the port's switch or its address
    ws.addEventListener('error', () => finish(new CliError('unavailable', opened ? 'The Audio Port connection broke.' : 'The Audio Port refused the connection or could not be reached (is it on, and is the token current?).')));
    ws.addEventListener('close', () => finish());
    ws.addEventListener('message', (message: MessageEvent) => {
      const data = message.data as unknown;
      if (typeof data !== 'string') { const pcm = new Uint8Array(data as ArrayBuffer); if (loud(pcm)) lastAudio = Date.now(); io.stdout.write(pcm); return; }
      let frame: Record<string, unknown>;
      try { frame = JSON.parse(data) as Record<string, unknown>; } catch { return; }
      if (frame.t === 'attached') {
        attachedAt = Date.now();
        io.note(`attached: call ${String(frame.callId)} in chat ${String(frame.conversationId)}`);
        io.stdin.on('data', (chunk: Buffer) => send(chunk));
        io.stdin.on('end', () => { inputDone = true; });
        io.stdin.resume?.();
      } else if (frame.t === 'speaking') { speaking = frame.who !== null; if (speaking) lastAudio = Date.now(); }
      else if (frame.t === 'transcript' && frame.final) io.note(`${frame.who === 'person' ? 'heard' : 'said'}: ${String(frame.text)}`);
      else if (frame.t === 'error') { io.note(`error: ${String(frame.message)}`); if (!attachedAt) finish(new CliError('unavailable', String(frame.message))); }
      else if (frame.t === 'ended') { io.note(`ended${frame.reason ? `: ${String(frame.reason)}` : ''}`); finish(); }
    });
  });
}
