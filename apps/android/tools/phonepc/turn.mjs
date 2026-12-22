// One agent turn on the machine this script runs on, with nothing outside it: the real headless runtime, its real tools
// (files, shell, git) and a stand-in for the model that answers from here. In the phone proof (.github/workflows/phone-pc.yml)
// that machine is the Linux userland inside the Android app, so no PC and no model account takes part.
// Owns: the stand-in model (OpenAI Chat Completions, streamed), starting runtime-cli in a new data folder, sending the
// person's line, waiting for the agent's last answer, and checking what the turn left on disk.
// Never: uses a key or a real model, prints the runtime's token, touches a data folder that was there before.
// Run: node turn.mjs <folder with app/runtime-cli.mjs> <empty work folder> [how many agents at once]

import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const [appArg, workArg, agentsArg] = process.argv.slice(2);
if (!appArg || !workArg) { console.error('usage: node turn.mjs <runtime folder> <work folder> [agents]'); process.exit(2); }
const appRoot = path.resolve(appArg); // the runtime starts in the work folder
const work = path.resolve(workArg);
const count = Math.max(1, Number(agentsArg ?? 1) || 1);
const data = path.join(work, 'data');
const MODEL = 'stand-in-1';
const LIMIT = Number(process.env.TURN_LIMIT_MS ?? 240_000);
const t0 = Date.now();
const log = (text) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${text}`);
const clip = (text, max = 700) => { const one = String(text).trim(); return one.length > max ? `${one.slice(0, max)} …` : one; };
mkdirSync(data, { recursive: true });

/** What the stand-in model does with the tools it is given, one call per step; each step sees the results so far. */
const plan = (dir, results) => [
  { tool: /files.?.?write$/, args: { path: path.join(dir, 'hello.sh'), content: '#!/bin/sh\necho "hello from $(uname -m), $(. /etc/os-release && echo $PRETTY_NAME)"\n' } },
  { tool: /shell.?.?exec$/, args: { command: 'git init -q . && chmod +x hello.sh && git add hello.sh && git -c user.name=Agent -c user.email=agent@example.invalid commit -q -m "First commit from the phone" && git log --stat --oneline', cwd: dir } },
  { tool: /shell.?.?exec$/, args: { command: './hello.sh | tee result.txt && uname -sr && id -u && git status --short', cwd: dir } },
  { tool: /files.?.?read$/, args: { path: path.join(dir, 'result.txt') } },
];

/** Its last answer, in the block that carries an agent's words into the chat. */
const answer = (chat, results) => `<chat to="${chat}">DONE after ${results.length} tool calls. The file says: ${clip(String(results.at(-1)?.content ?? ''), 300)}</chat>`;

/** The stand-in: /v1/models and /v1/chat/completions. A request without tools (a title, a weighing) gets one word. */
function standIn() {
  const seen = { requests: 0 };
  const server = http.createServer((req, res) => {
    if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ object: 'list', data: [{ id: MODEL, object: 'model' }] })); return; }
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      seen.requests += 1;
      const tools = (body.tools ?? []).map((tool) => tool.function?.name ?? '');
      const text = JSON.stringify(body.messages);
      const dir = /WORKDIR=([^\s"\\]+(?:\\\\[^\s"\\]+)*)/.exec(text)?.[1]?.replaceAll('\\\\', '\\');
      const chat = /CHAT=([\w.-]+)/.exec(text)?.[1];
      const lastPerson = body.messages.findLastIndex((message) => message.role === 'user');
      const results = body.messages.slice(lastPerson + 1).filter((message) => message.role === 'tool');
      const step = dir ? plan(dir, results)[results.length] : undefined;
      const name = step && tools.find((tool) => step.tool.test(tool));
      if (dir && results.length) log(`  step ${results.length} gave: ${clip(typeof results.at(-1).content === 'string' ? results.at(-1).content : JSON.stringify(results.at(-1).content), 500)}`);
      log(`model request ${seen.requests}: ${tools.length} tools, ${results.length} results -> ${name ? `${name} ${clip(JSON.stringify(step.args), 260)}` : step && tools.length ? 'no such tool' : `words (tools offered: ${tools.length ? 'yes' : 'no'})`}`);
      let delta; let finish = 'stop';
      if (step && name) {
        delta = { role: 'assistant', content: null, tool_calls: [{ index: 0, id: `call_${results.length + 1}_${Date.now()}`, type: 'function', function: { name, arguments: JSON.stringify(step.args) } }] };
        finish = 'tool_calls';
      } else if (step && tools.length) {
        delta = { role: 'assistant', content: `STOPPED: no tool like ${step.tool} among ${tools.join(', ')}` };
      } else {
        delta = { role: 'assistant', content: dir ? answer(chat, results) : 'ok' };
      }
      const base = { id: `chatcmpl-${seen.requests}`, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: MODEL };
      const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
      if (!body.stream) { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ...base, choices: [{ index: 0, message: delta, finish_reason: finish }], usage })); return; }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const event = (value) => res.write(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', ...value })}\n\n`);
      event({ choices: [{ index: 0, delta, finish_reason: null }] });
      event({ choices: [{ index: 0, delta: {}, finish_reason: finish }], usage });
      res.end('data: [DONE]\n\n');
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, seen, close: () => server.close() })));
}

/** VmRSS of a process and everything under it, in MB, from /proc (Linux only; elsewhere empty). */
function memory(rootPid) {
  if (process.platform !== 'linux') return undefined;
  try {
    const rows = execFileSync('ps', ['-o', 'pid,ppid,rss,comm'], { encoding: 'utf8' }).trim().split('\n').slice(1).map((line) => line.trim().split(/\s+/));
    const kb = (text) => /m$/i.test(text) ? parseFloat(text) * 1024 : /g$/i.test(text) ? parseFloat(text) * 1048576 : Number(text);
    const kids = new Set([String(rootPid)]);
    for (let grew = true; grew;) { grew = false; for (const [pid, ppid] of rows) if (kids.has(ppid) && !kids.has(pid)) { kids.add(pid); grew = true; } }
    const mine = rows.filter(([pid]) => kids.has(pid));
    return { processes: mine.length, rssMb: Math.round(mine.reduce((sum, row) => sum + (kb(row[2]) || 0), 0) / 1024) };
  } catch (error) { return { error: String(error.message).split('\n')[0] }; }
}

const model = await standIn();
log(`machine: ${os.type()} ${os.release()} ${os.arch()}, node ${process.version}, ${Math.round(os.totalmem() / 1048576)} MB RAM, uid ${process.getuid?.() ?? '-'}`);
log(`stand-in model on 127.0.0.1:${model.port}`);

const child = spawn(process.execPath, [path.join(appRoot, 'app', 'runtime-cli.mjs'), '--data', data, '--resources', path.join(appRoot, 'resources'), '--peer', 'off', '--port', '0'],
  { cwd: work, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, AUTARK_NO_COUNT: '1' } });
let stderr = '';
child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-60_000); });
const end = (code) => { child.kill('SIGTERM'); model.close(); setTimeout(() => process.exit(code), 1500); };
let failed = false;
const fail = (why) => { failed = true; log(`FAIL: ${why}`); console.log(`--- the runtime's last lines\n${stderr.slice(-6000)}`); end(1); };
process.on('uncaughtException', (error) => fail(error?.stack ?? error));

const { port, token } = await new Promise((resolve, reject) => {
  let out = '';
  const timer = setTimeout(() => reject(new Error('the runtime did not start within 180 s')), 180_000);
  child.stdout.on('data', (chunk) => { out += chunk; const line = out.split('\n').find((entry) => entry.trim().startsWith('{')); if (line) { clearTimeout(timer); resolve(JSON.parse(line)); } });
  child.once('exit', (code) => reject(new Error(`the runtime ended with ${code}`)));
});
log(`runtime up on 127.0.0.1:${port}; ${JSON.stringify(memory(child.pid) ?? {})}`);

let id = 0;
async function call(method, params = {}) {
  const res = await fetch(`http://127.0.0.1:${port}/rpc`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ id: ++id, method, params }) });
  const answer = await res.json();
  if (answer.error) throw new Error(`${method}: ${answer.error.code ?? ''} ${answer.error.message ?? JSON.stringify(answer.error)}`);
  return answer.result;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await call('settings.update', { onboarding: { completed: true, step: 'done' } });
await call('accounts.add', { provider: 'vllm', label: 'Stand-in', baseUrl: `http://127.0.0.1:${model.port}/v1` });
const models = await call('models.list', { refresh: true });
log(`models: ${models.filter((entry) => entry.available !== false).map((entry) => entry.id).join(', ') || 'none'}`);
const manager = (await call('agents.list')).find((agent) => agent.template === 'manager');
if (!manager) fail('the first run made no manager');

/** One agent, one chat, one line of the person, until its final answer. */
async function turn(agent, n) {
  const dir = path.join(work, `repo-${n}`);
  mkdirSync(dir, { recursive: true });
  const chat = await call('chats.create', { title: `Phone ${n}`, agentIds: [agent.id] });
  const began = Date.now();
  await call('messages.send', { conversationId: chat.id, body: `Write hello.sh, commit it with git, run it and read its result. CHAT=${chat.id} WORKDIR=${dir}` });
  for (;;) {
    await sleep(500);
    const messages = await call('messages.list', { conversationId: chat.id, limit: 50 });
    const last = messages.findLast((message) => message.authorId === agent.id && message.state === 'final' && message.kind !== 'status');
    if (last) {
      log(`agent ${n} answered after ${((Date.now() - began) / 1000).toFixed(1)} s: ${clip(last.body)}`);
      return { dir, body: last.body };
    }
    if (Date.now() - began > LIMIT) throw new Error(`agent ${n} did not answer within ${LIMIT / 1000} s; ${model.seen.requests} model requests; messages: ${clip(JSON.stringify(messages.map((message) => ({ kind: message.kind, state: message.state, body: message.body }))), 2500)}`);
  }
}

const agents = [manager];
for (let n = 2; n <= count; n += 1) agents.push(await call('agents.create', { name: `Phone ${n}`, managerId: manager.id, mode: 'general' }));
let peak = memory(child.pid);
const watch = setInterval(() => { const now = memory(child.pid); if (now?.rssMb && now.rssMb > (peak?.rssMb ?? 0)) peak = now; }, 700);
const ended = await Promise.all(agents.map((agent, at) => turn(agent, at + 1)));
clearInterval(watch);
log(`model requests: ${model.seen.requests}; runtime and its children at the peak: ${JSON.stringify(peak ?? {})}, now: ${JSON.stringify(memory(child.pid) ?? {})}`);

// What the turn left, read past the runtime: the files on disk and git's own answer.
for (const { dir, body } of ended) {
  if (!/^DONE after 4 tool calls/.test(body)) { fail(`the turn did not go through its four steps in ${dir}`); break; }
  const result = existsSync(path.join(dir, 'result.txt')) ? readFileSync(path.join(dir, 'result.txt'), 'utf8').trim() : '';
  const commits = execFileSync('git', ['-C', dir, 'log', '--format=%h %an: %s'], { encoding: 'utf8' }).trim();
  log(`on disk ${dir}: result.txt = "${result}"; git log = "${commits}"`);
  if (!result.startsWith('hello from ') || !commits.includes('First commit from the phone')) { fail('the files or the commit are missing'); break; }
}
if (!failed) { log(`PASS: ${ended.length} agent turn(s) with files, shell and git on this machine`); end(0); }
