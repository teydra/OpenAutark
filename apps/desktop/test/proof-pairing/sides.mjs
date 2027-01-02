// One side as a story sees it: the calls of stories.mjs, sent to the side.mjs process inside the side's network
// namespace and desktop session, which starts with the first call.
// Owns: that process and the names of the pictures. Never: a step, the network, a line in the log with what was typed
// or read (the log of a public repo is read by everyone).

import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { screens } from './screens.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

/** The person with a company, by the name nobody else in a story has: one name would make two people look like one. */
export const PERSON = { name: 'Eva Example', company: 'Example Workshop' };

/** Who comes to a meeting by its guest link. */
export const GUEST = 'Gina Guest';

/** A screen a story needs that has no selector yet. */
export class Waiting extends Error {
  constructor(key) { super(`screen "${key}" has no selector yet`); }
}

/** Takes out of a message whatever could be a code, a number or a key. */
export const scrub = (text) => String(text)
  .replace(/AJ1-[\w-]+/g, 'AJ1-…')
  .replace(/#[\w.\-=/]{6,}/g, '#…')
  .replace(/[\w-]{24,}/g, '…')
  .replace(/\d(?:[ -]?\d){3,}/g, '…');

const selector = (key) => {
  if (!(key in screens)) throw new Error(`screens.mjs has no "${key}"`);
  if (screens[key] === null) throw new Waiting(key);
  return screens[key];
};

export class Side {
  /** `story`: { id, count, notes } – the two sides of a story number their pictures together. */
  constructor({ ns, role, story, app, shots }) {
    Object.assign(this, { ns, role, story, app, shots, pending: new Map(), next: 1, child: undefined, up: false });
  }

  async start() {
    if (this.child) return;
    const base = await mkdtemp(path.join(os.tmpdir(), 'pp-'));
    const dirs = { HOME: 'home', XDG_CONFIG_HOME: 'config', XDG_DATA_HOME: 'data', XDG_CACHE_HOME: 'cache', XDG_RUNTIME_DIR: 'run' };
    const env = { PATH: process.env.PATH, LANG: 'C.UTF-8', XDG_CURRENT_DESKTOP: 'GNOME', AUTARK_NO_COUNT: '1', PROOF_APP: this.app, PROOF_SHOTS: this.shots,
      PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH ?? path.join(os.homedir(), '.cache', 'ms-playwright') };
    for (const [name, folder] of Object.entries(dirs)) {
      env[name] = path.join(base, folder);
      await mkdir(env[name], { mode: 0o700 });
    }
    this.base = base;
    this.child = spawn('sudo', ['ip', 'netns', 'exec', this.ns, 'sudo', '-u', os.userInfo().username, 'env',
      ...Object.entries(env).map(([name, value]) => `${name}=${value}`),
      'xvfb-run', '-a', '-s', '-screen 0 1600x1000x24', 'dbus-run-session', '--', 'bash', path.join(here, 'side-session.sh')], { stdio: ['pipe', 'pipe', 'pipe'] });
    const said = []; // what else the session printed, for the case that it ends by itself
    const keep = (line) => { if (line.trim()) said.push(line.trim()); if (said.length > 4) said.shift(); };
    createInterface({ input: this.child.stderr }).on('line', keep);
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      if (!line.startsWith('@@')) return keep(line);
      const answer = JSON.parse(line.slice(2));
      const waiting = this.pending.get(answer.id);
      this.pending.delete(answer.id);
      if (answer.ok) waiting?.resolve(answer.result);
      else waiting?.reject(new Error(scrub(answer.error)));
    });
    this.child.stdin.on('error', () => {});
    this.child.once('exit', (code) => {
      for (const waiting of this.pending.values()) waiting.reject(new Error(`the ${this.role} side ended (${code}): ${scrub(said.join(' / '))}`));
      this.pending.clear();
      this.gone = true;
    });
  }

  call(op, args, timeout = 150_000) {
    if (!this.child || this.gone) return Promise.reject(new Error(`the ${this.role} side is not running`));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${op} on the ${this.role} side took over ${timeout / 1000} s`)); }, timeout);
      this.pending.set(id, { resolve: (value) => { clearTimeout(timer); resolve(value); }, reject: (error) => { clearTimeout(timer); reject(error); } });
      this.child.stdin.write(`${JSON.stringify({ id, op, args })}\n`);
    });
  }

  say(line) { console.log(`  ${this.story.id}  ${this.role.padEnd(8)} ${line}`); }

  // -------------------------------------------------------------- what a story calls

  /** `media`: with a test camera and microphone. */
  async launch({ media = false } = {}) {
    await this.start();
    this.say('starts the app');
    const state = await this.call('launch', { media });
    if (!state.packaged) throw new Error('that is not the packaged app');
    this.up = true;
    if (state.repair) throw new Error('the app shows its repair screen: no keyring in this session');
  }

  /** A browser in place of the app, for a guest. The answer: does our meeting server answer it, does the internet? */
  async browser(server, other) {
    await this.start();
    this.say('starts a browser');
    const state = await this.call('browser', { server, other });
    this.up = true;
    return state;
  }

  async open(link) { this.say('opens the link'); return this.call('open', { link }); }
  /** The page's address, without what stands behind its #. */
  async where() { return this.call('where'); }
  /** What arrived so far; `key`: the other one's picture on this screen. */
  async media(key) { return this.call('media', { video: selector(key) }); }
  async sockets() { return this.call('sockets'); }

  async headless(code) {
    await this.start();
    this.say('starts the headless runtime with a join code');
    await this.call('headless', { join: code, dir: this.base });
  }

  /** Skips the first run as the person who already has a company. */
  async setUp() { await this.rpc('settings.update', { profile: PERSON, onboarding: { completed: true, step: 'done' } }); }

  async shot(what) {
    if (!this.up) return;
    const name = `${this.story.id}${String(++this.story.count).padStart(2, '0')}-${this.role}-${what}`;
    await this.call('shot', { name });
    this.say(`picture ${name}`);
  }

  async click(key, timeout = 20_000) {
    const where = selector(key);
    if (where === '') return;
    this.say(`clicks ${key}`);
    await this.call('click', { selector: where, timeout });
  }

  async see(key, timeout = 30_000) {
    const where = selector(key);
    this.say(`waits for ${key}`);
    await this.call('wait', { selector: where, timeout }, timeout + 10_000);
  }

  async has(key, timeout) { return this.call('visible', { selector: selector(key), timeout }, timeout + 10_000); }

  async type(key, value) { this.say(`types into ${key}`); await this.call('type', { selector: selector(key), value }); }
  async paste(key) { this.say(`pastes into ${key}`); await this.call('paste', { selector: selector(key) }); }
  async press(key) { await this.call('press', { key }); }
  async read(key) { return this.call('read', { selector: selector(key) }); }
  async qrText(key) { this.say(`reads the QR code ${key}`); return this.call('qrText', { selector: selector(key) }); }
  async clipboard(write) { return this.call('clipboard', { write }); }
  async rpc(method, params) { return this.call('rpc', { method, params }); }
  async pause(ms) { await new Promise((resolve) => setTimeout(resolve, ms)); }

  /** Asks again until `look` gives something. */
  async until(what, look, ms) {
    const end = Date.now() + ms;
    let last;
    for (;;) {
      try { const found = await look(); if (found) return found; } catch (error) { last = error; }
      if (Date.now() > end || this.gone) throw new Error(`after ${ms / 1000} s still no ${what}${last ? ` (${last.message})` : ''}`);
      await this.pause(500);
    }
  }

  /** A step of today's screens that may not be there: noted, not failed. */
  async tried(what, steps) {
    try { await steps(); } catch (error) {
      const note = `${this.role}: ${what} not seen: ${scrub(error.message).split('\n')[0]}`;
      this.story.notes.push(note);
      this.say(note);
    }
  }

  async stop() {
    if (!this.child) return;
    if (!this.gone) {
      this.child.stdin.end();
      await Promise.race([new Promise((resolve) => this.child.once('exit', resolve)), this.pause(12_000)]);
    }
    spawnSync('bash', ['-c', `sudo ip netns pids ${this.ns} | xargs -r sudo kill -9`], { stdio: 'ignore' });
  }
}
