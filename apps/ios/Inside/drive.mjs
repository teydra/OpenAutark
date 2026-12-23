// The proof of the iPhone prototype, from the Mac beside the simulator: the app is installed and started, its runtime (inside the app's own
// process) gets a stand-in for the model, and agents write files, use the shell, clone, commit and push. A simulator shares the Mac's
// network, so the app reaches the stand-in and the git server on 127.0.0.1, and this script reaches the app's runtime there.
// Then what a phone does to an app: ended and opened again, left for another app, installed again.
// Run: node drive.mjs <simulator id> <AutarkInside.app> <empty work folder>
// Owns: the run and its numbers. Never: uses a key or a real model, prints the runtime's token.

import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { clip, logger, rpcTo, sleep, standIn, useStandIn } from '../../android/tools/phonepc/stand-in.mjs';
import { crashReport } from './crash.mjs';
import { gitServer } from './git-server.mjs';

const [udid, app, workArg] = process.argv.slice(2);
if (!udid || !app || !workArg) { console.error('usage: node drive.mjs <simulator id> <AutarkInside.app> <empty work folder>'); process.exit(2); }
const ID = 'com.teydralab.autark.inside';
const work = path.resolve(workArg);
mkdirSync(work, { recursive: true });
const log = logger();
const simctl = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', timeout: 120_000 }).trim();
const numbers = [];
const note = (what, value) => { numbers.push([what, value]); console.log(`AUTARK-INSIDE ${what}: ${value}`); };
/** What went wrong without ending the run: the rest is still measured, and the run is red at its end. */
const wrong = [];
const works = (what, body) => { if (!body.startsWith('DONE')) wrong.push(`${what}: ${clip(body, 200)}`); return body.startsWith('DONE'); };
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;

const server = await gitServer(work);
/** The person's line of each turn, by its tag, and what the stand-in model does with the tools it is given. */
const plan = ({ dir, tag }) => (tag === 'net' ? [
  { tool: /web.?.?fetch$/, args: { url: 'https://example.com/' }, gives: /Example Domain/ },
] : tag === 'again' ? [
  { tool: /shell.?.?exec$/, args: { command: 'echo still here > note.txt && cat note.txt', cwd: dir }, gives: /^exit 0\b[^]*still here/ },
] : tag === 'stop' ? [
  { tool: /shell.?.?exec$/, args: { command: 'while true; do :; done', cwd: dir, timeoutSeconds: 4 }, gives: /^ERROR: [^]*exit timeout\b/ },
  { tool: /shell.?.?exec$/, args: { command: 'echo the shell is back', cwd: dir }, gives: /^exit 0\b[^]*the shell is back/ },
] : [
  { tool: /files.?.?write$/, args: { path: path.join(dir, 'hello.txt'), content: 'written by an agent inside an iPhone app\n' }, gives: /"ok":\s*true/ },
  { tool: /shell.?.?exec$/, args: { command: `git clone ${server.url} app && cd app && git checkout -b ${tag} && cat ../hello.txt >> README.md && git status --short && git add -A && git commit -m 'From the iPhone, ${tag}' && git push -u origin ${tag}`, cwd: dir }, gives: /^exit 0\b[^]*From the iPhone/ },
  { tool: /shell.?.?exec$/, args: { command: "find app -name 'f*.txt' | wc -l && grep -l 'file 7 ' app/*.txt && sed -n '$p' app/README.md | tr a-z A-Z", cwd: dir }, gives: /^exit 0\b[^]*300[^]*f7\.txt[^]*INSIDE AN IPHONE/ },
  { tool: /shell.?.?exec$/, args: { command: 'node --version', cwd: dir }, gives: /^ERROR: exit 127\b/ }, // what the app does not carry is missing, and says so
  { tool: /files.?.?read$/, args: { path: path.join(dir, 'app', 'README.md') }, gives: /written by an agent inside an iPhone app/ },
]);
const model = await standIn({ plan, log });

let container = '', pid = 0, port = 0, token = '', call;
/** What the runtime logged since it was opened, without its token. */
const said = () => ['autark-out.jsonl', 'autark-err.log'].map((name) => { try { return readFileSync(path.join(container, 'Library/Caches', name), 'utf8'); } catch { return ''; } }).join('\n')
  .split('\n').filter((line) => !line.startsWith('{"port"')).join('\n').replaceAll(token || '\0', '<token>');
const lives = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
const began = Date.now();
const fail = (why) => {
  log(`FAIL: ${why}`);
  if (pid && !lives()) console.log(`--- the app has ended by itself\n${crashReport('AutarkInside', began)}`);
  console.log(`--- the runtime's last lines\n${said().slice(-6000)}`);
  process.exit(1);
};
for (const event of ['uncaughtException', 'unhandledRejection']) process.on(event, (error) => fail(`${error?.stack ?? error}${error?.cause ? `\n    because of ${error.cause.code ?? ''} ${error.cause.message ?? error.cause}` : ''}`));
setTimeout(() => fail('not done after 15 minutes'), 15 * 60_000).unref();

/** Opens the app and waits for the runtime's own first line; how long that took. */
async function open() {
  container = simctl('get_app_container', udid, ID, 'data');
  const out = path.join(container, 'Library/Caches/autark-out.jsonl');
  rmSync(out, { force: true });
  const began = Date.now();
  pid = Number(/(\d+)\s*$/.exec(simctl('launch', udid, ID))?.[1]);
  for (;;) {
    const first = existsSync(out) && readFileSync(out, 'utf8').split('\n').find((line) => line.startsWith('{"port"') && line.endsWith('}'));
    if (first) { ({ port, token } = JSON.parse(first)); break; }
    if (Date.now() - began > 180_000) fail('the runtime inside the app did not come up within 180 s');
    if (!lives()) fail('the app ended before its runtime was up');
    await sleep(100);
  }
  call = rpcTo(port, token);
  return Date.now() - began;
}
const rssMb = () => { try { return Math.round(Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' })) / 1024); } catch { return 0; } };
/** A small question to the runtime's door: did it answer, and after how long. */
async function ask(limit = 2000) {
  const began = performance.now();
  const ok = await fetch(`http://127.0.0.1:${port}/`, { headers: { connection: 'close' }, signal: AbortSignal.timeout(limit) }).then((res) => res.arrayBuffer()).then(() => true, () => false);
  return { ok, ms: performance.now() - began };
}
/** Runs `job` and looks beside it: the most memory the app held, and the longest it let a small question wait. */
async function watched(job) {
  let going = true, peak = 0, longest = 0;
  const watch = (async () => { while (going) { longest = Math.max(longest, (await ask(20_000)).ms); peak = Math.max(peak, rssMb()); await sleep(100); } })();
  const began = Date.now();
  try { const result = await job(); return { result, took: Date.now() - began, get peak() { return peak; }, get longest() { return Math.round(longest); } }; }
  finally { going = false; await watch; }
}

/** One agent, one chat, one line of the person, until its final answer. */
async function turn(agent, tag) {
  const dir = path.join(container, 'Library/Autark/workspace', `work-${tag}`);
  mkdirSync(dir, { recursive: true });
  const chat = await call('chats.create', { title: `iPhone ${tag}`, agentIds: [agent.id] });
  const began = Date.now();
  await call('messages.send', { conversationId: chat.id, body: `Do your steps. CHAT=${chat.id} WORKDIR=${dir} TAG=${tag}` });
  for (;;) {
    await sleep(250);
    const last = (await call('messages.list', { conversationId: chat.id, limit: 50 })).findLast((one) => one.authorId === agent.id && one.state === 'final' && one.kind !== 'status');
    if (last) { log(`${tag} answered after ${seconds(Date.now() - began)}: ${clip(last.body)}`); return { chat: chat.id, dir, body: last.body, took: Date.now() - began }; }
    if (Date.now() - began > 240_000) fail(`${tag} did not answer within 240 s`);
  }
}
const right = (tag, { body, dir }) => {
  if (!body.startsWith('DONE')) fail(`${tag}: ${body}`);
  const last = server.log(tag)[0];
  if (last !== `Agent: From the iPhone, ${tag}`) fail(`${tag}: the server's last commit is "${last}"`);
  if (!server.show('README.md', tag).endsWith('written by an agent inside an iPhone app')) fail(`${tag}: the pushed file is not the one the agent wrote`);
  server.check(path.join(dir, 'app'));
};

simctl('install', udid, app);
note('first start, until the runtime answers', seconds(await open()));
note('memory of the whole app, idle', `${rssMb()} MB`);
log(`models: ${(await useStandIn(call, `http://127.0.0.1:${model.port}/v1`)).join(', ') || 'none'}`);
const manager = (await call('agents.list')).find((agent) => agent.template === 'manager') ?? fail('the first run made no manager');

const one = await watched(() => turn(manager, 'one'));
right('one', one.result);
note('an agent turn: file, clone of 301 files, commit, push, search, read (6 model calls)', seconds(one.took));
note('longest a question to the runtime waited meanwhile', `${one.longest} ms`);

const others = [];
for (const name of ['two', 'three']) others.push([name, await call('agents.create', { name, managerId: manager.id, mode: 'general' })]);
const both = await watched(() => Promise.all(others.map(([name, agent]) => turn(agent, name))));
for (const [at, [name]] of others.entries()) right(name, both.result[at]);
note('two agents at once, the same work each', seconds(both.took));
note('most memory of the whole app meanwhile', `${both.peak} MB`);

const stop = await watched(() => turn(manager, 'stop'));
note('an endless command, stopped after 4 s, and the next one', works('stop', stop.result.body) ? `works; a question waited at most ${stop.longest} ms` : clip(stop.result.body, 200));
const net = await turn(manager, 'net'); // the machine's own way out may be closed: a number, no fault
note('a page over HTTPS from inside the app', net.body.startsWith('DONE') ? 'works' : clip(net.body, 200));

const kept = async () => (await call('messages.list', { conversationId: one.result.chat, limit: 50 })).some((message) => message.body.startsWith('DONE'))
  && existsSync(path.join(container, 'Library/Autark/workspace/work-one/app/README.md'));
simctl('terminate', udid, ID); pid = 0;
note('second start, until the runtime answers', seconds(await open()));
if (!(await kept())) fail('the chat or the files are gone after a restart');
note('chat and files after the app was ended', 'there');

// Left for another app: how long the runtime still answers, and whether it does again when the person comes back.
simctl('launch', udid, 'com.apple.Preferences');
const left = Date.now();
let lastAnswer = 0;
while (Date.now() - left < 90_000) { if ((await ask()).ok) lastAnswer = Date.now() - left; else if (Date.now() - left - lastAnswer > 15_000) break; await sleep(1000); }
note('in the background the runtime answers', lastAnswer > 85_000 ? 'for the whole 90 s (the simulator does not stop it)' : `for ${seconds(lastAnswer)}`);
const before = pid, back = Date.now();
pid = Number(/(\d+)\s*$/.exec(simctl('launch', udid, ID))?.[1]);
while (!(await ask()).ok && Date.now() - back < 20_000) await sleep(200);
const answers = (await ask()).ok;
if (!answers) wrong.push('back in front the runtime does not answer');
note('back in front', `${answers ? `answers after ${seconds(Date.now() - back)}` : 'does not answer again'}, ${pid === before ? 'the same process' : 'a new process'}`);

const old = container;
simctl('terminate', udid, ID); pid = 0;
simctl('install', udid, app);
await open();
const still = await kept();
if (!still) wrong.push('chat or files are gone after the app was installed again');
note('installed again', `the container's path ${container === old ? 'stays' : 'changes'}, chat and files are ${still ? 'there' : 'not found'}`);
const again = await turn(manager, 'again');
note('an agent turn after that', works('again', again.body) ? 'works' : clip(again.body, 200));

const trouble = said().split('\n').filter((line) => /error|refus|not supported|ENOENT|EPERM/i.test(line));
console.log(`--- ${trouble.length} lines with trouble in the runtime's log\n${[...new Set(trouble.map((line) => clip(line, 240)))].slice(0, 25).join('\n')}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `| What | Measured on the simulator |\n| --- | --- |\n${numbers.map((row) => `| ${row.join(' | ')} |`).join('\n')}\n`);
if (wrong.length) fail(wrong.join('; '));
log('PASS: agents work inside the iPhone app');
simctl('terminate', udid, ID);
process.exit(0);
