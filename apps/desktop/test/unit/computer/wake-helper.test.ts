// The slim wake helper for Windows (resources/broker/WakeHelper.cs → AutarkWakeHelper.exe, 0.3.22): the same protocol as
// runtime/devices/sleeper.ts, in a program that idles under 20 MB instead of the Node helper's 113 MB.
// 1. The pure logic in C# (JSON, Ed25519/X25519/HKDF/AES-GCM against the RFC and NIST vectors, wake file, wake check, throttle, the
//    decision for every frame, life rules) – compiled in memory and run in PowerShell (wake-helper-cs/run.ps1).
// 2. The source rules: one start of one program, the registered one; no shell, no regex, no ClientWebSocket.
// 3. End to end, on Windows, with a stand-in meeting server (ws on 127.0.0.1) and a stand-in app: wakes made with THIS repository's
//    TypeScript (signWake, toBox, sealJson) reach the C# helper; the stand-in app starts for a real wake only, with the registered
//    arguments and --background only; unsigned, wrongly signed, stale, repeated and foreign-session wakes start nothing and get no
//    answer; a removed company (wake file gone, removal mark, data folder moved away) ends the helper with 0 and its folder is never
//    made again.
// 4. When the company is needed (12.1.3): the C# rule answers like shared/model/company-need.ts for thousands of inputs, and both real
//    helpers – this one and the Node one (runtime/devices/sleeper-main.ts, on every system) – start the stand-in app for open work and
//    due times, once and in the background, and leave it closed when the rule says so. A company that stood still ends itself through
//    the real quit (main/company-rest.ts, main/shutdown.ts) and is started again at its due time. A wake that another PC sends by itself
//    starts a company that rests and leaves one a person closed; this program holds the PC awake during a rest that asked for it.
// 5. When the meeting server's name cannot be looked up (12.1.8): both real helpers go to its last address, only for the same host and
//    only with TLS, and the certificate check stays on the host name (a stand-in server with a certificate made here).
// Owns: these assertions and their throwaway data folders. Never: touches the person's Autark, its data folders or the broker service.

import { test, after, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { generateKeyPairSync, randomBytes, sign as signature } from 'node:crypto';
import https from 'node:https';
import net, { type AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { b64url, exportPrivate, fingerprintOf, fromB64url, generateEd25519, rawPublic, signEd25519, verifyEd25519 } from '../../../src/runtime/devices/keys.ts';
import { CLOSED } from '../../../src/runtime/devices/sleeper.ts';
import { DUE_TICK_MS } from '../../../src/runtime/devices/sleeper-life.ts';
import { signWake, wakeFpOf } from '../../../src/runtime/devices/wake-sign.ts';
import { RelayClient } from '../../../src/runtime/devices/rendezvous/relay-client.ts';
import { remoteIdOf } from '../../../src/runtime/remote/id.ts';
import { PAIR_INFO, boxSigned, helloText, openJson, sealJson, toBox, type CounterCipher } from '../../../src/shared/link/index.ts';
import { needOf } from '../../../src/shared/model/company-need.ts';
import { REST_AFTER_MS } from '../../../src/shared/model/company-rest.ts';
import { REST_LOOK_MS, watchRest } from '../../../src/main/company-rest.ts';
import { RunStateMarks, readRunState, writeRunState } from '../../../src/main/launcher.ts';
import { stopHarness } from '../main/stop-harness.ts';

const framework = path.join(process.env.WINDIR ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const csc = path.join(framework, 'csc.exe');
const code = (file: string) => readFileSync(path.join('resources', 'broker', file), 'utf8').split('\n').filter((line) => !line.trim().startsWith('//')).join('\n');
const windows = process.platform === 'win32' && existsSync(csc);

test('source rules: it starts the one registered program, through no shell, and holds no heavy parts', () => {
  const helper = code('WakeHelper.cs');
  assert.equal((helper.match(/Process\.Start\(/g) ?? []).length, 1, 'one place starts a program');
  assert.match(helper, /new ProcessStartInfo\(appExe, args\.ToString\(\)\)/, 'the registered app, nothing else');
  assert.match(helper, /UseShellExecute = false/);
  assert.match(helper, /EnvironmentVariables\.Remove\("ELECTRON_RUN_AS_NODE"\)/, 'the app starts as the app');
  assert.doesNotMatch(helper, /cmd\.exe|powershell|ShellExecute = true|"runas"/i);
  assert.doesNotMatch(helper, /System\.Text\.RegularExpressions|Regex|ClientWebSocket|System\.Linq|HttpClient|WebClient/, 'no regex, no LINQ, no heavy network classes');
  // memory: the first System.Net class loads System.Configuration, System.Xml and System.Core (~5 MB private); so do the framework's
  // hash classes (System.Core since .NET 4.7). The connection is winhttp.dll, the hashes bcrypt.dll.
  assert.doesNotMatch(helper, /System\.Net|TcpClient|SslStream|\bUri\b|\bSocket\b/, 'no System.Net: winhttp.dll does the connection');
  assert.doesNotMatch(helper, /SHA(1|256|512)\.Create|SHA\d+Managed|SHA\d+Cng|HMACSHA|RandomNumberGenerator\.Create|System\.Linq/, 'hashes through bcrypt.dll (Digest), not the framework classes');
  assert.doesNotMatch(helper, /LocalSystem|CreateProcessAsUser|WTSQueryUserToken|TOKEN_|Impersonate/, 'it never handles tokens: it runs as the person it was started as');
  assert.doesNotMatch(helper, /Console\.Write|\bkey\b.*Log\(/, 'no key in a log line');
  // the broker (Waker.cs) counts only a non-zero exit code as a failure: every intended end is 0, an exception is 1
  assert.match(helper, /try \{ return Run\(argv\); \}\s*catch \(Exception e\) \{ Log\("failed: " \+ e\.GetType\(\)\.Name\); return 1; \}/);
  assert.equal((helper.match(/return [2-9];/g) ?? []).length, 0, 'no other exit codes');
  // what a wake carries: only op, at, nonce, sig and the mark of a wake no person asked for are read
  const check = helper.slice(helper.indexOf('public static bool Check('), helper.indexOf('const int MaxSeen'));
  assert.deepEqual([...check.matchAll(/(?:Str|Num)\(o, "(\w+)"\)/g)].map((match) => match[1]).sort(), ['at', 'nonce', 'op', 'sig']);
  assert.deepEqual([...helper.matchAll(/\bo\.TryGetValue\("(\w+)"/g)].map((match) => match[1]), ['auto'], 'the mark, read in one place');
  const pair = helper.slice(helper.indexOf('string Pair('), helper.indexOf('public static class Life', helper.indexOf('string Pair(')));
  assert.deepEqual([...pair.matchAll(/(?:Str|Num)\(frame, "(\w+)"\)/g)].map((match) => match[1]).sort(), ['c', 'e', 'from'], 'the frame: sender, ephemeral key and sealed body');
  assert.doesNotMatch(pair, /error|stale|forbidden|REFUSED/, 'nothing is answered to a request that is no real wake');
});

test('build.ps1 builds the helper beside the broker, from WakeHelper.cs alone, unpacked like it', () => {
  const build = readFileSync(path.join('resources', 'broker', 'build.ps1'), 'utf8');
  assert.match(build, /AutarkWakeHelper\.exe/);
  assert.match(build, /WakeHelper\.cs/);
  assert.match(build, /System\.Numerics\.dll/);
  const manifest = JSON.parse(readFileSync('package.json', 'utf8')) as { build: { asarUnpack: string[] } };
  assert.ok(manifest.build.asarUnpack.includes('resources/broker/*.exe'), 'every exe in resources/broker ships unpacked (and is signed by the content-based PE pass)');
});

test('the helper\'s logic (C#, WakeHelper.cs): vectors, wake file, wake check, throttle, every frame, life rules', { skip: !windows }, () => {
  // Compiled in memory and run inside PowerShell (wake-helper-cs/run.ps1): a fresh unsigned test exe may be held by Smart App Control.
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join('test', 'unit', 'computer', 'wake-helper-cs', 'run.ps1')], { encoding: 'utf8', windowsHide: true });
  assert.equal(run.status, 0, `${run.error?.message ?? ''}${run.stdout}${run.stderr}`);
  assert.doesNotMatch(run.stdout, /^FAIL /m, run.stdout);
  assert.match(run.stdout, /ALL PASS/);
});

/** Every mix of the values the two files can hold, damaged ones too, with the TypeScript rule's answer: one JSON line each (WakeHelperTests.cs Twins). */
function needCases(): string[] {
  const now = 1_800_000_000_000;
  const min = 60_000;
  const since = now - 2 * min;
  const times = [now - 700 * min, now - 300 * min, now - min - 1, now, now + 1, now + 30_000, now + 6 * min, now + 60 * min];
  const works: unknown[] = [undefined, {}, [], { open: 'yes', next: 'soon' }, { open: true }, { at: 'x', open: false, next: now - 300 * min }, ...[true, false].flatMap((open) => [null, ...times].flatMap((next) => [1, now - min].map((at) => ({ v: 1, at, open, next }))))];
  works.push({ filesAt: 'soon' }, { filesAt: now, removed: true }, { filesAt: now - min }, { filesAt: now, open: true },
    ...[null, now, now + min, now + 2 * min].map((next) => ({ next, filesAt: now + min })));
  const marks = [undefined, null, 'x', now - 600 * min, since - 1, since, now - min, now, now + 60 * min, now + 1440 * min - 1, now + 1440 * min];
  const fails = [undefined, null, 'x', -1, 0, 1, 2, 2.5, 3, 5, 6, 40];
  const kinds = [{ state: 'running', pid: 7 }, { state: 'quit', by: 'person' }, { state: 'quit', by: 'system' }, { state: 'quit', by: 'update' }, { state: 'quit', by: 'launcher' }, { state: 'quit', by: 'rest' }, { state: 'quit' }, {}];
  const runs: unknown[] = [undefined, null, 'x', ...kinds.flatMap((kind) => marks.flatMap((at) => fails.map((row) => ({ ...kind, at, fails: row }))))];
  const lines: string[] = [];
  for (const run of runs) for (const work of works) for (const nextDue of work === undefined ? [null, now - 30_000, now + 9 * min] : [now + 9 * min]) {
    const object = (value: unknown) => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as never : undefined); // both helpers: no object, no file
    const need = needOf({ work: object(work), nextDue, run: object(run), now, since });
    lines.push(JSON.stringify([work === undefined ? null : JSON.stringify(work), nextDue, run === undefined ? null : JSON.stringify(run), now, since, need ? `${need.why} ${need.at}` : 'closed']));
  }
  return lines;
}

test('when a closed company is needed: the C# rule (Life.NeedOf) answers every input like shared/model/company-need.ts', { skip: !windows }, (t) => {
  const lines = needCases();
  for (const why of ['closed', 'open ', 'due ', 'files ']) assert.ok(lines.some((line) => line.includes(`,"${why}`)), `the inputs reach "${why.trim()}"`);
  const file = path.join(work, 'need-cases.jsonl');
  writeFileSync(file, lines.join('\n'));
  const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join('test', 'unit', 'computer', 'wake-helper-cs', 'run.ps1'), '-Twins', file], { encoding: 'utf8', windowsHide: true });
  assert.equal(run.status, 0, `${run.error?.message ?? ''}${run.stdout}${run.stderr}`);
  assert.match(run.stdout, new RegExp(`^TWINS ${lines.length} cases, 0 differ`, 'm'));
  t.diagnostic(`${lines.length} inputs, both twins the same`);
});

// ------------------------------------------------------------------------------------------------ end to end (Windows)

const work = mkdtempSync(path.join(tmpdir(), 'wf-wake-helper-'));
const helperExe = path.join(work, 'AutarkWakeHelper.exe');
const stubExe = path.join(work, 'stub-app.exe');
const stubMjs = path.join(work, 'stub-app.mjs');
const sleeperMain = path.resolve('src', 'runtime', 'devices', 'sleeper-main.ts');
const hostScript = path.resolve('test', 'unit', 'computer', 'wake-helper-cs', 'host.ps1');
const running = new Set<ChildProcess>();
const relays = new Set<FakeRelay>();
let built: string | undefined;
/**
 * A PC with Smart App Control (teydra-server) refuses every fresh unsigned exe, so neither the helper nor a compiled stand-in app
 * can run there: the helper's code then runs in PowerShell (host.ps1, compiled in memory) and the stand-in app is Node with a script
 * (the same log line). Everywhere else (CI) the real AutarkWakeHelper.exe and a real stand-in exe run.
 */
let hosted = false;

function build(): string | undefined {
  if (built !== undefined) return built;
  writeFileSync(stubMjs, `import { appendFileSync } from 'node:fs';
appendFileSync(process.env.STUB_OUT, 'START ' + process.argv.slice(2).join('|') + ' NODE=' + (process.env.ELECTRON_RUN_AS_NODE ?? '') + '\\n');
if (process.env.STUB_HOLD_MS) setTimeout(() => {}, Number(process.env.STUB_HOLD_MS));\n`);
  if (!windows) return (built = ''); // only the Node helper runs there
  const stubSource = path.join(work, 'Stub.cs');
  const stubLine = `"START " + string.Join("|", a) + " NODE=" + (Environment.GetEnvironmentVariable("ELECTRON_RUN_AS_NODE") ?? "") + "\\n"`;
  writeFileSync(stubSource, `using System; using System.IO; using System.Threading;
class Stub { static void Main(string[] a) {
  File.AppendAllText(Environment.GetEnvironmentVariable("STUB_OUT"), ${stubLine});
  string hold = Environment.GetEnvironmentVariable("STUB_HOLD_MS"); if (hold != null) Thread.Sleep(int.Parse(hold));
} }\n`);
  const references = ['System.dll', 'System.Core.dll', 'System.Numerics.dll'].map((name) => `/reference:${path.join(framework, name)}`);
  const one = spawnSync(csc, ['/nologo', '/target:winexe', '/platform:anycpu', '/optimize+', '/warn:4', `/out:${helperExe}`, ...references, path.join('resources', 'broker', 'WakeHelper.cs')], { encoding: 'utf8' });
  const two = spawnSync(csc, ['/nologo', '/target:exe', `/out:${stubExe}`, stubSource], { encoding: 'utf8' });
  built = one.status === 0 && two.status === 0 ? '' : `${one.stdout}${one.stderr}${two.stdout}${two.stderr}`;
  hosted = Boolean(spawnSync(helperExe, [], { timeout: 10_000 }).error);
  return built;
}

/** The stand-in app: a real exe, or (where fresh exes are refused) Node with a script – its executable and the arguments it needs first. */
const appExe = () => (hosted ? process.execPath : stubExe);
const appPrefix = () => (hosted ? [stubMjs] : []);

after(() => {
  for (const child of running) child.kill();
  for (const relay of relays) relay.close();
  try { rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* a stub still ends */ }
});

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(what: string, condition: () => boolean, ms = 20_000): Promise<number> { // a busy PC starts the exe late (23.12.2026: 12 s with 50 MB free)
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > ms) assert.fail(`timeout waiting for ${what}`);
    await sleep(25);
  }
  return Date.now() - started;
}

/**
 * Moves a data folder away, again for two seconds while Windows refuses: any file open in it for a moment blocks that (CI,
 * 22.12.2026: EPERM 0.1 s after the helper had started; the helper opens logs\sleeper.log there for each line it logs; its
 * watch on the folder allows the move). The app's own removal of a company tries for two minutes (main/company-remove.ts
 * sweepOne).
 */
async function moveAway(from: string, to: string): Promise<void> {
  for (const started = Date.now(); ; await sleep(50)) {
    try { renameSync(from, to); return; } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '') || Date.now() - started > 2_000) throw error;
    }
  }
}
interface Key { privateKey: ReturnType<typeof generateEd25519>['privateKey']; pub: string; fp: string }
function newKey(): Key {
  const pair = generateEd25519();
  const raw = rawPublic(pair.publicKey);
  return { privateKey: pair.privateKey, pub: b64url(raw), fp: fingerprintOf(raw) };
}

interface Certificate { cert: Buffer; key: Buffer; file: string }

/** A stand-in meeting server: challenge, signed hello, ready, and the helper's sealed 'pair' traffic. */
class FakeRelay {
  readonly server: WebSocketServer;
  connections = 0;
  readonly closes: number[] = [];
  readonly replies: Array<Record<string, unknown>> = [];
  hello?: { pub: string; box: string; fp: string; wakeFp: string; findable: unknown; peers: unknown; signedOk: boolean };
  socket?: WebSocket;
  pongs = 0;
  /** The 'find' frames the helper sent (its keep-alive probe; the real server answers a find with 'found'). */
  readonly finds: Array<Record<string, unknown>> = [];
  private nextRef = 1;
  readonly listening: Promise<void>;
  /** With `tls`: the connections that reached it, also those that ended at the certificate check. */
  reached = 0;
  private readonly tls?: https.Server;

  /** `pingMs`: protocol pings like the real server's (30 s there); `answerFind`: answer a 'find' with an empty 'found', as relay.ts does for the asker's own ID; `tls`: its certificate, for a wss:// address. */
  private readonly options: { pingMs?: number; answerFind?: boolean; tls?: Certificate };

  constructor(options: { pingMs?: number; answerFind?: boolean; tls?: Certificate } = {}) {
    this.options = options;
    if (options.tls) {
      this.tls = https.createServer({ cert: options.tls.cert, key: options.tls.key }).on('connection', () => { this.reached++; }).listen(0, '127.0.0.1');
      this.server = new WebSocketServer({ server: this.tls, maxPayload: 70 * 1024 });
    } else this.server = new WebSocketServer({ host: '127.0.0.1', port: 0, maxPayload: 70 * 1024 });
    this.listening = new Promise((resolve) => this.server.once('listening', () => resolve()));
    relays.add(this);
    this.server.on('connection', (ws: WebSocket) => {
      this.connections++;
      this.socket = ws;
      this.hello = undefined;
      const challenge = randomBytes(12).toString('hex');
      ws.send(JSON.stringify({ t: 'challenge', n: challenge }));
      const pinger = this.options.pingMs ? setInterval(() => { try { ws.ping(); } catch { /* closing */ } }, this.options.pingMs) : undefined;
      ws.on('pong', () => { this.pongs++; });
      ws.on('close', (code: number) => { this.closes.push(code); if (pinger) clearInterval(pinger); });
      ws.on('message', async (data: Buffer) => {
        const frame = JSON.parse(data.toString('utf8')) as Record<string, unknown>;
        if (frame.t === 'hello') {
          const pub = fromB64url(String(frame.pub));
          const signedOk = pub.length === 32 && verifyEd25519(pub, Buffer.from(helloText(challenge), 'utf8'), fromB64url(String(frame.sig))) && (await boxSigned(String(frame.pub), frame.box, frame.boxSig));
          this.hello = { pub: String(frame.pub), box: String(frame.box), fp: fingerprintOf(pub), wakeFp: wakeFpOf(String(frame.pub)), findable: frame.findable, peers: frame.peers, signedOk };
          if (signedOk) ws.send(JSON.stringify({ t: 'ready', online: [] }));
          else ws.close();
        } else if (frame.t === 'find') {
          this.finds.push(frame);
          if (this.options.answerFind) ws.send(JSON.stringify({ t: 'found', ref: frame.ref, entries: [] }));
        } else if (frame.t === 'pairReply') this.replies.push(frame);
      });
    });
  }

  get port(): number { return (this.server.address() as AddressInfo).port; }
  get url(): string { return `ws://127.0.0.1:${this.port}/autark`; }
  close(): void { for (const client of this.server.clients) client.terminate(); this.server.close(); this.tls?.close(); this.tls?.closeAllConnections(); }

  /** What a waking device sends: a sealed wake through the server's 'pair' forwarding, as `from`. Returns the frame and the cipher that opens the answer. */
  async pair(from: string, body: (box: string, wakeFp: string) => unknown, box = this.hello!.box): Promise<{ frame: Record<string, unknown>; cipher: CounterCipher; ref: number }> {
    const ref = this.nextRef++;
    const { e, cipher } = await toBox(box, PAIR_INFO);
    return { frame: { t: 'pair', ref, from, e, c: await sealJson(cipher, body(box, this.hello!.wakeFp)) }, cipher, ref };
  }

  deliver(frame: unknown): void { this.socket!.send(JSON.stringify(frame)); }
}

interface Session { twin: Twin; dir: string; data: string; relay: FakeRelay; phone: Key; stranger: Key; helper?: ChildProcess; out: string; exited: () => boolean; exitCode: () => number | null | undefined; stubLog: () => string[] }

/** Which helper runs: this program, or the Node one it stands in for (Mac, Linux, and Windows without the exe). */
type Twin = 'native' | 'node';

async function session(t: TestContext, options: { relay?: FakeRelay; dir?: string; twin?: Twin; address?: string; unlinked?: boolean } = {}): Promise<Session> {
  assert.equal(build(), '', `build: ${built}`);
  const dir = options.dir ?? mkdtempSync(path.join(work, 's-'));
  const data = path.join(dir, 'data');
  mkdirSync(path.join(data, 'logs'), { recursive: true });
  const relay = options.relay ?? new FakeRelay();
  await relay.listening;
  const phone = newKey();
  const pair = generateEd25519();
  writeFileSync(path.join(data, 'wake.json'), JSON.stringify({ v: 1, relay: options.address ?? relay.url, key: { pub: b64url(rawPublic(pair.publicKey)), pkcs8: exportPrivate(pair.privateKey) }, pins: options.unlinked ? [] : [{ fp: phone.fp, pub: phone.pub }] }));
  const out = path.join(dir, 'stub.log');
  const s: Session = { twin: options.twin ?? 'native', dir, data, relay, phone, stranger: newKey(), out, exited: () => false, exitCode: () => undefined, stubLog: () => (existsSync(out) ? readFileSync(out, 'utf8').split('\n').filter(Boolean) : []) };
  t.diagnostic(`session ${path.basename(dir)}`);
  return s;
}

/** The helper's process: the real exe, or (hosted) PowerShell running the same code; for the Node twin sleeper-main.ts. `app` defaults to the stand-in app. */
function spawnHelper(s: Session, extra: string[], app: string | undefined, env: NodeJS.ProcessEnv): ChildProcess {
  const appPath = app ?? appExe();
  const args = [path.join(s.data, 'wake.json'), '--app', appPath, '--', ...(app === undefined ? appPrefix() : []), ...extra];
  const options = { env: { ...process.env, STUB_OUT: s.out, ELECTRON_RUN_AS_NODE: '1', ...env }, stdio: 'ignore' as const, windowsHide: true };
  // the Node helper starts its own executable, here Node: the stand-in app is always the script
  if (s.twin === 'node') return spawn(process.execPath, [sleeperMain, path.join(s.data, 'wake.json'), '--', stubMjs, ...extra], options);
  return hosted
    ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', hostScript, ...args], options)
    : spawn(helperExe, args, options);
}

function startHelper(s: Session, extra: string[] = ['--company=company-9'], app?: string, env: NodeJS.ProcessEnv = {}): ChildProcess {
  const child = spawnHelper(s, extra, app, env);
  let ended: number | null | undefined;
  child.once('exit', (c) => { ended = c; running.delete(child); });
  s.helper = child; s.exited = () => ended !== undefined; s.exitCode = () => ended;
  running.add(child);
  return child;
}

const wakeBody = (signer: Key, at = Date.now(), nonce = b64url(randomBytes(18)), auto = false) => (box: string, wakeFp: string) =>
  signWake((data) => signEd25519(signer.privateKey, data), wakeFp, box, at, nonce, auto);
/** What a PC sends by itself, without a person's Start. */
const byItself = (signer: Key) => wakeBody(signer, undefined, undefined, true);

function assertNoWakeKeyInLog(log: string, key: string): void {
  assert.equal(log.includes(key), false, 'no key in the log');
}

test('the log check treats a Base64 wake key as literal text', () => {
  const key = 'AA++/w==';
  assert.doesNotThrow(() => assertNoWakeKeyInLog('AAxx/w==', key));
  assert.throws(() => assertNoWakeKeyInLog('prefix ' + key + ' suffix', key), { code: 'ERR_ASSERTION', message: /^no key in the log/ });
});


test('a real wake starts the registered app – with the registered arguments, in the background – and is answered; the helper then ends and removes its mark', { skip: !windows }, async (t) => {
  const s = await session(t);
  startHelper(s);
  await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
  assert.equal(s.relay.hello!.signedOk, true, 'its hello carries a valid signature over the challenge and over its box key');
  assert.equal(s.relay.hello!.findable, true);
  assert.deepEqual(s.relay.hello!.peers, []);
  assert.ok(existsSync(path.join(s.data, 'sleeper.json')), 'its mark');
  const sleeperMark = JSON.parse(readFileSync(path.join(s.data, 'sleeper.json'), 'utf8')) as { pid: number };
  assert.equal(sleeperMark.pid, s.helper!.pid);
  // a wake with smuggled parameters: a command, a path, arguments, another company
  const smuggled = (box: string, wakeFp: string) => ({ ...wakeBody(s.phone)(box, wakeFp), exe: 'C:\\Windows\\System32\\cmd.exe', args: ['/c', 'calc'], cmd: 'calc.exe', company: 'company-1', argv: ['--evil'] });
  const { frame, cipher, ref } = await s.relay.pair(s.phone.fp, smuggled);
  const sentAt = Date.now();
  s.relay.deliver(frame);
  const ms = await waitFor('the stand-in app', () => s.stubLog().length > 0);
  t.diagnostic(`wake -> app started after ${Date.now() - sentAt} ms (polled ${ms} ms)`);
  assert.deepEqual(s.stubLog(), ['START --company=company-9|--background NODE=']);
  await waitFor('the answer', () => s.relay.replies.length > 0);
  assert.equal(s.relay.replies[0]!.ref, ref);
  assert.equal(s.relay.replies[0]!.error, undefined);
  assert.deepEqual(await openJson(cipher, s.relay.replies[0]!.c), { ok: true });
  await waitFor('the helper to end', () => s.exited(), 5_000);
  assert.equal(s.exitCode(), 0);
  assert.equal(existsSync(path.join(s.data, 'sleeper.json')), false, 'its mark is gone');
  const log = readFileSync(path.join(s.data, 'logs', 'sleeper.log'), 'utf8');
  assert.match(log, /woken by a linked PC/);
  const wakeKey = readFileSync(path.join(s.data, 'wake.json'), 'utf8').match(/"pkcs8":"([^"]+)"/)?.[1];
  assert.ok(wakeKey, 'a persisted wake key is required to check its absence from the log');
  assertNoWakeKeyInLog(log, wakeKey);
  assert.equal(s.stubLog().length, 1, 'once');
  const closed = s.relay.closes;
  t.diagnostic(`socket closes: ${closed.join(',')}`);
});

test('unsigned, wrongly signed, foreign, stale, undecryptable and other-session wakes start nothing and get no answer; then a real one still works', { skip: !windows }, async (t) => {
  const s = await session(t);
  startHelper(s);
  await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
  const now = Date.now();
  const frames = await Promise.all([
    // a key that is no pin: validly signed, but not a pin
    s.relay.pair(s.stranger.fp, wakeBody(s.stranger)),
    // a pin's name, another key's signature
    s.relay.pair(s.phone.fp, wakeBody(s.stranger)),
    // a pin's name, no signature
    s.relay.pair(s.phone.fp, () => ({ op: 'wake', at: now, nonce: b64url(randomBytes(18)) })),
    // stale: a real signature, two minutes old
    s.relay.pair(s.phone.fp, wakeBody(s.phone, now - 120_000)),
    // signed for another session's box key
    s.relay.pair(s.phone.fp, (_box, wakeFp) => signWake((data) => signEd25519(s.phone.privateKey, data), wakeFp, b64url(randomBytes(32)), now, b64url(randomBytes(18)))),
  ]);
  for (const { frame } of frames) s.relay.deliver(frame);
  // sealed to a box key that is not this session's: cannot be opened
  const foreign = await toBox(b64url(randomBytes(32)), PAIR_INFO);
  s.relay.deliver({ t: 'pair', ref: 99, from: s.phone.fp, e: foreign.e, c: await sealJson(foreign.cipher, { op: 'wake' }) });
  s.relay.deliver({ t: 'pair', ref: 100, from: s.phone.fp, e: 'x', c: 'y' });
  s.relay.deliver({ t: 'pair', ref: 101, from: s.phone.fp });
  s.relay.deliver({ t: 'pair', ref: 102, e: foreign.e, c: 'AAAA' });
  s.relay.deliver({ t: 'nonsense' });
  await sleep(1_500);
  assert.deepEqual(s.stubLog(), [], 'nothing started');
  assert.deepEqual(s.relay.replies, [], 'and nothing was answered – not even a refusal');
  assert.equal(s.exited(), false, 'the helper goes on waiting');
  // the fakes from the pin used up its burst (6): a real wake right now is throttled too (dropped, no answer); one token later (5 s) it passes
  const early = await s.relay.pair(s.phone.fp, wakeBody(s.phone));
  s.relay.deliver(early.frame);
  await sleep(500);
  assert.deepEqual(s.stubLog(), [], 'throttled: nothing started');
  assert.deepEqual(s.relay.replies, []);
  await sleep(5_500);
  const real = await s.relay.pair(s.phone.fp, wakeBody(s.phone));
  s.relay.deliver(real.frame);
  await waitFor('the stand-in app', () => s.stubLog().length > 0);
  await waitFor('the answer', () => s.relay.replies.length > 0);
  assert.deepEqual(await openJson(real.cipher, (s.relay.replies[0] as Record<string, unknown>).c), { ok: true });
  assert.deepEqual(s.stubLog(), ['START --company=company-9|--background NODE=']);
});

test('a repeated wake does nothing: the same sealed frame in a new session, and the same signed wake sealed again', { skip: !windows }, async (t) => {
  const s = await session(t);
  startHelper(s);
  await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
  const at = Date.now();
  const nonce = b64url(randomBytes(18));
  const first = await s.relay.pair(s.phone.fp, wakeBody(s.phone, at, nonce));
  s.relay.deliver(first.frame);
  await waitFor('the stand-in app', () => s.stubLog().length === 1);
  await waitFor('the helper to end', () => s.exited(), 5_000);
  // a new helper session (new box key) in the same data folder gets the old frame again
  // (the wake.json of the first session stays: only the process is new)
  startHelper(s);
  await waitFor('the second helper at the meeting server', () => s.relay.connections >= 2 && s.relay.hello !== undefined);
  s.relay.deliver(first.frame);
  // the same signed body sealed once more to the new session's box: its signature covers the old box, so it does not hold
  s.relay.deliver((await s.relay.pair(s.phone.fp, () => ({ op: 'wake', at, nonce, sig: (first.frame.c as string).slice(0, 80) }))).frame);
  await sleep(1_500);
  assert.equal(s.stubLog().length, 1, 'the app was started once');
  assert.equal(s.relay.replies.length, 1, 'only the first wake was answered');
  assert.equal(s.exited(), false);
  s.helper!.kill();
});

test('while the app runs (run-state.json names a live process with the app\'s image), the helper ends at once and opens no connection', { skip: !windows }, async (t) => {
  const s = await session(t);
  // the app runs already (a live process with the app's image name, named in run-state.json): the helper ends at once, opens no connection
  const holder = spawn(appExe(), appPrefix(), { env: { ...process.env, STUB_OUT: s.out, STUB_HOLD_MS: '20000' }, stdio: 'ignore', windowsHide: true });
  running.add(holder);
  await waitFor('the stand-in app', () => s.stubLog().length === 1);
  writeFileSync(path.join(s.data, 'run-state.json'), JSON.stringify({ state: 'running', at: Date.now(), pid: holder.pid }));
  writeFileSync(path.join(s.data, 'work-state.json'), JSON.stringify({ v: 1, at: Date.now(), open: true, next: null })); // its own work: no second app
  startHelper(s);
  t.diagnostic(`app runs: started and ended in ${await waitFor('the helper to end', () => s.exited())} ms`);
  assert.equal(s.exitCode(), 0);
  assert.equal(s.relay.connections, 0, 'no connection while the app runs');
  assert.equal(s.stubLog().length, 1, 'only the app that ran already');
  assert.equal(existsSync(path.join(s.data, 'sleeper.json')), false);
  holder.kill();
});

test('the app starting while the helper waits ends the helper (run-state.json), a second helper in the same data folder ends at once, a broken file or a missing app ends it without a connection', { skip: !windows }, async (t) => {
  const s = await session(t);
  startHelper(s);
  await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
  const first = s.helper!;
  // second helper, same folder: ends at once
  const second = spawnHelper(s, ['--company=company-9'], undefined, {});
  running.add(second);
  const code = await new Promise<number | null>((resolve) => second.once('exit', resolve));
  assert.equal(code, 0);
  assert.equal(s.relay.connections, 1, 'the second never connected');
  assert.equal(first.exitCode, null, 'the first goes on');
  // the app starts by itself: its run-state names a live process with the app's image name
  const holder = spawn(appExe(), appPrefix(), { env: { ...process.env, STUB_OUT: s.out, STUB_HOLD_MS: '20000' }, stdio: 'ignore', windowsHide: true });
  running.add(holder);
  await waitFor('the stand-in app', () => holder.pid !== undefined && s.stubLog().length === 1);
  writeFileSync(path.join(s.data, 'run-state.json'), JSON.stringify({ state: 'running', at: Date.now(), pid: holder.pid }));
  await waitFor('the first helper to end', () => s.exited(), 5_000);
  holder.kill();
  // a broken file and a missing app: nothing runs, nothing connects
  const broken = await session(t);
  writeFileSync(path.join(broken.data, 'wake.json'), '{"v":1,"relay":"ws://127.0.0.1:1/x"}');
  startHelper(broken);
  t.diagnostic(`broken file: started and ended in ${await waitFor('the helper with a broken file to end', () => broken.exited())} ms`); // the program's start is in it, so no short limit
  assert.equal(broken.exitCode(), 0);
  const noApp = await session(t);
  startHelper(noApp, ['--company=company-9'], path.join(noApp.dir, 'missing', 'Autark.exe'));
  t.diagnostic(`no app: started and ended in ${await waitFor('the helper without its app to end', () => noApp.exited())} ms`);
  assert.equal(noApp.relay.connections, 0);
  // main asks this way whether Windows lets the helper run (src/main/sleeper.ts helperRuns)
  if (!hosted) assert.equal(spawnSync(helperExe, [], { timeout: 10_000 }).status, 0, 'without arguments it ends at once');
});

// ------------------------------------------------------------------------------------------------ when the company is needed (12.1.3)
// The same cases for both real helpers. Both take the PC's real start (or sign-in) as `since`, so "before the restart" is a time years ago.
const LONG_AGO = 1_600_000_000_000;
const STARTED = ['START --company=company-9|--background NODE='];
const REST_ONLY = ['START --company=company-9|--background|--rest-only NODE='];
const put = (s: Session, name: string, value: unknown) => writeFileSync(path.join(s.data, name), JSON.stringify(value));
const workState = (open: boolean, next: number | null = null) => ({ v: 1, at: LONG_AGO, open, next });
const logOf = (s: Session) => { try { return readFileSync(path.join(s.data, 'logs', 'sleeper.log'), 'utf8'); } catch { return ''; } };
const deadPid = () => spawnSync(process.execPath, ['-e', '0']).pid;
/** The app started in the background as expected, and the helper ended with 0. */
async function checkStarts(s: Session, expected: string[]): Promise<void> {
  await waitFor('the stand-in app', () => s.stubLog().length >= expected.length, 20_000);
  await waitFor('the helper to end', () => s.exited(), 8_000);
  await sleep(300);
  assert.equal(s.exitCode(), 0);
  assert.deepEqual(s.stubLog(), expected, 'with the registered arguments and only the expected switches');
  assert.equal(existsSync(path.join(s.data, 'sleeper.json')), false, 'its mark is gone');
}

async function startedOnce(s: Session, restOnly = false): Promise<void> {
  if (restOnly) {
    // A real start dismisses either helper. Use a pid-less mark: the test process isn't the native stand-in exe.
    await waitFor('the conditional start', () => s.stubLog().length > 0);
    put(s, 'run-state.json', { state: 'running', at: Date.now() });
  }
  await checkStarts(s, restOnly ? REST_ONLY : STARTED);
}

for (const twin of ['native', 'node'] as const) {
  const skip = twin === 'native' && !windows;

  test(`needed (${twin} helper): open work starts the app at once after a restart, before any connection`, { skip }, async (t) => {
    const s = await session(t, { twin });
    put(s, 'run-state.json', { state: 'quit', by: 'system', at: LONG_AGO });
    put(s, 'work-state.json', workState(true));
    startHelper(s);
    await startedOnce(s);
    assert.equal(s.relay.connections, 0);
    assert.match(logOf(s), /Z open work: starting the app\r?\n/);
  });

  test(`needed (${twin} helper): a resting company starts for its file exchange without a scheduled task`, { skip }, async (t) => {
    const s = await session(t, { twin });
    const filesAt = Date.now() + 3_000;
    put(s, 'run-state.json', { state: 'quit', by: 'rest', at: Date.now() });
    put(s, 'work-state.json', { ...workState(false), filesAt });
    startHelper(s);
    await startedOnce(s, true);
    const launch = /^(\S+) files: starting the app/m.exec(logOf(s));
    assert.ok(launch && Date.parse(launch[1]!) >= filesAt, logOf(s));
  });

  test(`needed (${twin} helper): a due time from hours ago, missed while the PC was off, starts the app at once`, { skip }, async (t) => {
    const s = await session(t, { twin });
    const due = Date.now() - 3 * 3_600_000;
    put(s, 'run-state.json', { state: 'quit', by: 'system', at: LONG_AGO });
    put(s, 'work-state.json', workState(false, due));
    startHelper(s);
    await startedOnce(s);
    assert.ok(logOf(s).includes(`scheduled work of ${new Date(due).toISOString()}: starting the app`), logOf(s));
  });

  test(`needed (${twin} helper): next-due.json of an older version, due between a forced close and the helper's start, starts the app`, { skip }, async (t) => {
    const s = await session(t, { twin });
    put(s, 'run-state.json', { state: 'running', at: Date.now() - 90_000, pid: deadPid() });
    put(s, 'next-due.json', { at: Date.now() - 30_000 });
    startHelper(s);
    await startedOnce(s);
  });

  test(`needed (${twin} helper): it waits for a due time, says so once, and starts the app then`, { skip }, async (t) => {
    const s = await session(t, { twin });
    const due = Date.now() + 9_000;
    const iso = new Date(due).toISOString();
    put(s, 'work-state.json', workState(false, due)); // and no run state: the time must not be dropped in the moment it comes
    startHelper(s);
    await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
    assert.deepEqual(s.stubLog(), [], 'not before its time');
    await startedOnce(s);
    assert.ok(Date.now() >= due);
    assert.equal(logOf(s).split(`scheduled work of ${iso} starts the app at ${iso}`).length - 1, 1, logOf(s));
  });

  test(`needed (${twin} helper): work-state.json written while it waits starts the app`, { skip }, async (t) => {
    const s = await session(t, { twin });
    put(s, 'run-state.json', { state: 'quit', by: 'system', at: LONG_AGO });
    put(s, 'work-state.json', workState(false));
    startHelper(s);
    await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
    await sleep(500);
    assert.deepEqual(s.stubLog(), [], 'nothing to do: closed');
    put(s, 'work-state.json', workState(true));
    await startedOnce(s);
  });

  // 12.1.21: no linked PC or phone, so nobody could wake it – what is open or due still starts it
  test(`no linked device (${twin} helper): open work and a due time start the app, and it never connects to the meeting server`, { skip }, async (t) => {
    const open = await session(t, { twin, unlinked: true });
    put(open, 'run-state.json', { state: 'quit', by: 'system', at: LONG_AGO });
    put(open, 'work-state.json', workState(true));
    startHelper(open);
    await startedOnce(open);
    const later = await session(t, { twin, unlinked: true });
    put(later, 'run-state.json', { state: 'quit', by: 'person', at: LONG_AGO }); // a due time waits five minutes after the person's quit
    const due = Date.now() + 5_000;
    put(later, 'work-state.json', workState(false, due));
    startHelper(later);
    await startedOnce(later);
    // Both helpers log immediately before starting the app. A pause in this test must not hide an early start.
    const launch = /^(\S+) scheduled work of (\S+): starting the app/m.exec(logOf(later));
    assert.equal(launch?.[2], new Date(due).toISOString(), logOf(later));
    assert.ok(Date.parse(launch![1]!) >= due, logOf(later));
    assert.deepEqual([open.relay.connections, later.relay.connections], [0, 0]);
  });

  test(`not needed (${twin} helper): after the person's quit open work waits, and a wake from another device still starts the app, in the background`, { skip }, async (t) => {
    const s = await session(t, { twin });
    put(s, 'run-state.json', { state: 'quit', by: 'person', at: Date.now() - 1_000 });
    put(s, 'work-state.json', { ...workState(true), filesAt: LONG_AGO });
    startHelper(s);
    await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
    await sleep(1_500);
    assert.deepEqual(s.stubLog(), [], 'closing has to close');
    assert.equal(s.exited(), false, 'it waits on');
    s.relay.deliver((await s.relay.pair(s.phone.fp, wakeBody(s.phone))).frame);
    await startedOnce(s);
  });

  test(`by itself (${twin} helper): another PC's own wake starts a company that rests`, { skip }, async (t) => {
    const s = await session(t, { twin });
    put(s, 'run-state.json', { state: 'quit', by: 'rest', at: Date.now() - 1_000 });
    put(s, 'work-state.json', workState(false));
    startHelper(s);
    await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
    const { frame, cipher } = await s.relay.pair(s.phone.fp, byItself(s.phone));
    s.relay.deliver(frame);
    await waitFor('the answer', () => s.relay.replies.length > 0);
    assert.deepEqual(await openJson(cipher, s.relay.replies[0]!.c), { ok: true });
    await startedOnce(s, true);
  });

  test(`by itself (${twin} helper): a rest that turned into the person's quit while the helper runs is closed – another PC's own wake is told so and starts nothing, a person's wake right after it does`, { skip }, async (t) => {
    const s = await session(t, { twin });
    put(s, 'run-state.json', { state: 'quit', by: 'rest', at: Date.now() - 1_000 });
    put(s, 'work-state.json', workState(false));
    startHelper(s);
    await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
    put(s, 'run-state.json', { state: 'quit', by: 'person', at: Date.now() });
    const own = await s.relay.pair(s.phone.fp, byItself(s.phone));
    s.relay.deliver(own.frame);
    await waitFor('the answer', () => s.relay.replies.length > 0);
    assert.deepEqual(await openJson(own.cipher, s.relay.replies[0]!.c), CLOSED, 'both helpers say it in the same words');
    await sleep(500);
    assert.deepEqual(s.stubLog(), [], 'nothing started');
    assert.equal(s.exited(), false, 'the helper waits on');
    s.relay.deliver((await s.relay.pair(s.phone.fp, wakeBody(s.phone))).frame);
    await startedOnce(s);
  });

  test(`not needed (${twin} helper): a third unexpected end in a row holds the start and says until when`, { skip }, async (t) => {
    const s = await session(t, { twin });
    const last = Date.now() - 1_000;
    put(s, 'run-state.json', { state: 'running', at: last, pid: deadPid(), fails: 2 });
    put(s, 'work-state.json', workState(true));
    startHelper(s);
    await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
    await sleep(500);
    assert.deepEqual(s.stubLog(), []);
    assert.equal(s.exited(), false);
    assert.ok(logOf(s).includes(`open work starts the app at ${new Date(last + 30 * 60_000).toISOString()}`), logOf(s));
    s.helper!.kill();
  });

  test(`rested (${twin} helper): a company that stood still ends itself, and its due time starts it again`, { skip }, async (t) => {
    const s = await session(t, { twin });
    const due = Date.now() + 12_000;
    writeRunState(s.data, { state: 'running', at: Date.now() - 1_000, pid: process.pid });
    put(s, 'work-state.json', { ...workState(false, due), at: Date.now() - 500 });
    // the real quit (shutdown.ts) with its real run state and the real helper; only Electron and the runtime are played
    const h = stopHarness(s.data, { marks: new RunStateMarks(s.data), startSleeper: () => startHelper(s) });
    let clock = due - 120 * 60_000; // the watch's own clock: half an hour passes in one go
    const watch = watchRest({
      packaged: true, waker: { script: sleeperMain, helper: twin === 'native' ? helperExe : undefined, dataDir: s.data },
      holds: async () => true, wakeHelper: () => true, window: () => false, bubble: () => false, passingScreen: false, unseen: false, appImage: false, updating: () => false,
      ask: async () => ({ busy: [], next: due, mark: 'still', awake: false }),
      rest: (awake) => h.stop.rest(awake), log: () => undefined, now: () => clock, setTimer: () => 0, clearTimer: () => undefined,
    });
    let looks = 0;
    for (; readRunState(s.data)?.state === 'running' && looks < 60; clock += REST_LOOK_MS) { await watch.look(); looks++; }
    assert.equal(looks, REST_AFTER_MS / REST_LOOK_MS + 1, 'after half an hour of standing still, not before');
    await h.done;
    const rest = readRunState(s.data);
    assert.deepEqual([rest?.state, rest?.by], ['quit', 'rest']);
    if (Date.now() < due - 500) assert.deepEqual(s.stubLog(), [], 'nothing needs it yet: closed');
    await startedOnce(s);
    assert.ok(Date.now() >= due, 'not before its time');
  });

  test(`${twin} helper: a file handoff declined by Quit leaves the due timer alive even without a relay`, { skip }, async (t) => {
    const s = await session(t, { twin, unlinked: true });
    put(s, 'run-state.json', { state: 'quit', by: 'rest', at: Date.now() });
    put(s, 'work-state.json', { ...workState(false), filesAt: LONG_AGO });
    startHelper(s);
    await waitFor('the conditional start', () => s.stubLog().length > 0);
    assert.deepEqual(s.stubLog(), REST_ONLY);
    // The stub never marks itself running. The stale file slot must re-arm, not loop or disappear.
    await waitFor('a delayed file retry', () => logOf(s).includes('files starts the app at '));
    // Simulate a quit whose five-minute hold has passed.
    const due = Date.now() + 2_000;
    put(s, 'work-state.json', { ...workState(false, due), filesAt: LONG_AGO });
    put(s, 'run-state.json', { state: 'quit', by: 'person', at: Date.now() - 6 * 60_000 });
    await checkStarts(s, [...REST_ONLY, ...STARTED]);
    assert.ok(Date.now() >= due);
    assert.equal(s.relay.connections, 0);
  });

  test(`${twin} helper: a person can wake right after a declined automatic peer handoff`, { skip }, async (t) => {
    const s = await session(t, { twin });
    put(s, 'run-state.json', { state: 'quit', by: 'rest', at: Date.now() });
    put(s, 'work-state.json', workState(false));
    startHelper(s);
    await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
    s.relay.deliver((await s.relay.pair(s.phone.fp, byItself(s.phone))).frame);
    await waitFor('the conditional start', () => s.stubLog().length > 0);
    put(s, 'run-state.json', { state: 'quit', by: 'person', at: Date.now() });
    await sleep(1_500); // beyond both reply flushes (native 500 ms, Node 1 s), within the native 30 s hold
    assert.deepEqual(s.stubLog(), REST_ONLY);
    assert.equal(s.exited(), false);
    s.relay.deliver((await s.relay.pair(s.phone.fp, wakeBody(s.phone))).frame);
    await checkStarts(s, [...REST_ONLY, ...STARTED]);
  });
}

/** Whether this PC is on battery now, as Windows says it: then nothing is held awake. */
const onBattery = () => /Offline/.test(spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Add-Type -AssemblyName System.Windows.Forms; [string][System.Windows.Forms.SystemInformation]::PowerStatus.PowerLineStatus'], { encoding: 'utf8', windowsHide: true }).stdout ?? '');
/** The helper's own power requests by kind, as Windows lists them – to an administrator only, so `undefined` on a person's PC (CI is one). */
function powerRequests(): { system: boolean; display: boolean } | undefined {
  const run = spawnSync(path.join(process.env.WINDIR ?? 'C:\\Windows', 'System32', 'powercfg.exe'), ['/requests'], { encoding: 'utf8', windowsHide: true });
  if (hosted || run.status !== 0) return undefined;
  const mine = (kind: string) => new RegExp(`^${kind}:\\r?\\n((?:(?![A-Z]+:).*\\r?\\n)*)`, 'm').exec(run.stdout)?.[1]?.includes(path.join(path.basename(work), 'AutarkWakeHelper.exe')) ?? false;
  return { system: mine('SYSTEM'), display: mine('DISPLAY') };
}

test('awake (native helper): it holds the PC awake while a company rests that asked for it, lets go when the run state says anything else, and takes it again', { skip: !windows }, async (t) => {
  if (onBattery()) return t.skip('this PC is on battery');
  const s = await session(t);
  const rest = { state: 'quit', by: 'rest', at: Date.now() - 1_000, awake: true };
  const said = (line: string) => logOf(s).split(line).length - 1;
  put(s, 'run-state.json', rest);
  put(s, 'work-state.json', workState(false));
  startHelper(s);
  await waitFor('the PC held awake', () => said('keeping this PC awake') === 1);
  const held = powerRequests();
  t.diagnostic(held ? 'Windows lists the request' : 'Windows shows its list of power requests to administrators only: not checked here');
  if (held) assert.deepEqual(held, { system: true, display: false }, 'the PC stays awake, its screen may turn off');
  put(s, 'run-state.json', { state: 'quit', by: 'person', at: Date.now() }); // the rest turned into the person's quit
  await waitFor('the PC let go', () => said('this PC may sleep again') === 1, 5_000);
  if (held) assert.deepEqual(powerRequests(), { system: false, display: false });
  put(s, 'run-state.json', rest);
  await waitFor('the PC held awake again', () => said('keeping this PC awake') === 2, 5_000);
  await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
  s.relay.deliver((await s.relay.pair(s.phone.fp, wakeBody(s.phone))).frame);
  await startedOnce(s);
  assert.equal(said('this PC may sleep again'), 2, 'and it lets go when it ends');
  assert.equal(said('did not let'), 0);
});

test('awake (native helper): a rest that did not ask for it holds nothing', { skip: !windows }, async (t) => {
  const s = await session(t);
  put(s, 'run-state.json', { state: 'quit', by: 'rest', at: Date.now() - 1_000 });
  put(s, 'work-state.json', workState(false));
  startHelper(s);
  await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
  assert.ok(!/awake|sleep/.test(logOf(s)), logOf(s));
  s.helper!.kill();
});

// ------------------------------------------------------------------------------------------------ the meeting server's last address (12.1.8)
// A PC whose name lookup fails (a VPN's name server that does not answer): the names here end in .invalid, which no name server knows.
// The rest of the rule (a lookup that hangs, what is written when): test/unit/devices/relay-address.test.ts and WakeHelperTests.cs.
const HOST = 'autark-relay.invalid';
const LAST_ADDRESS = 'the name lookup of the meeting server gave nothing: connecting to its last address';
const NO_PROXY_ENV = { HTTPS_PROXY: '', https_proxy: '', ALL_PROXY: '', all_proxy: '' };
const lastAddress = (host = HOST, at = Date.now()) => ({ v: 1, host, addresses: ['127.0.0.1'], at });
const tried = (s: Session) => existsSync(path.join(s.data, 'sleeper.json')) && (s.twin === 'node' || /connection ended/.test(logOf(s)));

/** A certificate for `HOST` that nobody trusts by itself, made here (ECDSA P-256, X.509 in DER): no openssl needed. */
let certificate: Certificate | undefined;
function hostCertificate(): Certificate {
  if (certificate) return certificate;
  const der = (tag: number, ...parts: Uint8Array[]) => {
    const body = Buffer.concat(parts);
    return Buffer.concat([Buffer.from(body.length < 128 ? [tag, body.length] : [tag, 0x82, body.length >> 8, body.length & 255]), body]);
  };
  const hex = (text: string) => Buffer.from(text, 'hex');
  const ecdsaSha256 = der(0x30, hex('06082a8648ce3d040302'));
  const name = der(0x30, der(0x31, der(0x30, hex('0603550403'), der(0x0c, Buffer.from(HOST)))));
  const time = (at: number) => der(0x17, Buffer.from(`${new Date(at).toISOString().replace(/\D/g, '').slice(2, 14)}Z`));
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const altName = der(0x30, hex('0603551d11'), der(0x04, der(0x30, der(0x82, Buffer.from(HOST)))));
  const itsOwnAuthority = der(0x30, hex('0603551d13'), hex('0101ff'), der(0x04, der(0x30, hex('0101ff'))));
  const body = der(0x30, hex('a003020102'), hex('020101'), ecdsaSha256, name, der(0x30, time(Date.now() - 86_400_000), time(Date.now() + 86_400_000)), name,
    publicKey.export({ type: 'spki', format: 'der' }), der(0xa3, der(0x30, altName, itsOwnAuthority)));
  const signed = der(0x30, body, ecdsaSha256, der(0x03, hex('00'), signature('sha256', body, privateKey)));
  const cert = Buffer.from(`-----BEGIN CERTIFICATE-----\n${signed.toString('base64').replace(/.{64}/g, '$&\n')}\n-----END CERTIFICATE-----\n`);
  const file = path.join(work, 'relay-cert.pem');
  writeFileSync(file, cert);
  return (certificate = { cert, key: Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })), file });
}

for (const twin of ['native', 'node'] as const) {
  const skip = twin === 'native' && !windows;

  test(`no name lookup (${twin} helper): it connects to the server's last address, and asks there for the server by its name`, { skip }, async (t) => {
    const heard: Buffer[] = [];
    const server = net.createServer((socket) => { socket.on('error', () => undefined); socket.once('data', (data) => { heard.push(data); socket.destroy(); }); });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => server.close());
    const s = await session(t, { twin, address: `wss://${HOST}:${(server.address() as AddressInfo).port}/autark` });
    const kept = JSON.stringify(lastAddress(HOST, LONG_AGO));
    writeFileSync(path.join(s.data, 'relay-address.json'), kept);
    startHelper(s, undefined, undefined, NO_PROXY_ENV);
    await waitFor('a connection at the last address', () => heard.length > 0, 20_000);
    assert.equal(heard[0]![0], 0x16, 'TLS from the first byte');
    assert.ok(heard[0]!.includes(HOST), 'the TLS name is the host name, not the address');
    assert.equal(logOf(s).split(LAST_ADDRESS).length - 1, 1, logOf(s));
    await waitFor('a second attempt', () => heard.length > 1, 20_000);
    assert.equal(logOf(s).split(LAST_ADDRESS).length - 1, 1, 'said once');
    assert.equal(readFileSync(path.join(s.data, 'relay-address.json'), 'utf8'), kept, 'nothing is written before the server took the connection');
    s.helper!.kill();
  });

  test(`no name lookup (${twin} helper): another host's file, a broken one, none, or a server without TLS is no address`, { skip }, async (t) => {
    const cases: Array<[string, string, string | undefined]> = [
      ['another host', 'wss', JSON.stringify(lastAddress('other.invalid'))], ['broken', 'wss', JSON.stringify(lastAddress()).slice(0, 60)],
      ['none', 'wss', undefined], ['no TLS', 'ws', JSON.stringify(lastAddress())],
    ];
    for (const [what, scheme, text] of cases) {
      const relay = new FakeRelay();
      let reached = 0;
      await relay.listening;
      (relay.server as unknown as { _server: net.Server })._server.on('connection', () => { reached++; });
      const s = await session(t, { twin, relay, address: `${scheme}://${HOST}:${relay.port}/autark` });
      if (text !== undefined) writeFileSync(path.join(s.data, 'relay-address.json'), text);
      startHelper(s, undefined, undefined, NO_PROXY_ENV);
      await waitFor(`the first attempt (${what})`, () => tried(s), 20_000);
      await sleep(twin === 'node' ? 2_500 : 500);
      assert.equal(reached, 0, what);
      assert.equal(s.exited(), false, `${what}: it goes on trying`);
      assert.ok(!logOf(s).includes(LAST_ADDRESS), logOf(s));
      s.helper!.kill();
    }
  });

  test(`no name lookup (${twin} helper): a server at the last address whose certificate is not trusted is refused`, { skip }, async (t) => {
    const tls = hostCertificate();
    const relay = new FakeRelay({ tls });
    await relay.listening;
    const s = await session(t, { twin, relay, address: `wss://${HOST}:${relay.port}/autark` });
    put(s, 'relay-address.json', lastAddress());
    startHelper(s, undefined, undefined, NO_PROXY_ENV);
    await waitFor('two attempts', () => relay.reached >= 2, 20_000);
    await sleep(300);
    assert.equal(relay.connections, 0, 'no session with it');
    if (twin === 'native') assert.match(logOf(s), /connection ended: IOException: winhttp send 12175/, 'a secure failure, not a missing server');
    s.helper!.kill();
  });
}

test('no name lookup (node helper): the right certificate opens a session at the last address, its time is written again, and a wake starts the app; a certificate for another name is refused', async (t) => {
  const tls = hostCertificate();
  const trusted = { ...NO_PROXY_ENV, NODE_EXTRA_CA_CERTS: tls.file };
  const relay = new FakeRelay({ tls });
  await relay.listening;
  const s = await session(t, { twin: 'node', relay, address: `wss://${HOST}:${relay.port}/autark` });
  put(s, 'relay-address.json', lastAddress(HOST, LONG_AGO));
  startHelper(s, undefined, undefined, trusted);
  await waitFor('the helper at the meeting server', () => relay.hello?.signedOk === true, 20_000);
  const kept = () => JSON.parse(readFileSync(path.join(s.data, 'relay-address.json'), 'utf8')) as { v: number; host: string; addresses: string[]; at: number };
  await waitFor('the address written again', () => kept().at !== LONG_AGO);
  assert.deepEqual({ ...kept(), at: 0 }, { v: 1, host: HOST, addresses: ['127.0.0.1'], at: 0 });
  relay.deliver((await relay.pair(s.phone.fp, wakeBody(s.phone))).frame);
  await startedOnce(s);
  // the same server, asked for by another name that has the same address
  const before = relay.reached;
  const other = await session(t, { twin: 'node', relay, address: `wss://other.invalid:${relay.port}/autark` });
  put(other, 'relay-address.json', lastAddress('other.invalid'));
  startHelper(other, undefined, undefined, trusted);
  await waitFor('two attempts', () => relay.reached >= before + 2, 20_000);
  await sleep(300);
  assert.equal(relay.connections, 1, 'only the first session');
  other.helper!.kill();
});

test('Windows Node helper: a single failed read of open work is retried without a file change', { skip: process.platform !== 'win32' }, async (t) => {
  const s = await session(t, { twin: 'node', unlinked: true });
  put(s, 'run-state.json', { state: 'quit', by: 'system', at: LONG_AGO });
  put(s, 'work-state.json', workState(true));
  // Only in the helper: fail its first read, record that outside the watched folder and shorten its minute timer.
  const fault = path.join(s.dir, 'fault.mjs');
  writeFileSync(fault, `import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import path from 'node:path';
delete process.env.NODE_OPTIONS;
const read = fs.readFileSync;
fs.readFileSync = (file, ...args) => {
  if (typeof file === 'string' && path.basename(file) === 'work-state.json') {
    fs.readFileSync = read;
    syncBuiltinESMExports();
    fs.writeFileSync(process.env.STUB_OUT + '.miss', '');
    throw new Error('temporarily unreadable');
  }
  return read(file, ...args);
};
syncBuiltinESMExports();
const timer = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => timer(fn, ms === ${DUE_TICK_MS} ? 250 : ms, ...args);
`);
  startHelper(s, undefined, undefined, { NODE_OPTIONS: `--import=${pathToFileURL(fault).href}` });
  await startedOnce(s);
  assert.ok(existsSync(`${s.out}.miss`), 'the helper missed the first read');
  assert.equal(s.relay.connections, 0);
});

test('no linked device, nothing planned: the native helper stays small and sees what comes, the app starting and the company going; the Node helper ends by itself where no broker starts the next one', async (t) => {
  if (windows) {
    const probe = { AUTARK_WAKE_PROBE_MS: '500' };
    const stays = await session(t, { unlinked: true });
    put(stays, 'work-state.json', workState(false));
    startHelper(stays, undefined, undefined, probe);
    await waitFor('its mark', () => existsSync(path.join(stays.data, 'sleeper.json')), 20_000);
    await sleep(2_000);
    assert.equal(stays.exited(), false, 'it waits on');
    put(stays, 'work-state.json', workState(false, Date.now() - 1_000));
    put(stays, 'run-state.json', { state: 'quit', by: 'system', at: LONG_AGO });
    await startedOnce(stays);
    const goes = await session(t, { unlinked: true });
    startHelper(goes, undefined, undefined, probe);
    await waitFor('its mark', () => existsSync(path.join(goes.data, 'sleeper.json')), 20_000);
    writeFileSync(path.join(goes.data, 'company-removed.json'), '{}');
    await waitFor('the helper of a removed company to end', () => goes.exited(), 8_000);
    assert.equal(goes.exitCode(), 0);
    assert.deepEqual([goes.stubLog(), stays.relay.connections, goes.relay.connections], [[], 0, 0]);
  }
  const ends = await session(t, { twin: 'node', unlinked: true });
  put(ends, 'work-state.json', workState(false));
  startHelper(ends);
  await waitFor('its mark', () => existsSync(path.join(ends.data, 'sleeper.json')), 20_000);
  await sleep(5_000);
  assert.equal(ends.exited(), false, 'a state written late still counts');
  if (process.platform === 'win32') {
    await sleep(20_000);
    assert.equal(ends.exited(), false, 'Windows: it waits on, as the broker would start one after the other, each later than the last');
    put(ends, 'run-state.json', { state: 'quit', by: 'system', at: LONG_AGO });
    put(ends, 'work-state.json', workState(true));
    await startedOnce(ends);
    return;
  }
  await waitFor('the Node helper to end', () => ends.exited(), 30_000);
  assert.equal(ends.exitCode(), 0);
  assert.equal(existsSync(path.join(ends.data, 'sleeper.json')), false, 'its mark is gone');
  assert.deepEqual([ends.stubLog(), ends.relay.connections], [[], 0]);
});

test('while the app runs its own open work starts no second app: the Node helper ends at once too', async (t) => {
  const s = await session(t, { twin: 'node' });
  put(s, 'run-state.json', { state: 'running', at: Date.now(), pid: process.pid });
  put(s, 'work-state.json', workState(true));
  startHelper(s);
  await waitFor('the helper to end', () => s.exited(), 15_000);
  assert.equal(s.exitCode(), 0);
  assert.equal(s.relay.connections, 0);
  assert.deepEqual(s.stubLog(), []);
});

test('the connection: it answers pings, reconnects after a drop with a new box key, ends when the server hands its key over (4009), and refuses a frame over 70 KB', { skip: !windows }, async (t) => {
  const s = await session(t);
  startHelper(s);
  await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
  s.relay.socket!.ping();
  await waitFor('a pong', () => s.relay.pongs > 0, 3_000);
  const firstBox = s.relay.hello!.box;
  s.relay.socket!.terminate();
  await waitFor('a new connection', () => s.relay.connections === 2 && s.relay.hello !== undefined, 8_000);
  assert.notEqual(s.relay.hello!.box, firstBox, 'a new session has a new box key');
  assert.equal(s.relay.hello!.signedOk, true);
  s.relay.socket!.send('x'.repeat(80 * 1024));
  await waitFor('a third connection after the oversized frame', () => s.relay.connections === 3 && s.relay.hello !== undefined, 8_000);
  assert.equal(s.exited(), false);
  s.relay.socket!.close(4009);
  await waitFor('the helper to end', () => s.exited(), 5_000);
  assert.equal(s.exitCode(), 0);
  assert.equal(s.stubLog().length, 0, 'it never started the app');
});

// The server's own pings never reach the helper's reader (winhttp.dll answers them), so they cannot keep the 90 s watchdog quiet; the
// helper asks something the server answers every 60 s instead. Times shortened by the helper's two switches (a tenth of the real ones, and less).
const SHORT = { AUTARK_WAKE_WATCHDOG_MS: '2000', AUTARK_WAKE_PROBE_MS: '700' };

test('idle: a server that only pings (like the real one) does not make the helper reconnect – its own keep-alive is answered; the same box key still takes a wake after more than two watchdog intervals', { skip: !windows }, async (t) => {
  const s = await session(t, { relay: new FakeRelay({ pingMs: 300, answerFind: true }) });
  startHelper(s, ['--company=company-9'], undefined, SHORT);
  await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
  const box = s.relay.hello!.box;
  const idleFrom = Date.now();
  await sleep(5_500); // 2.75 watchdog intervals
  t.diagnostic(`idle ${Date.now() - idleFrom} ms: ${s.relay.connections} connection(s), ${s.relay.finds.length} keep-alive finds, closes [${s.relay.closes.join(',')}]`);
  assert.equal(s.relay.connections, 1, 'one connection, no reconnect');
  assert.deepEqual(s.relay.closes, []);
  assert.ok(s.relay.finds.length >= 5, `its own keep-alive was sent (${s.relay.finds.length})`);
  const own = remoteIdOf(s.relay.hello!.fp);
  for (const frame of s.relay.finds) { assert.equal(frame.id, own, 'it asks for its own Remote ID: the server never lists the asker, so nothing is leaked'); assert.ok(Number.isInteger(frame.ref) && (frame.ref as number) >= 0); }
  assert.equal(new Set(s.relay.finds.map((frame) => frame.ref)).size, s.relay.finds.length, 'a new ref each time');
  assert.equal(s.relay.hello!.box, box, 'the box key of the session did not change');
  assert.equal(s.exited(), false);
  // a wake sealed to the box key found at the start still opens
  const real = await s.relay.pair(s.phone.fp, wakeBody(s.phone));
  s.relay.deliver(real.frame);
  await waitFor('the stand-in app', () => s.stubLog().length > 0);
  assert.deepEqual(s.stubLog(), ['START --company=company-9|--background NODE=']);
  await waitFor('the answer', () => s.relay.replies.length > 0);
  assert.deepEqual(await openJson(real.cipher, s.relay.replies[0]!.c), { ok: true });
  await waitFor('the helper to end', () => s.exited(), 5_000);
  assert.equal(s.exitCode(), 0);
  assert.doesNotMatch(readFileSync(path.join(s.data, 'logs', 'sleeper.log'), 'utf8'), /connection ended/);
});

test('idle: a server that only pings and answers nothing is still dropped at the watchdog interval (a half-dead connection is found), and the helper comes back', { skip: !windows }, async (t) => {
  const s = await session(t, { relay: new FakeRelay({ pingMs: 300, answerFind: false }) });
  startHelper(s, ['--company=company-9'], undefined, SHORT);
  await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
  const first = s.relay.hello!.box;
  await waitFor('the watchdog and a second connection', () => s.relay.connections >= 2 && s.relay.hello !== undefined, 15_000);
  assert.notEqual(s.relay.hello!.box, first, 'a new session has a new box key');
  assert.ok(s.relay.finds.length >= 1, 'it asked first');
  assert.match(readFileSync(path.join(s.data, 'logs', 'sleeper.log'), 'utf8'), /connection ended: IOException: ended/);
  assert.equal(s.exited(), false);
  s.helper!.kill();
});

// 21.12.2026: helpers that outlived "Remove company" brought the company's folder back (logs\sleeper.log only), and the list showed
// it again as "Unnamed company". A helper whose company is gone ends with 0 and never makes its data folder again.
test('a removed company: the wake file deleted or the removal mark written while the helper waits ends it with 0, without starting the app', { skip: !windows }, async (t) => {
  const deleted = await session(t);
  startHelper(deleted);
  await waitFor('the helper at the meeting server', () => deleted.relay.hello !== undefined);
  rmSync(path.join(deleted.data, 'wake.json'));
  await waitFor('the helper to end after its wake file went', () => deleted.exited(), 5_000);
  assert.equal(deleted.exitCode(), 0);
  assert.equal(existsSync(path.join(deleted.data, 'sleeper.json')), false, 'its mark is gone');
  const marked = await session(t);
  startHelper(marked);
  await waitFor('the second helper at the meeting server', () => marked.relay.hello !== undefined);
  writeFileSync(path.join(marked.data, 'company-removed.json'), JSON.stringify({ id: 'company-9', at: Date.now() }));
  await waitFor('the helper to end after the removal mark', () => marked.exited(), 5_000);
  assert.equal(marked.exitCode(), 0);
  assert.equal(deleted.relay.connections + marked.relay.connections, 2, 'no reconnect');
  assert.deepEqual([...deleted.stubLog(), ...marked.stubLog()], [], 'the app never started');
  // a start for a company already marked removed ends at once, before any connection
  const late = await session(t);
  writeFileSync(path.join(late.data, 'company-removed.json'), '{}');
  startHelper(late);
  t.diagnostic(`removed: started and ended in ${await waitFor('the helper of a removed company to end', () => late.exited())} ms`); // the program's start is in it, so no short limit
  assert.equal(late.exitCode(), 0);
  assert.equal(late.relay.connections, 0);
});

test('a removed company: its data folder moved away (like the recycle bin does) while the helper waits ends it with 0, and the folder is not made again', { skip: !windows }, async (t) => {
  const s = await session(t);
  startHelper(s, ['--company=company-9'], undefined, SHORT);
  await waitFor('the helper at the meeting server', () => s.relay.hello !== undefined);
  const binned = `${s.data}-binned`;
  await moveAway(s.data, binned);
  s.relay.socket!.terminate(); // a dropped connection: the old helper logged it and so made <data>\logs again
  await waitFor('the helper to end', () => s.exited(), 8_000);
  assert.equal(s.exitCode(), 0);
  await sleep(1_000);
  assert.equal(existsSync(s.data), false, 'the data folder stays gone');
  assert.equal(s.relay.connections, 1, 'no reconnect for a company that is gone');
  assert.deepEqual(s.stubLog(), [], 'the app never started');
});

// ------------------------------------------------------------------------------------------------ the real meeting server
// WAKE_HELPER_RELAY=wss://…/autark: the helper registers a throwaway key at the REAL meeting server (TLS included) and is woken by this
// repository's own RelayClient – the sending side of the Wake button (runtime/devices/wake.ts sendWake). Not part of `npm test`: the
// meeting server is a public service (Render, cold start up to a minute); run by hand or by .github/workflows/wake-helper-memory.yml.
const realRelay = process.env.WAKE_HELPER_RELAY;

async function senderOf(s: Session, url: string): Promise<{ client: RelayClient; entry: () => Promise<{ fp: string; pub: string; box: string } | undefined>; fp: string }> {
  const noop = () => undefined;
  const log = { info: noop, warn: noop, error: noop, debug: noop, child: () => log } as never;
  let client: RelayClient | undefined;
  const up = new Promise<void>((resolve) => {
    client = new RelayClient({
      identity: { publicKey: Buffer.from(s.phone.pub, 'base64url'), sign: (data) => Buffer.from(signEd25519(s.phone.privateKey, data)) },
      log,
      events: { changed: () => { if (client?.state().status === 'connected') resolve(); }, presence: noop, incoming: noop, pair: async () => ({ ok: false }) },
    });
  });
  client!.configure(url);
  await Promise.race([up, sleep(90_000).then(() => assert.fail('no connection to the meeting server in 90 s'))]);
  const helperPub = (JSON.parse(readFileSync(path.join(s.data, 'wake.json'), 'utf8')) as { key: { pub: string } }).key.pub;
  const fp = wakeFpOf(helperPub);
  const entry = async () => (await client!.find(remoteIdOf(fp))).find((found) => found.fp === fp && found.pub === helperPub);
  return { client: client!, entry, fp };
}

async function findHelper(entry: () => Promise<{ fp: string; pub: string; box: string } | undefined>, differentFrom?: string) {
  const started = Date.now();
  for (;;) {
    const found = await entry().catch(() => undefined);
    if (found && found.box !== differentFrom) return found;
    if (Date.now() - started > 90_000) assert.fail('the helper never showed up at the meeting server');
    await sleep(500);
  }
}

const refused = async (promise: Promise<unknown>) => { try { await promise; } catch { return true; } return false; };

test('through the real meeting server: a real wake starts the app (smuggled parameters ignored); unsigned, wrongly signed, stale and replayed wakes start nothing and get no answer', { skip: !windows || !realRelay, timeout: 600_000 }, async (t) => {
  const s = await session(t);
  const wake = JSON.parse(readFileSync(path.join(s.data, 'wake.json'), 'utf8')) as Record<string, unknown>;
  writeFileSync(path.join(s.data, 'wake.json'), JSON.stringify({ ...wake, relay: realRelay }));
  const { client, entry, fp } = await senderOf(s, realRelay!);
  t.after(() => client.stop());
  const sign = (data: Uint8Array) => signEd25519(s.phone.privateKey, data);
  startHelper(s);
  const first = await findHelper(entry);
  t.diagnostic(`the helper waits at the real meeting server (${hosted ? 'hosted' : 'exe'})`);
  if (realRelay!.startsWith('wss:')) { // 12.1.8: the address it reached is kept for a day without a name lookup
    const kept = JSON.parse(readFileSync(path.join(s.data, 'relay-address.json'), 'utf8')) as { v: number; host: string; addresses: string[]; at: number };
    assert.deepEqual([kept.v, kept.host], [1, new URL(realRelay!).hostname]);
    assert.ok(kept.addresses.length > 0 && kept.addresses.every((address) => net.isIP(address) > 0), kept.addresses.join(' '));
    assert.ok(Math.abs(Date.now() - kept.at) < 120_000);
    t.diagnostic(`kept ${kept.addresses.length} address(es) of it`);
  }
  // not real wakes: no signature / another key's signature / two minutes old
  const now = Date.now();
  const stranger = newKey();
  const fakes: unknown[] = [
    { op: 'wake', at: now, nonce: b64url(randomBytes(18)) },
    signWake((data) => signEd25519(stranger.privateKey, data), fp, first.box, now, b64url(randomBytes(18))),
    signWake(sign, fp, first.box, now - 120_000, b64url(randomBytes(18))),
  ];
  for (const body of fakes) assert.equal(await refused(client.request(fp, first.box, body, { timeoutMs: 3_000 })), true, 'no answer');
  assert.deepEqual(s.stubLog(), [], 'nothing started');
  assert.equal(s.exited(), false, 'the helper goes on waiting');
  // a real wake with smuggled parameters: the registered app starts, with the registered arguments and --background only
  const real = { ...signWake(sign, fp, first.box, Date.now(), b64url(randomBytes(18))), exe: 'C:\\Windows\\System32\\cmd.exe', args: ['/c', 'calc'], cmd: 'calc.exe', company: 'company-1' };
  const sentAt = Date.now();
  const reply = await client.request(fp, first.box, real, { timeoutMs: 20_000 });
  assert.deepEqual(reply, { ok: true });
  await waitFor('the stand-in app', () => s.stubLog().length > 0);
  t.diagnostic(`real wake: answered and app started ${Date.now() - sentAt} ms after sending`);
  assert.deepEqual(s.stubLog(), ['START --company=company-9|--background NODE=']);
  await waitFor('the helper to end', () => s.exited(), 10_000);
  assert.equal(s.exitCode(), 0);
  // replay: the same signed wake against the next session of the helper (new box key) does nothing; a fresh one still works
  startHelper(s);
  const second = await findHelper(entry, first.box);
  assert.equal(await refused(client.request(fp, second.box, real, { timeoutMs: 3_000 })), true, 'a replay gets no answer');
  assert.equal(s.stubLog().length, 1, 'still the one start');
  assert.deepEqual(await client.request(fp, second.box, signWake(sign, fp, second.box, Date.now(), b64url(randomBytes(18))), { timeoutMs: 20_000 }), { ok: true });
  await waitFor('the second start', () => s.stubLog().length === 2);
  await waitFor('the second helper to end', () => s.exited(), 10_000);
});
