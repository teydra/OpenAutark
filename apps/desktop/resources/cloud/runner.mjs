#!/usr/bin/env node
// Autark's job runner on a Claude cloud machine (runtime/cloud/job-bundle.ts puts it into the repository a session starts
// from). Claude Code's own hooks call it there; it does nothing anywhere else (CLAUDE_CODE_REMOTE). Node 18+, no packages.
//   hook session   SessionStart hook: prints the ready marker, at the start and at every wake
//   hook prompt    UserPromptSubmit hook: does what the <autark-job> blocks of a message say and answers in the prompt's
//                  place, so no model reads a script, a file or an output. A message without a block passes untouched.
//   wait <job>     the one command the cloud model runs: waits on a running job, because a running turn keeps the machine awake
// What Autark believes are the lines `AUTARK1 <kind> k=v … t=<ms> mac=<hmac>` (runtime/cloud/marker.ts): one line each, signed
// with the machine's key. A job runs once, however often its message arrives (the claim folder).
// Owns: ~/.autark/jobs/<job>/ on the machine – job.sh, work/ (the job's folder), out.log, state.json. Never: reaches Autark by
// itself, judges a job, or writes outside that folder.
import { spawn } from 'node:child_process';
import { createHash, createHmac } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.env.CLAUDE_CODE_REMOTE !== 'true') process.exit(0); // the same repository opened on someone's own PC

const self = fileURLToPath(import.meta.url);
const jobs = path.join(os.homedir(), '.autark', 'jobs');
const { key } = JSON.parse(fs.readFileSync(path.join(path.dirname(self), 'machine.json'), 'utf8'));
const TAIL = 4_000; // bytes of output a final marker carries
const REASON = 50_000; // characters of a hook's answer the transcript keeps whole (measured: about 50,500)
/** The session's own settings, keys and tokens: no business of a job. What its internet access needs (proxy, certificates) stays. */
const SESSION_ENV = /^(CLAUDE|ANTHROPIC|CCR_|SESSION_INGRESS)|TOKEN|SECRET|PASSWORD|ACCESS_KEY/;
const KILL_AFTER_MS = 5_000;

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const read = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; } };
const write = (file, value) => { fs.writeFileSync(`${file}.tmp`, JSON.stringify(value)); fs.renameSync(`${file}.tmp`, file); };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const boot = () => { try { return fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').slice(0, 8); } catch { return '-'; } };

function mark(kind, fields) {
  const line = `AUTARK1 ${kind} ${Object.entries({ ...fields, t: Date.now() }).map(([k, v]) => `${k}=${String(v).replace(/\s+/g, '_')}`).join(' ')}`;
  return `${line} mac=${createHmac('sha256', key).update(line).digest('hex').slice(0, 32)}`;
}
function dir(job) {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(job ?? '')) throw new Error('no job id');
  return path.join(jobs, job);
}
/** A file of the job's own folder by its encoded base name: a name with a folder in it is refused. */
function workFile(job, encoded) {
  const name = decodeURIComponent(encoded ?? '');
  if (!name || name === '.' || name === '..' || /[/\\\0]/.test(name)) throw new Error('no file name');
  return path.join(dir(job), 'work', name);
}
function part(file, from, length) {
  const fd = fs.openSync(file, 'r');
  try { const bytes = Buffer.alloc(length); return bytes.subarray(0, fs.readSync(fd, bytes, 0, length, from)); } finally { fs.closeSync(fd); }
}
const size = (file) => { try { const stat = fs.statSync(file); return stat.isFile() ? stat.size : -1; } catch { return -1; } };

// ---- a job

/** One piece of a file sent along, written at its place: the same piece twice changes nothing. */
function put(a, bytes) {
  if (sha(bytes) !== a.sha256) return mark('refused', { job: a.id, why: 'changed' });
  const file = workFile(a.id, a.file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const fd = fs.openSync(file, fs.existsSync(file) ? 'r+' : 'w');
  try { fs.writeSync(fd, bytes, 0, bytes.length, Number(a.from) || 0); } finally { fs.closeSync(fd); }
  return mark('stored', { job: a.id, file: a.file, from: Number(a.from) || 0, len: bytes.length, size: size(file) });
}

async function run(a, script) {
  const d = dir(a.id);
  if (!fs.existsSync(path.join(d, 'claim'))) {
    const whole = (a.files ?? '').split(',').filter(Boolean).every((entry) => { const [name, want] = entry.split(':'); const file = workFile(a.id, name); return size(file) >= 0 && sha(fs.readFileSync(file)) === want; });
    if (sha(script) !== a.sha256 || !whole) return mark('refused', { job: a.id, why: 'changed' });
    fs.mkdirSync(path.join(d, 'work'), { recursive: true });
    fs.writeFileSync(path.join(d, 'job.sh'), script, { mode: 0o700 });
    write(path.join(d, 'job.json'), { minutes: Number(a.minutes) || 30, results: (a.results ?? '').split(',').filter(Boolean) });
    let first = true;
    try { fs.mkdirSync(path.join(d, 'claim')); } catch { first = false; }
    if (first) {
      const state = path.join(d, 'state.json');
      write(state, { state: 'running', by: process.pid, boot: boot(), t0: Date.now() }); // until the watcher writes its own
      spawn(process.execPath, [self, '_watch', a.id], { cwd: d, detached: true, stdio: 'ignore' }).unref();
      for (let i = 0; i < 300 && read(state)?.by === process.pid; i += 1) await sleep(100); // ending before that would leave a job that seems dead
    }
  }
  return report(a.id, Number(a.quick) || 0);
}

/** The process beside a job: starts it, ends it at its time or on a cancel, writes how it ended. */
async function watch(job) {
  const d = dir(job); const t0 = Date.now(); const state = path.join(d, 'state.json');
  const { minutes } = read(path.join(d, 'job.json'));
  const out = fs.openSync(path.join(d, 'out.log'), 'w');
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !SESSION_ENV.test(name)));
  const child = spawn('bash', [path.join(d, 'job.sh')], { cwd: path.join(d, 'work'), detached: true, stdio: ['ignore', out, out], env: { ...env, AUTARK_JOB: job } });
  write(state, { state: 'running', by: process.pid, boot: boot(), t0 });
  const signal = (name) => { try { process.kill(-child.pid, name); } catch { /* gone */ } };
  let why = 'exit';
  const stop = (reason) => { if (why !== 'exit') return; why = reason; signal('SIGTERM'); setTimeout(() => signal('SIGKILL'), KILL_AFTER_MS).unref(); };
  const timer = setInterval(() => { if (fs.existsSync(path.join(d, 'cancel'))) stop('cancelled'); else if (Date.now() - t0 > minutes * 60_000) stop('timeout'); }, 250);
  const exit = await new Promise((resolve) => { child.on('error', () => resolve(127)); child.on('exit', (code) => resolve(code ?? 128)); });
  clearInterval(timer);
  signal('SIGKILL'); // what the script left running in the background ends with it
  write(state, { state: 'end', exit, why, ms: Date.now() - t0 });
}

/** The job's marker as it stands, after waiting up to `seconds` for its end. */
async function report(job, seconds) {
  const d = dir(job); const until = Date.now() + seconds * 1000; let s;
  for (;;) {
    s = read(path.join(d, 'state.json'));
    if (!s) return mark('lost', { job, why: 'unknown' }); // a new machine: the disk of the old one is gone
    if (s.state === 'end') break;
    if (s.boot !== boot() || !alive(s.by)) { s = read(path.join(d, 'state.json')); if (s?.state === 'end') break; return mark('lost', { job, why: 'asleep' }); }
    if (Date.now() >= until) return mark('running', { job, ms: Date.now() - s.t0, out: Math.max(0, size(path.join(d, 'out.log'))) });
    await sleep(200);
  }
  const log = path.join(d, 'out.log'); const out = Math.max(0, size(log));
  let tail = out ? part(log, Math.max(0, out - TAIL), TAIL) : Buffer.alloc(0);
  if (out > TAIL) { let i = 0; while (i < 4 && (tail[i] & 0xc0) === 0x80) i++; tail = tail.subarray(i); } // never half a character
  const files = (read(path.join(d, 'job.json'))?.results ?? []).map((name) => { const file = workFile(job, name); const bytes = size(file); return `${name}:${bytes}:${bytes >= 0 && bytes <= 64 << 20 ? sha(fs.readFileSync(file)) : '-'}`; });
  return mark('end', { job, exit: s.exit, why: s.why, ms: s.ms, out, files: files.join(',') || '-', tail: tail.toString('base64url') || '-' });
}

function cancel(job) {
  const d = dir(job);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'cancel'), '');
  try { fs.mkdirSync(path.join(d, 'claim')); write(path.join(d, 'state.json'), { state: 'end', exit: 130, why: 'cancelled', ms: 0 }); } catch { /* it runs or ran: the watcher sees the file */ }
  return report(job, 8);
}

/** One piece of a result file, or without `file` of the job's output. */
function get(a) {
  const file = a.file ? workFile(a.id, a.file) : path.join(dir(a.id), 'out.log');
  const bytes = size(file); const from = Number(a.from) || 0;
  if (bytes < 0) return mark('missing', { job: a.id, file: a.file || '-' });
  const data = part(file, from, Math.min(Number(a.len) || 0, 37_000));
  return mark('piece', { job: a.id, file: a.file || '-', from, len: data.length, size: bytes, data: data.toString('base64url') || '-' });
}

// ---- the hooks

const ready = (source) => mark('ready', { v: 1, src: source, boot: boot(), node: process.version });
const stdin = () => { try { return JSON.parse(fs.readFileSync(0, 'utf8')); } catch { return {}; } };

function hookSession() {
  fs.mkdirSync(jobs, { recursive: true });
  const line = ready(stdin().source ?? '-');
  console.log(JSON.stringify({ systemMessage: line, hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: line } }));
}

async function hookPrompt() {
  const prompt = String(stdin().prompt ?? ''); const lines = []; let forModel = false; let length = 0;
  for (const [, head, body] of prompt.matchAll(/<autark-job ([^>]*)>\s*([A-Za-z0-9+/=]*)\s*<\/autark-job>/g)) { // messages to a sleeping machine arrive joined
    const a = Object.fromEntries([...head.matchAll(/([a-z0-9]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
    const bytes = () => Buffer.from(body, 'base64');
    let line;
    try {
      if (a.mode === 'hello') line = ready('hello');
      else if (a.mode === 'put') line = put(a, bytes());
      else if (a.mode === 'run') line = await run(a, bytes());
      else if (a.mode === 'cancel') line = await cancel(a.id);
      else if (a.mode === 'get') line = get(a);
      else if (a.mode === 'wait') { line = await report(a.id, a.hold === '1' ? Number(a.max) || 0 : 0); if (a.hold !== '1' && line.startsWith('AUTARK1 running ')) forModel = true; }
      else continue;
    } catch (error) { line = mark('refused', { job: a.id ?? '-', why: 'error', text: Buffer.from(String(error.message)).toString('base64url') }); }
    if (length + line.length > REASON) continue; // cut in the middle it would prove nothing; Autark asks for it again
    length += line.length + 1; lines.push(line);
  }
  if (!lines.length) return; // the person's own message in this session
  const text = lines.join('\n');
  console.log(JSON.stringify(forModel
    ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } }
    : { decision: 'block', reason: text, hookSpecificOutput: { hookEventName: 'UserPromptSubmit', suppressOriginalPrompt: true } }));
}

const [command, name, option, value] = process.argv.slice(2);
if (command === 'hook') await (name === 'prompt' ? hookPrompt() : hookSession());
else if (command === 'wait') console.log(await report(name, option === '--max' ? Number(value) || 0 : 540));
else if (command === '_watch') await watch(name);
else { console.log('unknown command'); process.exitCode = 2; }
