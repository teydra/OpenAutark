// What the phone proofs share (turn.mjs, join.mjs, plans.mjs): a stand-in for the model that answers from here, starting the real headless
// runtime, calling its methods, and a port the phone can open too.
// Owns: the stand-in (how it is asked and answers: dialects.mjs) that walks a list of tool calls named in the person's line and closes the
// app's own tasks, its book of every turn and what each step gave, the runtime's start and its last error lines,
// and what a process and those under it hold in memory.
// Never: uses a key or a real model, prints the runtime's token, or takes an older line of a chat for the one a turn is about.

import { execFileSync, spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { dialectOf } from './dialects.mjs';

export const MODEL = 'stand-in-1';
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const clip = (text, max = 700) => { const one = String(text).trim(); return one.length > max ? `${one.slice(0, max)} …` : one; };
export function logger() {
  const t0 = Date.now();
  return (text) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${text}`);
}

/** A free port under those a system gives to connections going out (Linux and Android: from 32768). The phone opens the same number at
 *  its own loopback address (adb reverse), anew after every restart, and one from up there can be taken by then: "cannot bind listener:
 *  Address already in use" (24.12.2026, Android 11 just started; what held it was not written down, EmulatorPhone.ways now does). */
export async function lowPort(host = '127.0.0.1') {
  for (let tries = 1; ; tries++) {
    const port = 20_000 + Math.floor(Math.random() * 12_000), probe = net.createServer();
    if (await new Promise((resolve) => { probe.once('error', () => resolve(false)); probe.listen(port, host, () => probe.close(() => resolve(true))); })) return port;
    if (tries === 50) throw new Error('no free port between 20000 and 32000');
  }
}

/** What the turn is about: its last words from outside the model. A to-do of the app's own that came due (context/quest-text.ts names
 *  it), or the person's newest line with its marks, which stand side by side – so none is taken from an older line. */
const TASK = /^## Current (?:to-do|quest)\n(\S+) ·/m;
const LINE = /\bCHAT=([\w.-]+) WORKDIR=([^\s"]+)(?: TAG=([\w-]+))?(?: DEVICE=(\d+))?/g;
function subject(text) {
  const task = TASK.exec(text)?.[1];
  if (task) return { task };
  const line = [...text.matchAll(LINE)].at(-1);
  return line && { chat: line[1], dir: line[2], tag: line[3], device: line[4] ? Number(line[4]) : undefined };
}
/** A model that can draw nothing says so and closes the task; left open, the runtime rightly wakes the agent for it again (tasks/ownership.ts). */
const closing = (id) => [{ tool: /tasks.?.?save$/, args: { id, status: 'dropped', result: 'This stand-in for a model can draw no portrait.' }, gives: new RegExp(id.replaceAll('.', '\\.')) }];

/**
 * /v1/models and what a model is asked through (dialects.mjs). The person's line carries what the turn is about as marks
 * (`CHAT=… WORKDIR=…`): with them the stand-in makes the calls of `plan(marks, tools, results so far)` one after another – a later step may be
 * made of what an earlier one gave – and then says DONE into the chat, or FAILED when a step did not give what it `gives`. A step's `args` may depend on the
 * tool that was found for it. A request without marks or without tools (a title, a weighing) gets one word.
 * `say(body)` may answer a request without tools itself, with words or a promise of them; `claude`: the models an Anthropic key finds here (moon.mjs).
 * `hold(tag, results so far)` may give a promise: the answer waits for it. `seen.turns` is its book: one entry for every turn that began, with what it is about, when, its results, whether each was right, and the pictures it was shown (chat dialect).
 */
export function standIn({ plan, log, host = '127.0.0.1', hold = () => undefined, say = () => undefined, claude = [] }) {
  const seen = { requests: 0, turns: [], tools: {} }; // tools: the names offered to the turn about it
  const server = http.createServer((req, res) => {
    const plain = (value) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const dialect = dialectOf(req.url);
      if (req.method === 'GET' || req.method === 'HEAD') { plain({ object: 'list', data: (req.headers['anthropic-version'] ? claude : [MODEL]).map((id) => ({ id, object: 'model' })) }); return; }
      if (!dialect) { plain(req.url.includes('count_tokens') ? { input_tokens: 100 } : {}); return; }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { log(`a request to ${req.url} that is no JSON (${req.headers['content-encoding'] ?? 'plain'})`); res.writeHead(400).end(); return; }
      seen.requests += 1;
      const { tools, text, results, pictures } = dialect.read(body, (words) => subject(words) !== undefined);
      const own = tools.length ? undefined : say(body);
      if (own !== undefined) {
        const id = `${seen.requests}_${Date.now()}`;
        Promise.resolve(own).then((words) => dialect.write(res, body, { text: words }, id)).catch((error) => { log(`no answer: ${error.message}`); res.writeHead(500).end(); });
        return;
      }
      const about = tools.length ? subject(text) : undefined;
      const steps = !about ? [] : about.task ? closing(about.task) : plan(about, tools, results);
      const step = steps[results.length];
      const tool = step && tools.find((one) => step.tool.test(one.name));
      const args = tool && (typeof step.args === 'function' ? step.args(tool) : step.args);
      const wrong = results.flatMap((result, at) => (steps[at] && !steps[at].gives.test(result) ? [at + 1] : []));
      if (about) {
        const key = about.task ? `task ${about.task}` : about.tag ?? about.dir;
        if (!results.length) { seen.turns.push({ about: key, at: Date.now() }); seen.tools[key] = tools.map((one) => one.name); log(`TURN ${seen.turns.filter((turn) => turn.about === key).length} about ${key} begins`); }
        Object.assign(seen.turns.findLast((turn) => turn.about === key) ?? {}, { results, wrong, ended: !step, ...(step ? {} : { endedAt: Date.now() }), ...(pictures?.length ? { pictures } : {}) });
        if (results.length) log(`  step ${results.length} of ${key} gave${wrong.includes(results.length) ? ' something else than it should' : ''}: ${clip(results.at(-1), 500)}`);
      }
      log(`model request ${seen.requests}: ${tools.length} tools, ${results.length} results -> ${tool ? `${tool.name} ${clip(JSON.stringify(args), 260)}` : step ? 'no such tool' : `words (tools offered: ${tools.length ? 'yes' : 'no'})`}`);
      const answer = tool ? { call: { tool, args } }
        : step ? { text: `STOPPED: no tool like ${step.tool} among ${tools.map((one) => one.name).join(', ')}` }
          : { text: about?.dir ? `<chat to="${about.chat}">${wrong.length ? `FAILED in step ${wrong.join(', ')} of` : 'DONE after'} ${results.length} tool calls. The last one gave: ${clip(results.at(-1) ?? '', 300)}</chat>` : 'ok' };
      const write = () => dialect.write(res, body, answer, `${seen.requests}_${Date.now()}`), wait = about && hold(about.tag, results.length);
      if (wait) void wait.then(write); else write();
    });
  });
  return lowPort(host).then((port) => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve({ port, seen, close: () => { server.close(); server.closeAllConnections(); } }));
  }));
}

/** Which of the turns about one thing were cut off, so that the app takes them up again: those that never came to the model's last words, and
 *  those whose last words fell so close to a sudden end of the app (`ends`: from when to when it was ended) that nothing had kept them
 *  yet, with the next turn after that end. Two turns with no such end between them are never excused. */
export function cutOff(turns, ends = [], keepsMs = 5000) {
  return turns.filter((turn, at) => !turn.ended || ends.some(({ from, to }) => turn.at < to && turn.endedAt > from - keepsMs && turn.endedAt < to && turns[at + 1]?.at > from));
}

/** VmRSS of a process and everything under it, in MB, from /proc (Linux only; elsewhere empty). */
export function memory(rootPid) {
  if (process.platform !== 'linux') return undefined;
  try {
    const mine = under(rootPid);
    return { processes: mine.length, rssMb: Math.round(mine.reduce((sum, one) => sum + one.kb, 0) / 1024) };
  } catch (error) { return { error: String(error.message).split('\n')[0] }; }
}

/** A process and everything under it. */
export function under(rootPid) {
  const kb = (text) => (/m$/i.test(text) ? parseFloat(text) * 1024 : /g$/i.test(text) ? parseFloat(text) * 1048576 : Number(text)) || 0;
  const rows = execFileSync('ps', ['-o', 'pid,ppid,rss,args'], { encoding: 'utf8' }).trim().split('\n').slice(1)
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line)).filter(Boolean).map(([, pid, ppid, rss, args]) => ({ pid: Number(pid), ppid: Number(ppid), kb: kb(rss), args }));
  const kids = new Set([rootPid]);
  for (let grew = true; grew;) { grew = false; for (const { pid, ppid } of rows) if (kids.has(ppid) && !kids.has(pid)) { kids.add(pid); grew = true; } }
  return rows.filter(({ pid }) => kids.has(pid));
}

/** The real headless runtime; `says` gets every JSON line it prints, anything else goes to its log. `ready` is its first one, or why there was none. */
export function startRuntime({ appRoot, data, cwd, args = [], env = {}, stdin = 'ignore', says = () => {}, script = path.join(appRoot, 'app', 'runtime-cli.mjs'), channel = false }) {
  const child = spawn(process.execPath, [script, '--data', data, '--resources', path.join(appRoot, 'resources'), '--port', '0', ...args],
    { cwd, stdio: [stdin, 'pipe', 'pipe', ...(channel ? ['ipc'] : [])], env: { ...process.env, AUTARK_NO_COUNT: '1', ...env } });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-60_000); });
  const ready = new Promise((resolve, reject) => {
    let rest = '';
    const timer = setTimeout(() => reject(new Error('the runtime did not start within 180 s')), 180_000);
    child.stdout.on('data', (chunk) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        let said;
        try { said = JSON.parse(line); } catch { if (line.trim()) stderr += `[stdout] ${line}\n`; continue; }
        clearTimeout(timer);
        resolve(said);
        says(said);
      }
    });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`the runtime ended with ${code}\n${stderr.slice(-2000)}`)); });
  });
  ready.catch(() => undefined); // whoever waits for it hears it; nobody waiting is no crash
  return { child, ready, stderr: () => stderr };
}

/** The runtime's methods over its HTTP door on this machine; a connection per call: a machine that stands still for 5 s drops the kept ones, with the call on them. */
export function rpcTo(port, token) {
  let id = 0;
  return async (method, params = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/rpc`, { method: 'POST', headers: { authorization: `Bearer ${token}`, connection: 'close' }, body: JSON.stringify({ id: ++id, method, params }) });
    const answer = await res.json();
    if (answer.error) throw new Error(`${method}: ${answer.error.code ?? ''} ${answer.error.message ?? JSON.stringify(answer.error)}`);
    return answer.result;
  };
}

/** The same methods over the channel to a runtime of company-of-many.mjs, which takes it for the PC's own window: what only its person may do there. */
export function windowOf(child) {
  const open = new Map();
  let id = 0;
  child.on('message', (answer) => { open.get(answer?.id)?.(answer); open.delete(answer?.id); });
  child.once('exit', () => { for (const [, done] of open) done({ error: { message: 'the runtime ended' } }); open.clear(); });
  return async (method, params = {}) => {
    const answer = await new Promise((done) => { open.set(++id, done); child.send({ id, method, params }, (error) => { if (error) done({ error }); }); });
    if (answer.error) throw new Error(`${method}: ${answer.error.code ?? ''} ${answer.error.message ?? ''}`);
    return answer.result;
  };
}

/** The first run's questions are done and the stand-in is the one model account; gives the models that can be used. */
export async function useStandIn(call, baseUrl) {
  await call('settings.update', { onboarding: { completed: true, step: 'done' } });
  await call('accounts.add', { provider: 'vllm', label: 'Stand-in', baseUrl });
  return (await call('models.list', { refresh: true })).filter((entry) => entry.available !== false).map((entry) => entry.id);
}
