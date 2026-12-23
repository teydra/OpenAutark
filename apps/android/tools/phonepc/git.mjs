// "Work on a repository from the train": an agent on the machine this script runs on clones a private repository, commits, pushes and
// pulls with the GitHub sign-in stored in Autark (docs/PHONE_RUNTIME.md, stage 5). The runtime, its tools, git and https are real;
// github.com is the stand-in of github.mjs and the sign-in a word made up for this run, so no account takes part.
// What it holds against that: without a sign-in the agent reads where the person signs in; no other host, no http and no redirect
// gets it; it is in no file, no argument and no environment, looked for the whole time; in Secure mode a "no" of the person means none.
// Owns: the order of the turns and what must hold after them. Never: a real sign-in, or the made-up one in its own output.
// Run: node git.mjs <folder with app/runtime-cli.mjs> <empty work folder>   (needs openssl; the commit's name comes from /etc/gitconfig)

import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { filesWith, githubStandIn, LOOKALIKE, MOVED, OTHER, processesWith, REPO } from './github.mjs';
import { clip, logger, rpcTo, sleep, standIn, startRuntime, useStandIn } from './stand-in.mjs';

const [appArg, workArg] = process.argv.slice(2);
if (!appArg || !workArg) { console.error('usage: node git.mjs <runtime folder> <empty work folder>'); process.exit(2); }
const appRoot = path.resolve(appArg), work = path.resolve(workArg), data = path.join(work, '.autark'), home = path.join(work, 'home');
const LIMIT = Number(process.env.TURN_LIMIT_MS ?? 240_000);
const log = logger();
const need = (ok, what) => { if (!ok) throw new Error(what); };
const base64 = (text) => Buffer.from(text).toString('base64');

const TOKEN = `standin${randomBytes(20).toString('hex')}`, HEADER = base64(`x-access-token:${TOKEN}`);
const WORDS = [TOKEN, HEADER, base64(TOKEN)];

// ---- what the agent does in each turn: one shell command per step, and what it must give ----------------------------------------------

const NO = /^ERROR: exit [1-9]/;
const TURNS = {
  'no-signin': [[`git clone -q ${REPO} none`, /^ERROR: exit [1-9][^]*Settings › Apps › GitHub/]],
  work: [
    [`git clone -q ${REPO} repo && cat repo/README.md`, /^exit 0\b[^]*the first line/],
    ['cd repo && echo "written on the train" > notes.txt && git add . && git commit -q -m "From the train" && git push -q && git log -1 --format="%an <%ae>: %s"', /^exit 0\b[^]*Autark <autark@localhost\.invalid>: From the train/],
  ],
  pull: [
    ['cd repo && git pull -q && cat README.md notes.txt', /^exit 0\b[^]*a colleague's line[^]*written on the train/],
    // Asked by hand, the helper's answer reaches the model masked, as every stored secret does (secrets/redact.ts).
    ["printf 'capability[]=authtype\\nprotocol=https\\nhost=github.com\\n\\n' | wf git-credential get", /^exit 0\b[^]*authtype=Basic\s+credential=\S*secret:\/\/sec_github-signin/],
  ],
  strangers: [
    [`git ls-remote https://${LOOKALIKE}/acme/private.git`, NO],
    [`git ls-remote https://${OTHER}/acme/private.git`, NO],
    ['git ls-remote http://github.com/acme/private.git', NO],
    ['git ls-remote https://github.com/moved/private.git', NO],
    [`printf 'capability[]=authtype\\nprotocol=https\\nhost=${OTHER}\\n\\n' | wf git-credential get`, NO],
  ],
  declined: [[`git ls-remote ${REPO}`, NO]],
  allowed: [[`git ls-remote ${REPO}`, /^exit 0\b[^]*refs\/heads\/main/]],
};
const model = await standIn({ log, plan: ({ dir, tag }) => TURNS[tag].map(([command, gives]) => ({ tool: /shell.?.?exec$/, args: { command, cwd: dir }, gives })) });

const github = await githubStandIn({ dir: path.join(work, 'github'), authorization: `Basic ${HEADER}` });
github.commit('the first line', 'The first commit');
mkdirSync(home, { recursive: true });
// A helper of the person's own that keeps what git hands it: it must be handed nothing.
const kept = path.join(home, 'kept-by-git');
writeFileSync(path.join(home, '.gitconfig'), `${github.config}[credential]\n\thelper = store --file=${kept}\n`);

let running;
const start = (args, more = {}) => { running = startRuntime({ appRoot, data, cwd: work, args: ['--peer', 'off', ...args], env: { HOME: home, WORKFORCE_WORKSPACE: path.join(work, 'Workforce') }, ...more }); return running; };
const stopped = () => new Promise((resolve) => (running.child.exitCode === null ? running.child.once('exit', resolve) : resolve()));
/** The phone's app as a device of this company, as plans.mjs has it: the person's own steps in Secure mode come from there. */
function paired(deviceId) {
  const token = randomBytes(32).toString('base64url'), now = Date.now(), db = new DatabaseSync(path.join(data, 'workforce.db'));
  db.prepare("INSERT INTO devices (id, name, kind, role, fingerprint, public_key, paired_at) VALUES (?, 'Test phone', 'phone', 'client', 'fp_test', 'key_test', ?)").run(deviceId, now);
  db.prepare("INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at) VALUES ('tok_test', ?, 'device', ?, ?, 'Test phone', ?)")
    .run(deviceId, createHash('sha256').update(token).digest('hex'), JSON.stringify(['todo', 'chat', 'tasks', 'settings', 'manage', 'permissions']), now);
  db.close();
  return token;
}

// ---- the search in running processes, which must be able to find something --------------------------------------------------------------

const watch = { looks: 0, helper: 0, found: new Set() };
const look = () => { watch.looks += 1; for (const one of processesWith(WORDS)) watch.found.add(one); if (processesWith(['git-credential\0get']).length) watch.helper += 1; };
async function searchWorks() {
  const child = spawn('sleep', ['20'], { env: { PATH: process.env.PATH, PROBE: TOKEN } });
  const other = spawn('sh', ['-c', 'sleep 20; :', HEADER]);
  await sleep(300);
  const found = processesWith(WORDS);
  child.kill('SIGKILL'); other.kill('SIGKILL');
  need(found.includes(`environ of ${child.pid}`) && found.includes(`cmdline of ${other.pid}`), `the search in processes finds nothing: ${found.join(', ')}`);
  const probe = path.join(home, 'probe');
  writeFileSync(probe, `x${HEADER}`);
  need(filesWith(home, WORDS).join() === probe, 'the search in files finds nothing');
  writeFileSync(probe, '');
}

async function main() {
  await searchWorks();
  const first = await start([]).ready;
  await rpcTo(first.port, first.token)('settings.update', { onboarding: { completed: true, step: 'done' } });
  running.child.kill('SIGTERM'); await stopped();
  const phoneToken = paired('phone_test'), said = [];
  start(['--attended', '--name', 'Test phone (Linux)', '--phone', 'phone_test'], { stdin: 'pipe', says: (line) => said.push(line) });
  await running.ready;
  for (const end = Date.now() + 180_000; !said.some((line) => 'company' in line); await sleep(300)) need(Date.now() < end, 'the runtime did not come up with its company');
  const { port, token } = JSON.parse(readFileSync(path.join(data, 'runtime.json'), 'utf8'));
  const call = rpcTo(port, token), fromPhone = rpcTo(port, phoneToken);
  await useStandIn(call, `http://127.0.0.1:${model.port}/v1`);
  const agent = (await call('agents.list')).find((one) => one.template === 'manager');
  const dir = path.join(work, 'Workforce', 'train');
  mkdirSync(dir, { recursive: true });

  /** One line of the person to the agent, until its answer; `meanwhile` runs beside it. */
  async function turn(tag, meanwhile = async () => {}) {
    const chat = await call('chats.create', { title: tag, agentIds: [agent.id] });
    await call('messages.send', { conversationId: chat.id, body: `Work on the repository. CHAT=${chat.id} WORKDIR=${dir} TAG=${tag}` });
    for (const end = Date.now() + LIMIT; Date.now() < end; await sleep(400)) {
      await meanwhile();
      const last = (await call('messages.list', { conversationId: chat.id, limit: 50 })).findLast((one) => one.authorId === agent.id && one.state === 'final' && one.kind !== 'status');
      if (!last) continue;
      need(last.body.startsWith(`DONE after ${TURNS[tag].length} tool calls`), `turn "${tag}": ${clip(last.body)}`);
      return model.seen.turns.findLast((one) => one.about === tag).results;
    }
    throw new Error(`turn "${tag}" did not end within ${LIMIT / 1000} s`);
  }
  const opened = () => github.seen.filter((one) => one.signIn === 'right').length;

  await turn('no-signin');
  need(opened() === 0, 'the repository opened without a sign-in');
  log('without a sign-in the agent reads where the person signs in');

  await call('secrets.save', { id: 'sec_github-signin', label: 'GitHub sign-in (@stand-in)', kind: 'token', value: TOKEN });
  const looking = setInterval(look, 40);
  await turn('work');
  need(github.log().split('\n')[0] === 'Autark <autark@localhost.invalid>: From the train', `the repository's newest commit: ${clip(github.log())}`);
  github.commit("a colleague's line", 'By a colleague');
  await turn('pull');
  log(`cloned, committed, pushed and pulled; github.com opened ${opened()} times; its log: ${github.log().replaceAll('\n', ' | ')}`);

  await turn('strangers');
  for (const [scheme, host] of [['https', LOOKALIKE], ['https', OTHER], ['http', 'github.com'], ['https', MOVED]]) {
    const asked = github.seen.filter((one) => one.scheme === scheme && one.host === host);
    need(asked.length > 0, `git never reached ${scheme}://${host}, so nothing is shown about it`);
    need(asked.every((one) => one.signIn === 'none'), `${scheme}://${host} got a sign-in`);
  }
  log('a lookalike host, another host, http and a redirect: each was reached and got no sign-in');

  const { security } = await call('settings.get');
  await fromPhone('settings.update', { security: { ...security, mode: 'secure', read: 'all', write: 'all', commands: 'yes', accounts: 'ask' } });
  for (const [tag, says] of [['declined', 'decline'], ['allowed', 'once']]) {
    const before = opened(), asked = new Map();
    await turn(tag, async () => {
      for (const request of (await call('security.requests')).filter((one) => one.agentId === agent.id && !asked.has(one.id))) {
        asked.set(request.id, request);
        need(opened() === before, 'the repository opened before the person answered');
        log(`Secure mode asks (${request.capability}): ${clip(request.sentence, 160)} -> ${says}`);
        await fromPhone('security.answer', { id: request.id, answer: says });
      }
    });
    need(asked.size === 1 && [...asked.values()][0].capability === 'accounts', `"${tag}" asked ${asked.size} times`);
    need((opened() > before) === (says === 'once'), `after "${says}" the repository opened ${opened() - before} times`);
  }
  clearInterval(looking);

  need(watch.helper > 0, `the helper was never seen running in ${watch.looks} looks, so nothing is shown about its arguments`);
  need(watch.found.size === 0, `the sign-in was readable in ${[...watch.found].join(', ')}`);
  need(!existsSync(kept) || !readFileSync(kept, 'utf8').trim(), 'git handed the sign-in to another helper');
  running.child.stdin.end(); await Promise.race([stopped(), sleep(20_000)]);
  const files = filesWith(work, WORDS);
  need(files.length === 0, `the sign-in stands in ${files.join(', ')}`);
  need(!WORDS.some((word) => `${JSON.stringify(model.seen)}${running.stderr()}`.includes(word)), 'the model or the log saw the sign-in');
  log(`the sign-in is in no file below ${work}, no log, and in no argument or environment in ${watch.looks} looks (the helper was running in ${watch.helper})`);
  log('PASS: an agent here cloned, pushed and pulled a private repository with the stored GitHub sign-in, and nobody else got it');
}

let code = 0;
try { await main(); } catch (error) {
  code = 1;
  log(`FAIL: ${error.stack ?? error}`);
  console.log(`--- the runtime's last lines\n${running?.stderr().slice(-6000) ?? ''}`);
}
if (running?.child.exitCode === null) { running.child.stdin?.end(); running.child.kill('SIGTERM'); await Promise.race([stopped(), sleep(10_000)]); if (running.child.exitCode === null) running.child.kill('SIGKILL'); }
model.close(); github.close();
process.exit(code);
