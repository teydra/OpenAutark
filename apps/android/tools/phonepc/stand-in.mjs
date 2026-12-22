// What the phone proofs share (turn.mjs, join.mjs): a stand-in for the model that answers from here, starting the real headless
// runtime, and calling its methods.
// Owns: the stand-in (OpenAI Chat Completions, streamed) that walks a list of tool calls named in the person's line, the runtime's
// start and its last error lines. Never: uses a key or a real model, or prints the runtime's token.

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

/** The newest `NAME=value` in the messages (their JSON doubles a path's backslashes). */
const mark = (text, name) => [...text.matchAll(new RegExp(`\\b${name}=((?:[^\\s"\\\\]|\\\\\\\\)+)`, 'g'))].at(-1)?.[1].replaceAll('\\\\', '\\');

/**
 * /v1/models and /v1/chat/completions. The person's line carries what the turn is about as marks (`WORKDIR=… CHAT=…`): with a
 * WORKDIR the stand-in makes the calls of `plan(marks)` one after another, each step seeing the results so far, and then says
 * DONE into the chat. A request without it or without tools (a title, a weighing) gets one word.
 */
export function standIn({ plan, log, host = '127.0.0.1' }) {
  const seen = { requests: 0 };
  const words = (content) => (typeof content === 'string' ? content : JSON.stringify(content));
  const server = http.createServer((req, res) => {
    if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ object: 'list', data: [{ id: MODEL, object: 'model' }] })); return; }
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      seen.requests += 1;
      const tools = (body.tools ?? []).map((tool) => tool.function?.name ?? '');
      const text = JSON.stringify(body.messages);
      const marks = { dir: mark(text, 'WORKDIR'), chat: mark(text, 'CHAT'), device: Number(mark(text, 'DEVICE')) || undefined, tag: mark(text, 'TAG') };
      const lastPerson = body.messages.findLastIndex((message) => message.role === 'user');
      const results = body.messages.slice(lastPerson + 1).filter((message) => message.role === 'tool');
      const step = marks.dir ? plan(marks)[results.length] : undefined;
      const name = step && tools.find((tool) => step.tool.test(tool));
      if (marks.dir && results.length) log(`  step ${results.length} gave: ${clip(words(results.at(-1).content), 500)}`);
      log(`model request ${seen.requests}: ${tools.length} tools, ${results.length} results -> ${name ? `${name} ${clip(JSON.stringify(step.args), 260)}` : step && tools.length ? 'no such tool' : `words (tools offered: ${tools.length ? 'yes' : 'no'})`}`);
      let delta; let finish = 'stop';
      if (step && name) {
        delta = { role: 'assistant', content: null, tool_calls: [{ index: 0, id: `call_${results.length + 1}_${Date.now()}`, type: 'function', function: { name, arguments: JSON.stringify(step.args) } }] };
        finish = 'tool_calls';
      } else if (step && tools.length) {
        delta = { role: 'assistant', content: `STOPPED: no tool like ${step.tool} among ${tools.join(', ')}` };
      } else {
        delta = { role: 'assistant', content: marks.dir ? `<chat to="${marks.chat}">DONE after ${results.length} tool calls. The file says: ${clip(words(results.at(-1)?.content ?? ''), 300)}</chat>` : 'ok' };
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

/** The runtime's methods over its HTTP door on this machine. */
export function rpcTo(port, token) {
  let id = 0;
  return async (method, params = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/rpc`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ id: ++id, method, params }) });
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
