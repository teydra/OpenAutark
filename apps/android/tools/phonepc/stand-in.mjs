// What the phone proofs share (turn.mjs, join.mjs): a stand-in for the model that answers from here, starting the real headless
// runtime, and calling its methods.
// Owns: the stand-in (OpenAI Chat Completions, streamed) that walks a list of tool calls named in the person's line and closes the
// app's own tasks, its book of every turn and what each step gave, the runtime's start and its last error lines.
// Never: uses a key or a real model, prints the runtime's token, or takes an older line of a chat for the one a turn is about.

import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';

export const MODEL = 'stand-in-1';
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const clip = (text, max = 700) => { const one = String(text).trim(); return one.length > max ? `${one.slice(0, max)} …` : one; };
export function logger() {
  const t0 = Date.now();
  return (text) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s] ${text}`);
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
 * /v1/models and /v1/chat/completions. The person's line carries what the turn is about as marks (`CHAT=… WORKDIR=…`): with them the
 * stand-in makes the calls of `plan(marks)` one after another, each step seeing the results so far, and then says DONE into the
 * chat, or FAILED when a step did not give what it `gives`. A request without marks or without tools (a title, a weighing) gets one word.
 * `seen.turns` is its book: one entry for every turn that began, with what it is about, its results and whether each was right.
 */
export function standIn({ plan, log, host = '127.0.0.1' }) {
  const seen = { requests: 0, turns: [] };
  const words = (content) => (typeof content === 'string' ? content : JSON.stringify(content));
  const server = http.createServer((req, res) => {
    if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ object: 'list', data: [{ id: MODEL, object: 'model' }] })); return; }
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      seen.requests += 1;
      const tools = (body.tools ?? []).map((tool) => tool.function?.name ?? '');
      const last = body.messages.findLastIndex((message) => message.role === 'user');
      const about = tools.length ? subject(words(body.messages[last]?.content ?? '')) : undefined;
      const results = body.messages.slice(last + 1).filter((message) => message.role === 'tool').map((message) => words(message.content));
      const steps = !about ? [] : about.task ? closing(about.task) : plan(about);
      const step = steps[results.length];
      const name = step && tools.find((tool) => step.tool.test(tool));
      const wrong = results.flatMap((result, at) => (steps[at] && !steps[at].gives.test(result) ? [at + 1] : []));
      if (about) {
        const key = about.task ? `task ${about.task}` : about.tag ?? about.dir;
        if (!results.length) { seen.turns.push({ about: key }); log(`TURN ${seen.turns.filter((turn) => turn.about === key).length} about ${key} begins`); }
        Object.assign(seen.turns.findLast((turn) => turn.about === key) ?? {}, { results, wrong, ended: !step });
        if (results.length) log(`  step ${results.length} of ${key} gave${wrong.includes(results.length) ? ' something else than it should' : ''}: ${clip(results.at(-1), 500)}`);
      }
      log(`model request ${seen.requests}: ${tools.length} tools, ${results.length} results -> ${name ? `${name} ${clip(JSON.stringify(step.args), 260)}` : step ? 'no such tool' : `words (tools offered: ${tools.length ? 'yes' : 'no'})`}`);
      let delta; let finish = 'stop';
      if (step && name) {
        delta = { role: 'assistant', content: null, tool_calls: [{ index: 0, id: `call_${results.length + 1}_${Date.now()}`, type: 'function', function: { name, arguments: JSON.stringify(step.args) } }] };
        finish = 'tool_calls';
      } else if (step) {
        delta = { role: 'assistant', content: `STOPPED: no tool like ${step.tool} among ${tools.join(', ')}` };
      } else {
        delta = { role: 'assistant', content: about?.dir ? `<chat to="${about.chat}">${wrong.length ? `FAILED in step ${wrong.join(', ')} of` : 'DONE after'} ${results.length} tool calls. The last one gave: ${clip(results.at(-1) ?? '', 300)}</chat>` : 'ok' };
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
  return new Promise((resolve) => server.listen(0, host, () => resolve({ port: server.address().port, seen, close: () => { server.close(); server.closeAllConnections(); } })));
}

/** The real headless runtime; `says` gets every JSON line it prints, anything else goes to its log. `ready` is its first one, or why there was none. */
export function startRuntime({ appRoot, data, cwd, args = [], env = {}, stdin = 'ignore', says = () => {} }) {
  const child = spawn(process.execPath, [path.join(appRoot, 'app', 'runtime-cli.mjs'), '--data', data, '--resources', path.join(appRoot, 'resources'), '--port', '0', ...args],
    { cwd, stdio: [stdin, 'pipe', 'pipe'], env: { ...process.env, AUTARK_NO_COUNT: '1', ...env } });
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

/** The first run's questions are done and the stand-in is the one model account; gives the models that can be used. */
export async function useStandIn(call, baseUrl) {
  await call('settings.update', { onboarding: { completed: true, step: 'done' } });
  await call('accounts.add', { provider: 'vllm', label: 'Stand-in', baseUrl });
  return (await call('models.list', { refresh: true })).filter((entry) => entry.available !== false).map((entry) => entry.id);
}
