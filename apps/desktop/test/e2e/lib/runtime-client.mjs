// Test helper: starts the headless runtime (app/runtime-cli.mjs) in a temp data dir and talks
// to it over the real WebSocket RPC (owner token), exactly like the PWA/desktop clients do.
// Owns: process lifecycle, JSON-RPC calls, event waiting. Never: touches the user's data.

import { testNetworkEnv } from '../../../scripts/test-network-env.mjs';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** Options: dataDir, keepData, fake (default true), env, startTimeoutMs, firstRun (keep the first run open), port (default 0 = ephemeral; a restart on the same port keeps a browser's origin), nodeArgs (for node itself, e.g. lib/heap.mjs INSPECT). */
export async function startRuntime(options = {}) {
  const appRoot = options.appRoot ? path.resolve(options.appRoot) : root;
  const dataDir = options.dataDir ?? await mkdtemp(path.join(os.tmpdir(), 'workforce-e2e-'));
  const args = [...(options.nodeArgs ?? []), path.join(appRoot, 'app', 'runtime-cli.mjs'), '--data', dataDir, '--resources', path.join(appRoot, 'resources'), '--ui', path.join(appRoot, 'app', 'ui'), '--port', String(options.port ?? 0)];
  // A real provider's run gets its workspace named: only --fake falls back to <data>/workspace, without it the agents' files
  // went to the person's own ~/Workforce (25.12.2026: a real model kept its notes there).
  if (options.fake !== false) args.push('--fake');
  else args.push('--workspace', options.env?.WORKFORCE_WORKSPACE ?? path.join(dataDir, 'workspace'));
  const child = spawn(process.execPath, args, { cwd: appRoot, stdio: ['ignore', 'pipe', 'pipe'], env: testNetworkEnv(dataDir, options.env, { discovery: options.env?.WORKFORCE_DISCOVERY_TARGETS }) }); // an isolated test profile
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; if (stderr.length > 200_000) stderr = stderr.slice(-100_000); });
  const info = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`runtime did not start in time\n${stderr}`)), options.startTimeoutMs ?? 60_000);
    child.stdout.on('data', (chunk) => {
      out += chunk;
      const line = out.split('\n').find((entry) => entry.trim().startsWith('{'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line)); }
    });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`runtime exited (${code})\n${stderr}`)); });
  });
  const client = await connect(info.port, info.token);
  // Eine-ID 22.11.2026: a folder is a company (findable, with its IDs) once its first run is done – a started test runtime
  // is a set-up company unless the test keeps the first run open (`firstRun: true`).
  if (!options.firstRun) await client.call('settings.update', { onboarding: { completed: true, step: 'done' } });
  return {
    dataDir, port: info.port, token: info.token, child, client,
    stderr: () => stderr,
    async stop() {
      client.close();
      child.kill('SIGTERM');
      await new Promise((resolve) => { if (child.exitCode !== null) resolve(); else child.once('exit', resolve); setTimeout(resolve, 8000).unref?.(); });
      if (!options.keepData) await rm(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined);
    },
  };
}

/**
 * identity-sync P5/P8: the browser pairing (pwa.link, pwa.exchange) and phone tokens are gone – a phone joins with a code
 * (the Company ID or a My ID) and talks over its link (apps/ios/Tools/link-pc.mjs drives that way). A phone-width page
 * of the runtime's own UI opens on loopback with the token runtime-cli printed instead (`#token=`, ui/lib/rpc-token.ts –
 * its person token, new for every process: owner scope on loopback): the same interface a phone app shows, with the
 * owner's scope (B-084: the owner's phone has full access). localhost is a secure context, as over adb reverse; the page
 * clears the token from its address and keeps it.
 */
export function ownPageUrl(runtime) {
  return `http://localhost:${runtime.port}/#token=${encodeURIComponent(runtime.token)}`;
}

/** The same for a test's RPC client: the phone page's own socket (client 'pwa') with the profile's token on loopback. */
export function phoneClient(runtime) {
  return connect(runtime.port, runtime.token, 'pwa');
}

/**
 * identity-sync P5: "Enter a code" – this runtime asks to join the company behind `code` (a Company ID or a person's My
 * ID, or the link of its QR code, remote.qr `url`) and then shows the code its person types on the other device (acceptOn);
 * where an agent's request waits for the person's yes (status 'confirm'), this side says yes as the person does. Returns
 * this device's request.
 */
export async function connectYes(client, code) {
  const out = await client.call('remote.connect', { code });
  return out.status === 'confirm' ? client.call('remote.confirm') : out;
}

/**
 * The person's Accept on the device that holds the request `id` (its row in remote.state `incoming`): they type the code
 * the joining device shows on its own screen.
 */
export async function acceptOn(holder, joining, id) {
  const rowOf = async () => (await holder.call('remote.state')).incoming.find((row) => row.id === id);
  const typed = (await rowOf())?.typed;
  // An older request, or one for a My ID: the code and the yes are one step.
  if (!typed) return holder.call('remote.decide', { id, accept: true, code: await shownCode(joining) });
  // With the Company ID the digits come first, and only then the row says who asks. A QR code was seen, so nothing is typed.
  if (typed === 'digits') await holder.call('remote.decide', { id, accept: true, code: await shownCode(joining) });
  return holder.call('remote.decide', { id, accept: true });
}

/** The code this device shows for its own request, once the exchange made it. */
export async function shownCode(client) {
  for (let tries = 0; tries < 100; tries++) {
    const code = (await client.call('remote.state')).outgoing?.code;
    if (code) return code;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('the joining device shows no code');
}

export const MESSAGE_EVENTS = ['message.created', 'message.updated'];

export async function connect(port, token, client = 'cli') {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  ws.send(JSON.stringify({ protocol: 1, token, client }));
  let next = 1;
  const pending = new Map();
  const events = [];
  const waiters = new Set();
  ws.on('message', (raw) => {
    const frame = JSON.parse(String(raw));
    if (frame.event) {
      events.push(frame);
      for (const waiter of [...waiters]) if (waiter.match(frame)) { waiters.delete(waiter); waiter.resolve(frame.data); }
      return;
    }
    const entry = pending.get(frame.id);
    if (!entry) return;
    pending.delete(frame.id);
    if (frame.error) entry.reject(Object.assign(new Error(frame.error.message), { code: frame.error.code }));
    else entry.resolve(frame.result);
  });
  // A closed socket (revoked token, shutdown) fails every open and later call instead of hanging.
  let closed;
  ws.on('close', (code) => {
    closed = new Error(`connection closed (${code})`);
    for (const entry of pending.values()) entry.reject(closed);
    pending.clear();
  });
  return {
    events,
    call(method, params) {
      const id = next++;
      return new Promise((resolve, reject) => {
        if (closed) { reject(closed); return; }
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify(params === undefined ? { id, method } : { id, method, params }));
      });
    },
    /** Resolves with the data of the first (past or future) event matching `predicate`; `event` is one name or a list (MESSAGE_EVENTS). */
    waitFor(event, predicate = () => true, timeoutMs = 30_000) {
      const names = [event].flat();
      const match = (frame) => names.includes(frame.event) && predicate(frame.data);
      const seen = events.find(match);
      if (seen) return Promise.resolve(seen.data);
      return new Promise((resolve, reject) => {
        const waiter = { match, resolve };
        waiters.add(waiter);
        setTimeout(() => { if (waiters.delete(waiter)) reject(new Error(`timeout waiting for ${names.join(' or ')}`)); }, timeoutMs).unref?.();
      });
    },
    close() { ws.close(); },
  };
}

// ---- linked PCs (MP13): waits that ignore events seen before the call, without clearing them.

/** Like client.waitFor, but only for events that arrive after this call. */
export function waitForNew(client, event, predicate = () => true, timeoutMs = 30_000) {
  const before = new Set(client.events.map((frame) => frame.data));
  return client.waitFor(event, (data) => !before.has(data) && predicate(data), timeoutMs);
}

/** Waits (event-driven, topic 'system') until `runtime` lists device `id` with `status`. */
export async function waitDeviceStatus(runtime, id, status, timeoutMs = 30_000) {
  const next = waitForNew(runtime.client, 'device.upserted', (device) => device.id === id && device.status === status, timeoutMs);
  const now = (await runtime.client.call('devices.list')).find((device) => device.id === id)?.status;
  if (now === status) { next.catch(() => undefined); return; }
  await next;
}

// ---- routing (RT10): the catalog and finished turns, event-driven.

/** Resolves with models.list once every id in `ids` is listed and available (models.updated, topic 'providers'). */
export async function waitModels(client, ids, timeoutMs = 60_000) {
  await client.call('events.subscribe', { topics: ['providers'] });
  const ready = (list) => ids.every((id) => list.some((model) => model.id === id && model.available));
  const next = waitForNew(client, 'models.updated', ready, timeoutMs);
  const now = await client.call('models.list');
  if (ready(now)) { next.catch(() => undefined); return now; }
  return next;
}

/** Runs `action` (e.g. a messages.send) and resolves with the first run matching `match` that ends after it (topic runs:<agentId>). */
export async function runEndedAfter(client, match, action, timeoutMs = 90_000) {
  const ended = waitForNew(client, 'run.upserted', (run) => run.endedAt !== undefined && match(run), timeoutMs);
  ended.catch(() => undefined); // a failing action rejects first; the caller awaits `ended` itself
  await action();
  return ended;
}

// ---- org (O8): one agent turn as a timed round trip.

/**
 * Sends `body` into a chat and resolves with `{ message, ms }`: the next final reply of `agentId`
 * there whose body matches `pattern` (subscribe to 'chat:<id>' first) and the whole round trip.
 */
export async function ask(client, conversationId, agentId, body, { pattern = /[\s\S]/, timeoutMs = 30_000 } = {}) {
  const started = Date.now();
  const reply = waitForNew(client, MESSAGE_EVENTS, (message) => message.conversationId === conversationId
    && message.authorId === agentId && message.state === 'final' && pattern.test(message.body), timeoutMs);
  reply.catch(() => undefined); // a failing send rejects first; the reply is awaited below
  await client.call('messages.send', { conversationId, body });
  const message = await reply;
  return { message, ms: Date.now() - started };
}
