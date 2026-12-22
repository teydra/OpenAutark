// One agent turn on the machine this script runs on, with nothing outside it: the real headless runtime, its real tools
// (files, shell, git) and a stand-in for the model that answers from here. In the phone proof (.github/workflows/phone-pc.yml)
// that machine is the Linux userland inside the Android app, so no PC and no model account takes part.
// Owns: sending the person's line, waiting for the agent's last answer, and checking what the turn left on disk (the model and
// the runtime's start: stand-in.mjs).
// Never: uses a key or a real model, prints the runtime's token, touches a data folder that was there before.
// Run: node turn.mjs <folder with app/runtime-cli.mjs> <empty work folder> [how many agents at once]

import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clip, logger, rpcTo, sleep, standIn, startRuntime, useStandIn } from './stand-in.mjs';

const [appArg, workArg, agentsArg] = process.argv.slice(2);
if (!appArg || !workArg) { console.error('usage: node turn.mjs <runtime folder> <work folder> [agents]'); process.exit(2); }
const appRoot = path.resolve(appArg); // the runtime starts in the work folder
const work = path.resolve(workArg);
const count = Math.max(1, Number(agentsArg ?? 1) || 1);
const data = path.join(work, 'data');
const LIMIT = Number(process.env.TURN_LIMIT_MS ?? 240_000);
const log = logger();
mkdirSync(data, { recursive: true });

/** What the stand-in model does with the tools it is given, one call per step; each step sees the results so far. */
const plan = ({ dir }) => [
  { tool: /files.?.?write$/, args: { path: path.join(dir, 'hello.sh'), content: '#!/bin/sh\necho "hello from $(uname -m), $(. /etc/os-release && echo $PRETTY_NAME)"\n' }, gives: /"ok":\s*true/ },
  { tool: /shell.?.?exec$/, args: { command: 'git init -q . && chmod +x hello.sh && git add hello.sh && git -c user.name=Agent -c user.email=agent@example.invalid commit -q -m "First commit from the phone" && git log --stat --oneline', cwd: dir }, gives: /^exit 0\b[^]*First commit from the phone/ },
  { tool: /shell.?.?exec$/, args: { command: './hello.sh | tee result.txt && uname -sr && id -u && git status --short', cwd: dir }, gives: /^exit 0\b[^]*hello from / },
  { tool: /files.?.?read$/, args: { path: path.join(dir, 'result.txt') }, gives: /^\s*(?:\d+\s+)?hello from / },
];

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

const model = await standIn({ plan, log });
log(`machine: ${os.type()} ${os.release()} ${os.arch()}, node ${process.version}, ${Math.round(os.totalmem() / 1048576)} MB RAM, uid ${process.getuid?.() ?? '-'}`);
log(`stand-in model on 127.0.0.1:${model.port}`);

const { child, ready, stderr } = startRuntime({ appRoot, data, cwd: work, args: ['--peer', 'off'] });
const end = (code) => { child.kill('SIGTERM'); model.close(); setTimeout(() => process.exit(code), 1500); };
let failed = false;
const fail = (why) => { failed = true; log(`FAIL: ${why}`); console.log(`--- the runtime's last lines\n${stderr().slice(-6000)}`); end(1); };
process.on('uncaughtException', (error) => fail(error?.stack ?? error));

const { port, token } = await ready;
log(`runtime up on 127.0.0.1:${port}; ${JSON.stringify(memory(child.pid) ?? {})}`);

const call = rpcTo(port, token);
const models = await useStandIn(call, `http://127.0.0.1:${model.port}/v1`);
log(`models: ${models.join(', ') || 'none'}`);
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
