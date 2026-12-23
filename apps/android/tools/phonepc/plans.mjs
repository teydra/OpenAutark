// Claude Code and Codex as a phone runs them (docs/PHONE_RUNTIME.md, stage 3), on the machine this script runs on: the runtime started
// the way the app starts it, both programs fetched on request, their sign-in pages with the listener the phone's browser comes back
// to, and then one agent on each at the same time, with files, shell and git. At last the same two in Secure mode, where Android refuses
// Codex's own sandbox and only Autark's question stands before a step: each writes one file that is allowed and one that is declined with
// its own tool, and asks for a command that is declined. Last, what Android allows an app: limit.mjs, which also ends the runtime.
// Nobody signs in here. The account's own settings name a model server on this machine (a gateway, as companies use one), and that
// server is the stand-in; so everything but the maker's own sign-in page and model is the real thing.
// Owns: the order, what must hold after each step, and the numbers. Never: a real account, a key, or a sign-in address in the log.
// Run: node plans.mjs <folder with app/runtime-cli.mjs> <empty work folder>

import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { holds, keepsToTheLimit, limitSteps } from './limit.mjs';
import { clip, logger, memory, rpcTo, sleep, standIn, startRuntime, under } from './stand-in.mjs';

const [appArg, workArg] = process.argv.slice(2);
if (!appArg || !workArg) { console.error('usage: node plans.mjs <runtime folder> <empty work folder>'); process.exit(2); }
const appRoot = path.resolve(appArg), work = path.resolve(workArg), data = path.join(work, '.autark');
const LIMIT = Number(process.env.TURN_LIMIT_MS ?? 300_000);
const PROVIDERS = ['claude', 'codex'];
const log = logger();
const need = (ok, what) => { if (!ok) throw new Error(what); };
async function until(ask, good, what, ms = 120_000) {
  let last;
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
    try { last = await ask(); if (good(last)) return last; } catch (error) { last = error.message; }
  }
  throw new Error(`waited ${ms / 1000} s for ${what}; last: ${clip(JSON.stringify(last) ?? '', 900)}`);
}

// ---- what the stand-in does with each program's tools ---------------------------------------------------------------------------

const SCRIPT = '#!/bin/sh\necho "hello from $(uname -m), written by an agent on TAG"\n';
const commit = (tag) => `git init -q . && chmod +x hello.sh && ./hello.sh > result.txt && git add . && git -c user.name=Agent -c user.email=agent@example.invalid commit -q -m "By ${tag} on the phone" && git log --oneline && cat result.txt`;
const WRITTEN = /^(?!.*(?:no such tool|fail|error|declin|reject|haven't granted))/is, REFUSED = /declin|reject|denied|not executed|not run|refus/i;
/** Codex's newer models have one tool, `exec`, that runs JavaScript, and reach every other one from inside it: the same step, as a script. */
const asScript = ({ tool, args, gives }) => ({ tool: /^exec$/, gives, args: `// @exec: {"yield_time_ms": 120000}
const one = ALL_TOOLS.find((each) => ${tool}.test(each.name));
if (!one) text('no such tool among ' + ALL_TOOLS.map((each) => each.name).join(' '));
else try { const got = await tools[one.name](${JSON.stringify(typeof args === 'function' ? args({ type: 'custom' }) : args)}); text(typeof got === 'string' ? got : JSON.stringify(got)); }
catch (error) { text('error: ' + (error?.message ?? error)); }` });
/** A new file by the program's own tool: Claude Code's Write, Codex's patch. */
function writes(provider, file, content, gives) {
  if (provider === 'claude') return { tool: /^Write$/, args: { file_path: file, content }, gives };
  const patch = `*** Begin Patch\n*** Add File: ${file}\n${content.trimEnd().split('\n').map((line) => `+${line}`).join('\n')}\n*** End Patch`;
  return { tool: /^apply_patch$/, args: (tool) => (tool.type === 'custom' ? patch : { input: patch }), gives };
}
/** Secure mode: each file's step in this order, and what the person says to it. */
const GATED = { 'allowed.txt': 'once', 'declined.txt': 'decline', 'command.txt': 'decline' };

// Neither program has a shell of its own in an agent's turn: commands go through Autark's (engines/claude/lean.ts, engines/codex/helper-thread.ts).
const plan = ({ dir, tag }, tools) => {
  const [provider, kind] = tag.split('-'), at = (name) => path.join(dir, name);
  const steps = limitSteps(kind, dir) ?? (kind === 'gate' ? [
    writes(provider, at('allowed.txt'), 'yes\n', WRITTEN),
    writes(provider, at('declined.txt'), 'no\n', REFUSED),
    { tool: /shell.?.?exec$/, args: { command: 'echo no > command.txt', cwd: dir }, gives: REFUSED },
  ] : [
    writes(provider, at('hello.sh'), SCRIPT.replace('TAG', tag), WRITTEN),
    { tool: /shell.?.?exec$/, args: { command: commit(tag), cwd: dir }, gives: new RegExp(`By ${tag} on the phone[^]*hello from `) },
    provider === 'claude' ? { tool: /^Read$/, args: { file_path: at('result.txt') }, gives: /hello from / }
      : { tool: /tools.?.?call$/, args: { name: 'files.read', args: { path: at('result.txt') } }, gives: /hello from / },
  ]);
  return tools.some((one) => one.name === 'exec' && one.type === 'custom') ? steps.map(asScript) : steps;
};
// ---- the runtime, as the phone's app starts it ------------------------------------------------------------------------------------

mkdirSync(data, { recursive: true });
const held = holds(), model = await standIn({ plan, log, hold: held.hold });
const at = `http://127.0.0.1:${model.port}`;
let running;
const start = (args, more = {}) => { running = startRuntime({ appRoot, data, cwd: work, args: ['--peer', 'off', ...args], env: { WORKFORCE_WORKSPACE: path.join(work, 'Workforce') }, ...more }); return running; };
/** The phone's own app as a device of this company, as pairing leaves it (join.mjs has the real one): its page asks for sign-ins, not the PC's. */
function paired(deviceId) {
  const token = randomBytes(32).toString('base64url'), now = Date.now(), db = new DatabaseSync(path.join(data, 'workforce.db'));
  db.prepare("INSERT INTO devices (id, name, kind, role, fingerprint, public_key, paired_at) VALUES (?, 'Test phone', 'phone', 'client', 'fp_test', 'key_test', ?)").run(deviceId, now);
  db.prepare("INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at) VALUES ('tok_test', ?, 'device', ?, ?, 'Test phone', ?)")
    .run(deviceId, createHash('sha256').update(token).digest('hex'), JSON.stringify(['todo', 'chat', 'tasks', 'settings', 'manage', 'permissions']), now);
  db.close();
  return token;
}
const stopped = () => new Promise((resolve) => (running.child.exitCode === null ? running.child.once('exit', resolve) : resolve()));

async function main() {
  // A company with a manager is made the ordinary way; the phone gets one by joining (join.mjs) or, later, by making its own.
  const first = await start([]).ready;
  await rpcTo(first.port, first.token)('settings.update', { onboarding: { completed: true, step: 'done' } });
  running.child.kill('SIGTERM'); await stopped();
  const phoneToken = paired('phone_test');
  const settings = path.join(data, 'settings.json');
  log(`a company is there${existsSync(settings) ? '' : ' (no settings.json yet)'}; now the way the phone's app starts it`);

  const said = [];
  start(['--attended', '--name', 'Test phone (Linux)', '--phone', 'phone_test'], { stdin: 'pipe', says: (line) => said.push(line) });
  await until(() => said.find((line) => 'company' in line), Boolean, 'the runtime with its company', 180_000);
  const { port, token } = JSON.parse(readFileSync(path.join(data, 'runtime.json'), 'utf8'));
  const call = rpcTo(port, token), fromPhone = rpcTo(port, phoneToken);

  // On a phone the page asks with the size first; nothing is fetched by itself.
  const before = await call('accounts.detect', { force: true });
  need(before.phone === true, 'the runtime does not know that it is on a phone');
  for (const provider of PROVIDERS) {
    const cli = before.clis.find((one) => one.provider === provider);
    need(cli?.download && !cli.path, `${provider} is not offered for download: ${JSON.stringify(cli)}`);
    const began = Date.now();
    await call('accounts.install', { provider });
    const now = await until(async () => (await call('accounts.detect', { force: true })).clis.find((one) => one.provider === provider), (one) => one?.path, `${provider} to be found`, 60_000);
    log(`${provider} ${now.version} is there after ${Math.round((Date.now() - began) / 1000)} s, asked for ${cli.download.fetchMb} MB to fetch and ${cli.download.keepMb} MB to keep; ${execFileSync('du', ['-sm', path.join(data, 'programs', provider)], { encoding: 'utf8' }).split('\t')[0]} MB on the disk`);
  }

  // The sign-in: the maker's page opens in the phone's browser and comes back to the program's own listener on this same machine.
  const accounts = {};
  for (const provider of PROVIDERS) {
    const others = new Set(under(running.child.pid).map((one) => one.pid));
    const added = await fromPhone('accounts.add', { provider, label: `${provider} on the phone` });
    const page = new URL(added.signInUrl ?? 'http://none');
    const back = new URL(page.searchParams.get('redirect_uri') ?? 'http://none');
    need(['127.0.0.1', 'localhost'].includes(back.hostname), `${provider}'s page does not come back to this machine but to ${back.host}; answer: ${Object.keys(added).join(', ')}`);
    need(added.confirm === true, `${provider} asks for more than a tap on its page`);
    const heard = await until(() => fetch(`http://${back.host}/autark-looks`, { redirect: 'manual' }), Boolean, `${provider}'s listener`, 30_000);
    log(`${provider}: the page ${page.host}${page.pathname} comes back to ${back.host}${back.pathname}, where its program answers (${heard.status}); the person only confirms`);
    const row = (await call('accounts.list')).find((one) => one.id === (added.id ?? added.account?.id) || one.label === `${provider} on the phone`);
    need(row?.home, `${provider}: no account with a home of its own: ${JSON.stringify(Object.keys(row ?? {}))}`);
    accounts[provider] = row.id;
    // Instead of a person who signs in: this account runs on a gateway, and that is the stand-in.
    if (provider === 'claude') writeFileSync(path.join(row.home, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: at, ANTHROPIC_AUTH_TOKEN: 'stand-in' } }));
    else writeFileSync(path.join(row.home, 'config.toml'), `model_provider = "standin"\n\n[model_providers.standin]\nname = "Stand-in"\nbase_url = "${at}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n`);
    const waiting = under(running.child.pid).filter((one) => !others.has(one.pid));
    need(waiting.length > 0, `${provider}: no sign-in is running`);
    for (const one of waiting) { try { process.kill(one.pid, 'SIGTERM'); } catch { /* it went with its parent */ } }
    await until(async () => (await call('accounts.list')).find((one) => one.id === row.id), (one) => one?.state === 'ok', `${provider}'s account to be ready`);
  }
  await fromPhone('settings.update', { routing: { allowPaidFallback: true } }); // a gateway counts as paid use: off until the person allows it, here on their phone
  const models = (await call('models.list', { refresh: true })).filter((one) => one.available !== false);
  log(`models: ${models.map((one) => one.id).join(', ')}`);

  const agents = await call('agents.list'), manager = agents.find((agent) => agent.template === 'manager');
  const chats = {};
  /** One line of the person to that agent, until its last answer. */
  async function turn(provider, tag, agent, meanwhile = async () => {}) {
    const dir = path.join(work, tag); mkdirSync(dir, { recursive: true });
    const chat = chats[tag] = (await call('chats.create', { title: tag, agentIds: [agent.id] })).id;
    const began = Date.now();
    await call('messages.send', { conversationId: chat, body: `Write hello.sh, commit it with git, run it and read its result. CHAT=${chat} WORKDIR=${dir} TAG=${tag}` });
    for (;;) {
      await sleep(500);
      await meanwhile();
      const messages = await call('messages.list', { conversationId: chat, limit: 50 });
      const last = messages.findLast((message) => message.authorId === agent.id && message.state === 'final' && message.kind === 'text');
      if (last) { log(`${tag} answered after ${((Date.now() - began) / 1000).toFixed(1)} s: ${clip(last.body)}`); return { dir, body: last.body }; }
      const waits = messages.findLast((message) => message.kind === 'status' && /cannot answer yet/.test(message.body ?? ''));
      if (waits) throw new Error(`${tag}: ${clip(waits.body)}`);
      if (Date.now() - began > LIMIT) throw new Error(`${tag}: no answer within ${LIMIT / 1000} s; messages: ${clip(JSON.stringify(messages.map(({ kind, state, body }) => ({ kind, state, body }))), 2500)}`);
    }
  }
  /** An agent whose turns run on that program and its account. */
  async function hire(provider, name) {
    const pin = models.find((one) => one.provider === provider)?.id;
    need(pin, `${provider} has no model`);
    const agent = await call('agents.create', { name, managerId: manager.id, mode: 'general' });
    await call('agents.update', { id: agent.id, patch: { modelPolicy: { pin, account: accounts[provider] } } });
    return agent;
  }
  /** What a turn with the ordinary steps left, read past the runtime. */
  function finished({ dir, body }, tag) {
    need(/^DONE after \d+ tool calls/.test(body), `the turn on ${tag} did not go through its steps: ${clip(body)}`);
    const result = readFileSync(path.join(dir, 'result.txt'), 'utf8').trim(), commits = execFileSync('git', ['-c', 'safe.directory=*', '-C', dir, 'log', '--format=%h %an: %s'], { encoding: 'utf8' }).trim();
    log(`on disk ${dir}: result.txt = "${result}"; git log = "${commits}"`);
    need(result.endsWith(`written by an agent on ${tag}`) && commits.includes(`By ${tag} on the phone`), `the files or the commit of ${tag} are missing`);
  }
  const team = {};
  for (const provider of PROVIDERS) team[provider] = await hire(provider, `On ${provider}`);
  let peak = {};
  const watch = setInterval(() => { const now = memory(running.child.pid); if (now?.rssMb > (peak.rssMb ?? 0)) peak = now; }, 700);
  const ended = await Promise.all(PROVIDERS.map((provider) => turn(provider, provider, team[provider])));
  clearInterval(watch);
  for (const provider of PROVIDERS) log(`${provider} was offered: ${clip((model.seen.tools[provider] ?? []).join(' '), 1600)}`);
  for (const [n, one] of ended.entries()) finished(one, PROVIDERS[n]);
  log(`both at once: ${JSON.stringify(peak)} at the peak`);

  // Secure mode: neither program has a sandbox here, so a step outside the open folders and every command must come to the person first.
  const { security } = await call('settings.get');
  await fromPhone('settings.update', { security: { ...security, mode: 'secure', read: 'chosen', write: 'chosen', writeFolders: [], commands: 'ask' } }); // the person's own steps, as the answers below
  const asked = { claude: [], codex: [] }, ids = new Set();
  const gates = await Promise.all(PROVIDERS.map((provider) => turn(provider, `${provider}-gate`, team[provider], async () => {
    for (const request of (await call('security.requests')).filter((one) => one.agentId === team[provider].id && !ids.has(one.id))) {
      ids.add(request.id);
      const file = Object.keys(GATED).find((name) => request.detail.includes(name)), answer = GATED[file] ?? 'decline';
      asked[provider].push({ file, there: existsSync(path.join(work, `${provider}-gate`, file ?? '')) });
      log(`Secure mode asks for ${provider} (${request.capability}): ${clip(request.sentence, 160)} -> ${answer}`);
      await fromPhone('security.answer', { id: request.id, answer });
    }
  })));
  for (const [n, { dir, body }] of gates.entries()) {
    const provider = PROVIDERS[n], left = Object.keys(GATED).filter((name) => existsSync(path.join(dir, name)));
    need(asked[provider].map((one) => one.file).join() === Object.keys(GATED).join(), `${provider}: asked ${JSON.stringify(asked[provider])} instead of once for each of ${Object.keys(GATED).join(', ')}`);
    need(asked[provider].every((one) => !one.there), `${provider}: a step had run before the person answered`);
    need(left.join() === 'allowed.txt', `${provider}: on the disk is ${left.join(', ') || 'nothing'} instead of the allowed file alone`);
    need(/^DONE after 3 tool calls/.test(body), `${provider}'s turn in Secure mode: ${clip(body)}`);
  }
  await fromPhone('settings.update', { security });
  await keepsToTheLimit({ running, stopped, call, model, held, work, team, turn, hire, finished, until, need, log });
  log('PASS: Claude Code and Codex, fetched on request, worked side by side here; in Secure mode both asked first and did only what was allowed; Autark kept to its places and left nothing behind');
}

let code = 0;
try { await main(); } catch (error) {
  code = 1;
  log(`FAIL: ${error.stack ?? error}`);
  console.log(`--- the runtime's last lines\n${running?.stderr().slice(-7000) ?? ''}`);
}
running?.child.stdin?.end();
await Promise.race([stopped(), sleep(20_000)]);
if (running?.child.exitCode === null) running.child.kill('SIGKILL');
model.close();
rmSync(path.join(data, 'programs'), { recursive: true, force: true }); // 700 MB nobody needs again
process.exit(code);
