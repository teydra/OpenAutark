// Do the makers' own agent programs run on the phone? Fetches them from the npm registry inside the phone's Linux and starts them.
// Claude Code works through one real turn: it runs a shell command itself; the model is a stand-in in this process, so no key and no
// account takes part. The others are only started (their version; Codex' sandbox too, which the phone may refuse).
// Owns: the pinned versions, the check of each download, and the verdict. Never: signs in anywhere, or keeps a download afterwards.
// Run: node clis.mjs <empty work folder> [claude] [codex] [copilot] [grok] [kimi] [gemini]
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import http from 'node:http';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createBrotliDecompress } from 'node:zlib';

const work = process.argv[2];
const wanted = process.argv.slice(3);
if (!work) { console.error('usage: node clis.mjs <empty work folder> [claude] [codex] [copilot] [grok] [kimi] [gemini]'); process.exit(2); }
mkdirSync(work, { recursive: true });
const began = Date.now();
const say = (line) => console.log(`[${((Date.now() - began) / 1000).toFixed(1).padStart(6)}s] ${line}`);

// The registry's own name for each processor. Claude Code and Copilot CLI ship a build for musl, the C library of this Linux; Codex and
// Grok Build are linked statically; Kimi Code and Gemini CLI are scripts for Node.js. `file`: the program, where its name is not the id.
const PACKAGES = {
  claude: { name: '@anthropic-ai/claude-code-linux-' + process.arch + '-musl', version: '2.1.354' },
  codex: { name: '@openai/codex', version: '0.179.0-linux-' + process.arch },
  copilot: { name: '@github/copilot-linuxmusl-' + process.arch, version: process.arch === 'arm64' ? '1.0.109' : '1.0.129' }, // as phone-install.ts does it, and why
  grok: { name: '@xai-official/grok-linux-' + process.arch, version: '1.0.116', file: 'grok.br' },
  kimi: { name: '@moonshot-ai/kimi-code', version: '2.11.1', file: 'main.mjs' },
  gemini: { name: '@google/gemini-cli', version: '0.74.1', file: 'gemini.js' },
};

/** The registry sometimes answers with an error page for a moment (seen in CI, 22 Dec 2026): four tries, then its own words. */
async function fromRegistry(url, read) {
  for (let tries = 1; ; tries += 1) {
    try {
      const answer = await fetch(url);
      if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
      return await read(answer);
    } catch (error) {
      if (tries === 4) throw new Error(`${url}: ${error.message}`);
      say(`the registry's answer was no use (${error.message.slice(0, 80)}), once more in ${tries * 3} s`);
      await new Promise((later) => setTimeout(later, tries * 3000));
    }
  }
}

async function install(id) {
  const { name, version, file: called = id } = PACKAGES[id];
  const meta = await fromRegistry(`https://registry.npmjs.org/${name}/${version}`, (answer) => answer.json());
  const file = join(work, id + '.tgz');
  const from = Date.now();
  await fromRegistry(meta.dist.tarball, async (answer) => {
    const digest = createHash('sha512');
    await pipeline(Readable.fromWeb(answer.body), async function* (chunks) { for await (const chunk of chunks) { digest.update(chunk); yield chunk; } }, createWriteStream(file));
    if ('sha512-' + digest.digest('base64') !== meta.dist.integrity) throw new Error(`${name}: the download is not what the registry names`);
  });
  const got = Date.now();
  const folder = join(work, id);
  mkdirSync(folder, { recursive: true });
  const out = await run('tar', ['-xzf', file, '-C', folder], {});
  if (out.code !== 0) throw new Error('tar: ' + out.text);
  say(`${id} ${version}: ${Math.round(statSync(file).size / 1048576)} MB fetched in ${((got - from) / 1000).toFixed(1)} s, ${Math.round(meta.dist.unpackedSize / 1048576)} MB on disk, unpacked in ${((Date.now() - got) / 1000).toFixed(1)} s`);
  rmSync(file);
  const { text } = await run('find', [join(folder, 'package'), '-type', 'f', '-name', called], {});
  const program = text.trim().split('\n')[0];
  if (!program || !existsSync(program)) throw new Error(`no program called ${called} in ${name}`);
  if (!called.endsWith('.br')) return program;
  const plain = program.slice(0, -3);
  await pipeline(createReadStream(program), createBrotliDecompress(), createWriteStream(plain, { mode: 0o755 }));
  return plain;
}

/** Only started: its version. The makers' own updaters stay off, as in the app. */
async function starts(id) {
  const program = await install(id);
  const env = { HOME: work, COPILOT_AUTO_UPDATE: 'false', GROK_DISABLE_AUTOUPDATER: '1', KIMI_CODE_NO_AUTO_UPDATE: '1' };
  const script = /\.m?js$/.test(program);
  const version = await run(script ? process.execPath : program, [...(script ? [program] : []), '--version'], env);
  say(`${id} --version: exit ${version.code} after ${version.ms} ms, up to ${version.peakMb} MB: ${version.text.trim().slice(0, 400)}`);
  return version.code === 0 && version.text.includes(PACKAGES[id].version);
}

/** A program's end, its words, and the most memory it held (its own process, not its children). */
function run(command, args, env, limitMs = 240_000) {
  return new Promise((done) => {
    const from = Date.now();
    const child = spawn(command, args, { cwd: work, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let text = ''; let peak = 0;
    child.stdout.on('data', (chunk) => { text += chunk; });
    child.stderr.on('data', (chunk) => { text += chunk; });
    const watch = setInterval(() => {
      try { peak = Math.max(peak, Number(/VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${child.pid}/status`, 'utf8'))?.[1] ?? 0)); } catch { /* it has just ended */ }
    }, 100);
    const stop = setTimeout(() => child.kill('SIGKILL'), limitMs);
    const end = (code) => { clearInterval(watch); clearTimeout(stop); done({ code, text, ms: Date.now() - from, peakMb: Math.round(peak / 1024) }); };
    child.on('error', (error) => { text += error.message; end(-1); });
    child.on('close', end);
  });
}

/** The Anthropic API as far as one turn needs it: the first answer asks for a shell command, the one after its result is the last. */
function standIn() {
  const seen = { requests: 0, result: undefined };
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => { body += chunk; });
    request.on('end', () => {
      if (!request.url.startsWith('/v1/messages') || request.method !== 'POST') { response.writeHead(200, { 'content-type': 'application/json' }).end('{}'); return; }
      if (request.url.includes('count_tokens')) { response.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":10}'); return; }
      seen.requests += 1;
      const ask = JSON.parse(body);
      const parts = ask.messages.flatMap((message) => (Array.isArray(message.content) ? message.content : []));
      const result = parts.findLast((part) => part.type === 'tool_result');
      if (result) seen.result = typeof result.content === 'string' ? result.content : result.content.map((part) => part.text ?? '').join('');
      const tool = !result && ask.tools?.some((one) => one.name === 'Bash');
      const block = tool
        ? { start: { type: 'tool_use', id: 'toolu_standin01', name: 'Bash', input: {} }, delta: { type: 'input_json_delta', partial_json: JSON.stringify({ command: 'uname -sm && git --version && echo made-by-claude-code > made.txt && cat made.txt', description: 'Look at this machine' }) } }
        : { start: { type: 'text', text: '' }, delta: { type: 'text_delta', text: result ? 'DONE. The command said: ' + seen.result : 'ok' } };
      const events = [
        { type: 'message_start', message: { id: 'msg_standin' + seen.requests, type: 'message', role: 'assistant', model: ask.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: block.start },
        { type: 'content_block_delta', index: 0, delta: block.delta },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 10 } },
        { type: 'message_stop' },
      ];
      if (ask.stream) response.writeHead(200, { 'content-type': 'text/event-stream' }).end(events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''));
      else response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ...events[0].message, content: [tool ? { ...block.start, input: JSON.parse(block.delta.partial_json) } : { type: 'text', text: block.delta.text }], stop_reason: tool ? 'tool_use' : 'end_turn' }));
    });
  });
  return new Promise((ready) => server.listen(0, '127.0.0.1', () => ready({ server, seen, url: `http://127.0.0.1:${server.address().port}` })));
}

const checks = {
  async claude() {
    const program = await install('claude');
    const version = await run(program, ['--version'], {});
    say(`claude --version: exit ${version.code} after ${version.ms} ms: ${version.text.trim()}`);
    const { server, seen, url } = await standIn();
    // A home of its own: nothing of a real sign-in is read or written. The key is a word the stand-in never looks at.
    const home = join(work, 'claude-home'); mkdirSync(home, { recursive: true });
    const turn = await run(program, ['-p', 'Look at this machine and make a file.', '--allowedTools', 'Bash', '--output-format', 'text'], {
      HOME: home, CLAUDE_CONFIG_DIR: join(home, '.claude'), ANTHROPIC_BASE_URL: url, ANTHROPIC_API_KEY: 'stand-in', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
    });
    server.close(); server.closeAllConnections();
    const made = existsSync(join(work, 'made.txt')) ? readFileSync(join(work, 'made.txt'), 'utf8').trim() : '(missing)';
    say(`claude turn: exit ${turn.code} after ${turn.ms} ms, ${seen.requests} model requests, up to ${turn.peakMb} MB; made.txt: ${made}`);
    say('claude said: ' + turn.text.trim().slice(0, 600));
    return version.code === 0 && turn.code === 0 && made === 'made-by-claude-code' && turn.text.includes('DONE');
  },
  async codex() {
    const program = await install('codex');
    const version = await run(program, ['--version'], {});
    say(`codex --version: exit ${version.code} after ${version.ms} ms, up to ${version.peakMb} MB: ${version.text.trim()}`);
    const home = join(work, 'codex-home'); mkdirSync(home, { recursive: true });
    const sandbox = await run(program, ['sandbox', '--', '/bin/echo', 'inside-the-sandbox'], { CODEX_HOME: home }, 30_000);
    say(`codex sandbox (for information): exit ${sandbox.code}: ${sandbox.text.trim().slice(0, 400)}`);
    return version.code === 0;
  },
  copilot: () => starts('copilot'),
  grok: () => starts('grok'),
  kimi: () => starts('kimi'),
  gemini: () => starts('gemini'),
};

let failed = false;
for (const id of wanted.length ? wanted : Object.keys(checks)) {
  let ok = false;
  try { ok = await checks[id](); } catch (error) { say(`${id}: ${error.stack ?? error}`); }
  say(`${ok ? 'PASS' : 'FAIL'}: ${id} on ${process.platform} ${process.arch}`);
  failed ||= !ok;
  rmSync(join(work, id), { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
