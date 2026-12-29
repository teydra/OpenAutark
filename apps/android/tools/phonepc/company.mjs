// The company beside the emulator, for join.mjs, switch.mjs, asks.mjs and others: its own meeting server and the real headless runtime as its PC, and
// the book of a proof: its steps, what was seen in words (summary.txt) and how it ends.
// Owns: starting and stopping both, the wait for something to become so. Never: a real company, account or meeting server.

import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TERMS_VERSION } from '../../../desktop/src/shared/model/terms.ts';
import { clip, logger, lowPort, rpcTo, sleep, startRuntime, windowOf } from './stand-in.mjs';

export const arg = (name) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? undefined : process.argv[at + 1]; };

export async function until(read, ok, what, ms = 60_000, step = 500) {
  const end = Date.now() + ms;
  for (;;) {
    let value;
    try { value = await read(); } catch (error) { value = { error: String(error?.message ?? error) }; }
    if (ok(value)) return value;
    if (Date.now() > end) throw new Error(`waited ${Math.round(ms / 1000)} s for ${what}; last seen: ${clip(JSON.stringify(value) ?? 'nothing', 900)}`);
    await sleep(step);
  }
}

/** What `wait` gives, unless the `work` it waits for fails first: then that is said at once, and not that the time ran out. */
export const unless = (work, wait) => Promise.race([wait, work.then(() => wait)]);

/** `fact`: one line of the summary. `step`: on its own – what fails is said, and the steps after it still show what they can (`must`:
 *  nothing works without it). `cleanup`: what has to end, newest first. `run`: the whole, with an end of its own after `minutes`. */
export function proof(out) {
  mkdirSync(out, { recursive: true });
  const log = logger(), facts = [], cleanup = [];
  let bad = 0;
  const fact = (text) => { facts.push(text); log(`** ${text}`); appendFileSync(path.join(out, 'summary.txt'), `${text}\n`); };
  async function step(title, work, must = false) {
    log(`== ${title}`);
    try { await work(); } catch (error) { bad += 1; fact(`FAILED ${title}: ${clip(error?.stack ?? error, 1500)}`); if (must) throw error; }
  }
  async function end(code) {
    for (const undo of cleanup.reverse()) await Promise.resolve().then(undo).catch(() => undefined);
    if (code && existsSync(path.join(out, 'pc', 'logs', 'runtime.log'))) log(`the PC's log: ${path.join(out, 'pc', 'logs', 'runtime.log')}`);
    console.log(`\n${facts.map((line) => ` - ${line}`).join('\n')}\n\n${code ? 'FAILED' : 'PASSED'}`);
    process.exit(code);
  }
  async function run(main, minutes) {
    const limit = setTimeout(() => { fact(`FAILED: the whole took longer than ${minutes} minutes`); void end(1); }, minutes * 60_000);
    try { await main(); } catch (error) { bad += 1; log(`stopped: ${clip(error?.message ?? error, 1500)}`); }
    clearTimeout(limit);
    await end(bad ? 1 : 0);
  }
  return { log, fact, step, cleanup, run };
}

export async function meetingServer(relayDir) {
  const RELAY_PORT = String(await lowPort());
  const child = spawn(process.execPath, [path.join(relayDir, 'src', 'main.ts')], { cwd: relayDir, stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, RELAY_PORT, RELAY_HOST: '127.0.0.1' } });
  return new Promise((resolve, reject) => {
    let said = '';
    child.once('exit', (code) => reject(new Error(`the meeting server ended with ${code}`)));
    child.stdout.on('data', (chunk) => {
      said += chunk;
      for (const line of said.split('\n')) if (line.includes('meeting server listening')) { try { resolve({ child, port: JSON.parse(line).port }); } catch { /* the rest of the line comes */ } }
    });
  });
}

/** A PC's log as the run's files keep it: no code and no number one could join with, and of an id only its end, enough to follow it. */
export const withoutCodes = (log) => log.replace(/\bcode \d{4}\b/g, 'code ····').replace(/(?<!\d)\d{9}(?!\d)/g, '·········').replace(/\b(dev|rr|ro)_\w+(\w{4})\b/g, '$1_…$2');

/** The company's PC. Its data folder stays between two starts, so it can be switched off and on. A further runtime has a `name`
 *  of its own and says whom it `finds` in the network (WORKFORCE_DISCOVERY_TARGETS: the address it answers at, then those it looks at).
 *  `many`: it is one of several companies of a PC (company-of-many.mjs) – where the first one and the others lie, `opens(id)` for one it wants started,
 *  `myId` for My ID on whatever the source says; `window` then calls what only the person at that PC may. `data`: another folder than the usual one. */
export class Pc {
  constructor({ relayUrl, appRoot, out, name = 'pc', finds = '127.0.0.2', many, data }) {
    Object.assign(this, { relayUrl, appRoot, out, name, finds, many });
    this.data = data ?? (name === 'pc' ? path.join(out, 'pc') : path.join(out, 'pcs', name));
    this.starts = 0; mkdirSync(this.data, { recursive: true });
  }
  async start() {
    const { appRoot, many } = this;
    const running = startRuntime({ appRoot, data: this.data, cwd: this.data, args: ['--relay', this.relayUrl, ...(many ? ['--ui', path.join(appRoot, 'app', 'ui'), '--first', many.first, '--companies', many.companies, ...(many.myId ? ['--my-id'] : [])] : ['--log'])],
      ...(many && { channel: Boolean(many.myId), script: fileURLToPath(new URL('company-of-many.mjs', import.meta.url)), says: ({ open }) => { if (open) void many.opens?.(open); } }),
      // a listener like any PC's (without one it takes no join), but no hello into this machine's own network
      env: { WORKFORCE_WORKSPACE: path.join(this.data, 'workspace'), WORKFORCE_DISCOVERY_TARGETS: this.finds } });
    const { port, token } = await running.ready;
    this.child = running.child; this.stderr = running.stderr; this.starts += 1;
    this.call = rpcTo(port, token);
    this.window = many?.myId ? windowOf(running.child) : undefined;
    await until(() => this.call('remote.relay'), (state) => state?.status === 'connected', 'the PC at the meeting server');
    // Its person accepted the terms here, as anybody who set up a company did; the phone of the same person then asks nothing (2.1.118).
    if (this.starts === 1 && !(await this.call('terms.accept', { version: TERMS_VERSION })).accepted) throw new Error('the PC did not keep that its person accepted the terms');
  }
  /** Off: the process is gone, as when somebody pulls the plug (`hard`) or shuts the PC down. */
  async stop(hard = false) {
    const child = this.child; this.child = undefined;
    writeFileSync(path.join(this.out, `${this.name}-${this.starts}.log`), withoutCodes(this.stderr()));
    if (!child || child.exitCode !== null) return;
    const gone = new Promise((resolve) => child.once('exit', resolve));
    child.kill(hard ? 'SIGKILL' : 'SIGTERM');
    await gone;
  }
  /** The devices list without what is of no interest here. */
  async devices() { return (await this.call('devices.list')).filter((device) => device.status !== 'revoked'); }
  /** The phone's PC in that list (DeviceCaps.onPhone names the phone it lives in). */
  async phonePc() { return (await this.devices()).find((device) => device.kind === 'pc' && device.caps?.onPhone); }
}
