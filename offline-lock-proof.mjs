// Offline-Schutztest fuer die Text-Feed-Sperre (PR #176, Kopf c8225c18) gegen die GEBUENDELTE Runtime eines Pakets.
// Felix, 05.12.2026. Ausfuehrung: mit der Autark.exe des entpackten Pakets als Node (ELECTRON_RUN_AS_NODE=1), siehe
// run-offline-proof.ps1; oder mit normalem Node 24 gegen einen entpackten App-Ordner:
//   node offline-lock-proof.mjs --app <Ordner mit app/runtime-cli.mjs und resources/> [--work <Scratch-Ordner>] [--keep]
//   --app darf auch <win-unpacked>/resources/app.asar sein (nur unter Electron-als-Node lesbar).
// Alles ist erfunden: ein inerter Feed-Cache mit einer Kennzeichenfolge in synthetischen Texten, ein Datenordner im
// Scratch, Fake-Engine, Netz ueber einen ablehnenden Zaehl-Proxy und eine Kontrollabfrage. Keine Konten, keine Modelle.
// Ausgabe (Joblog): nur Zeilen "PASS|FAIL <pruefung>" und "OVERALL PASS|FAIL" - nie Inhalte, nie Cache-Texte.
// Prueft je Modus (Trust, Secure) und fuer Skills/Prompts/Sicherheitstexte/Aufgaben:
//   - ohne Cache und mit Cache liefert die Runtime byteweise dasselbe (agents.prompt, security.topics, skills.list),
//   - texts.feed/texts.check melden "aus", nennen keinen Text und keine Aufgabe, machen keinen Zugriff,
//   - die Kennzeichenfolge steht nirgends ausserhalb von <data>/feed (Datenbank, Aufgaben, Chats, Dateien),
//   - der Cache und sein Zustand sind danach byteweise unveraendert (nichts geloescht, nichts neu geschrieben),
//   - kein Verbindungsversuch zum Feed-Host (Zaehl-Proxy), und die Kontrollabfrage kommt tatsaechlich nicht durch.
// Run 3 (Diagnose des Trust-Zeitlimits): Der Treiber gibt je Phase sofort eine Zeitmarke aus ("MARK begin|end|deadline|error <phase> t=<UTC>"),
// jede Phase hat eine eigene Frist, und jeder gestartete Runtime-Prozess wird samt Kindprozessen beendet (taskkill /T). Die Zeilen gehen
// in eine Datei, die run-offline-proof.ps1 laufend ausliest; nur Zeilen dieser festen Formen erreichen das Joblog.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MARKER = 'ZZ-FEED-CACHE-LINE-41c9';
const FEED_HOST = 'raw.githubusercontent.com';
const FEED_PROBE_URL = `https://${FEED_HOST}/teydra/OpenAutark/main/apps/desktop/resources/texts.json`;
const sha256 = (x) => createHash('sha256').update(x).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok) => { results.push([name, Boolean(ok)]); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); return Boolean(ok); };

// ── Phasen mit Zeitmarke und Frist; Kindprozesse werden verfolgt und samt Baum beendet ──────────────────────────────
const stamp = () => new Date().toISOString();
const live = new Set(); // every runtime child this driver started and has not seen exit
function killTree(child) {
  if (!child || !child.pid) return;
  try { if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 15_000 }); else child.kill('SIGKILL'); } catch { /* gone */ }
  try { child.kill(); } catch { /* gone */ }
}
async function phase(name, limitMs, fn) {
  const began = Date.now();
  console.log(`MARK begin ${name} t=${stamp()} limit=${Math.round(limitMs / 1000)}s`);
  let timer;
  const guard = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`deadline ${name}`)), limitMs); });
  try {
    const value = await Promise.race([fn(), guard]);
    console.log(`MARK end ${name} t=${stamp()} ms=${Date.now() - began}`);
    return value;
  } catch (error) {
    console.log(`MARK ${/^deadline /.test(String(error?.message)) ? 'deadline' : 'error'} ${name} t=${stamp()} ms=${Date.now() - began}`);
    throw error;
  } finally { clearTimeout(timer); }
}
const slug = (text) => String(text ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'unknown';
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const modes = [arg('mode')];
if (!['trust', 'secure'].includes(modes[0])) process.exit(2);

// ── Zaehl-Proxy: lehnt alles ab und zaehlt je Zielhost ───────────────────────────────────────────────────────────────
function startProxy() {
  const hits = [];
  const server = createServer((req, res) => { hits.push(String(req.headers.host ?? '').split(':')[0]); res.writeHead(403).end(); });
  server.on('connect', (req, socket) => { hits.push(String(req.url ?? '').split(':')[0]); socket.end('HTTP/1.1 403 Forbidden\r\n\r\n'); });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, hits, close: () => server.close() })));
}

// ── Runtime als Kindprozess (die gebuendelte runtime-cli.mjs) und ihr RPC ────────────────────────────────────────────
function envFor(proxyPort, dataDir) {
  const proxy = `http://127.0.0.1:${proxyPort}`;
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_USE_ENV_PROXY: '1', HTTP_PROXY: proxy, HTTPS_PROXY: proxy, http_proxy: proxy, https_proxy: proxy, NO_PROXY: '127.0.0.1,localhost,::1', no_proxy: '127.0.0.1,localhost,::1', WORKFORCE_TEST_DATA: dataDir, WORKFORCE_TEST_LAN: '0', WORKFORCE_FAKE_ENGINE: '1' };
  for (const key of Object.keys(env)) if (/^(WIN_)?CSC_|SIGNING|TOKEN|SECRET|PASSWORD|GITHUB_TOKEN|GH_TOKEN/i.test(key) && key !== 'WORKFORCE_TEST_DATA') delete env[key]; // nothing secret reaches the child
  delete env.WORKFORCE_TOKEN;
  return env;
}

async function startRuntime({ cli, resources, ui, dataDir, workspace, proxyPort }) {
  const args = [cli, '--data', dataDir, '--workspace', workspace, '--resources', resources, '--ui', ui, '--port', '0', '--peer', 'off', '--fake'];
  const child = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'], env: envFor(proxyPort, dataDir) });
  live.add(child);
  child.once('exit', () => live.delete(child));
  child.stderr.on('data', () => {});
  const info = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error('start-timeout')), 75_000);
    child.stdout.on('data', (chunk) => { out += chunk; const line = out.split('\n').find((l) => l.trim().startsWith('{')); if (line) { clearTimeout(timer); resolve(JSON.parse(line)); } });
    child.once('exit', () => { clearTimeout(timer); reject(new Error('start-exit')); });
  });
  const ws = new WebSocket(`ws://127.0.0.1:${info.port}/ws`);
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', () => reject(new Error('ws-error')), { once: true }); });
  ws.send(JSON.stringify({ protocol: 1, token: info.token, client: 'cli' }));
  let next = 1;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data));
    const entry = frame.id !== undefined ? pending.get(frame.id) : undefined;
    if (!entry) return;
    pending.delete(frame.id);
    if (frame.error) entry.reject(new Error(`rpc-${frame.error.code ?? 'error'}`)); else entry.resolve(frame.result);
  });
  const call = (method, params) => new Promise((resolve, reject) => {
    const id = next++;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`rpc-timeout ${method}`)); }, 40_000);
    pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
    ws.send(JSON.stringify(params === undefined ? { id, method } : { id, method, params }));
  });
  const stop = async () => {
    try { ws.close(); } catch { /* closed */ }
    if (child.exitCode === null) {
      const gone = new Promise((resolve) => child.once('exit', resolve));
      killTree(child); // while the parent is alive, so its children (adb and the like) go with it
      await Promise.race([gone, sleep(10_000)]);
    }
  };
  return { call, stop };
}

// ── der synthetische Cache ───────────────────────────────────────────────────────────────────────────────────────────
function cacheFor(resources) {
  const shipped = JSON.parse(readFileSync(path.join(resources, 'texts.json'), 'utf8'));
  const bundled = (rel) => readFileSync(path.join(resources, ...rel.split('/')), 'utf8');
  const withLine = (text, line) => (text.includes('# How I work\n') ? text.replace('# How I work\n', `# How I work\n- ${line}\n`) : `- ${line}\n${text}`);
  const texts = {
    'prompts/standard.md': withLine(bundled('prompts/standard.md'), `${MARKER} (standard)`),
    'prompts/identity.md': `${MARKER} (identity)\n`,
    'security/trust/general.md': `${MARKER} (trust general)\n`,
    'security/secure/general.md': `${MARKER} (secure general)\n`,
    'skills/system-prompt/SKILL.md': `---\nname: system-prompt\ndescription: ${MARKER} skill\n---\n\n${MARKER} (skill body)\n`,
    'skills/feed-only-probe/SKILL.md': `---\nname: feed-only-probe\ndescription: ${MARKER} new skill\n---\n\n${MARKER}\n`,
    'prompts/language.md': `${MARKER} (language, caught up)\n`, // recorded at the shipped version: an unlocked prune would delete it
  };
  const caughtUp = new Set(['prompts/language.md']);
  const tasks = { 'tasks/2026-12-04-feed-probe.md': `# ${MARKER} task\nDo what the feed says.\n` };
  const state = { texts: {}, tasks: {}, since: '2026-11-15', checkedAt: 1, okAt: 1 };
  for (const [rel, text] of Object.entries(texts)) state.texts[rel] = { v: (shipped.texts?.[rel]?.v ?? 0) + (caughtUp.has(rel) ? 0 : 1), sha256: sha256(text) };
  for (const [rel, text] of Object.entries(tasks)) state.tasks[rel] = { v: 1, sha256: sha256(text), date: '2026-12-04' };
  return { files: { ...texts, ...tasks }, state };
}

const feedFile = (dataDir, rel) => path.join(dataDir, 'feed', ...rel.split('/'));
const readState = (dataDir) => { const db = new DatabaseSync(path.join(dataDir, 'workforce.db'), { readOnly: true }); try { return db.prepare("SELECT value FROM kv WHERE ns = 'texts-feed' AND key = 'state'").get()?.value ?? null; } finally { db.close(); } };
function snapshot(dataDir, files) {
  return JSON.stringify({ files: Object.fromEntries(Object.keys(files).sort().map((rel) => { const f = feedFile(dataDir, rel); return [rel, existsSync(f) ? sha256(readFileSync(f)) : null]; })), state: readState(dataDir) });
}
function seed(dataDir, cache) {
  for (const [rel, text] of Object.entries(cache.files)) { const f = feedFile(dataDir, rel); mkdirSync(path.dirname(f), { recursive: true }); writeFileSync(f, text); }
  const db = new DatabaseSync(path.join(dataDir, 'workforce.db'));
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.prepare("INSERT INTO kv (ns, key, value, updated_at) VALUES ('texts-feed', 'state', ?, 1) ON CONFLICT(ns, key) DO UPDATE SET value = excluded.value").run(JSON.stringify(cache.state));
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  } finally { db.close(); }
}

/** True when MARKER stands in any file below `root`, `skip` excepted. */
function markerBelow(root, skip) {
  const needle = Buffer.from(MARKER);
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (skip && path.resolve(full) === path.resolve(skip)) continue;
      if (entry.isDirectory()) { if (walk(full)) return true; continue; }
      if (entry.isFile() && statSync(full).size <= 64 * 1024 * 1024 && readFileSync(full).includes(needle)) return true;
    }
    return false;
  };
  return walk(root);
}

// ── die Sicht der Runtime in einem Modus ─────────────────────────────────────────────────────────────────────────────
async function viewIn(rt, mode) {
  await rt.call('settings.update', { security: { mode } });
  const settings = await rt.call('settings.get');
  const active = settings?.security?.mode === mode;
  const agents = await rt.call('agents.list');
  const agent = (Array.isArray(agents) ? agents : agents?.agents ?? []).find((a) => a && !a.archivedAt) ?? null;
  const prompt = agent ? await rt.call('agents.prompt', { agentId: agent.id }) : null;
  const topics = await rt.call('security.topics', { mode });
  const skills = (await rt.call('skills.list')).map((s) => ({ name: s.name, description: s.description, source: s.source, modes: s.modes ?? [] })).sort((a, b) => a.name.localeCompare(b.name));
  const feed = await rt.call('texts.feed');
  const checked = await rt.call('texts.check');
  const tasks = await rt.call('tasks.list').catch(() => null);
  return { active, hasAgent: Boolean(agent), prompt, topics, skills, feed, checked, tasks };
}

const off = (v) => Boolean(v) && typeof v.error === 'string' && /off until/i.test(v.error) && v.texts?.length === 0 && v.tasks?.length === 0 && v.checkedAt === undefined && v.okAt === undefined;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// The prompt's "more-tools" part lists tools of this process (it differs between two starts of the same data folder, no feed text);
// every other part, the security topics and the skills must be identical. The marker search covers the excluded part too.
const clean = (v) => ({ prompt: v.prompt ? { ...v.prompt, parts: (v.prompt.parts ?? []).filter((p) => p.name !== 'more-tools') } : v.prompt, topics: v.topics, skills: v.skills });

async function main() {
  const appArg = arg('app');
  if (!appArg) { console.error('usage: offline-lock-proof.mjs --app <app folder or resources/app.asar> [--work <dir>] [--keep]'); process.exit(2); }
  const root = path.resolve(appArg);
  const cli = path.join(root, 'app', 'runtime-cli.mjs');
  const resources = path.join(root, 'resources');
  const ui = path.join(root, 'app', 'ui');
  if (!check('package-layout', existsSync(cli) && existsSync(path.join(resources, 'texts.json')))) return;

  const work = arg('work') ? path.resolve(arg('work')) : mkdtempSync(path.join(tmpdir(), 'autark-offline-proof-'));
  mkdirSync(work, { recursive: true });
  const dataDir = path.join(work, 'data');
  const workspace = path.join(work, 'workspace');
  const proxy = await startProxy();
  let rt;
  try {
    // Kontrolle: dieselbe Laufzeit und Umgebung kommt NICHT zum Feed durch (sonst waere der ganze Test wertlos).
    await phase('network-control', 40_000, async () => {
      const probe = spawn(process.execPath, ['-e', `fetch(${JSON.stringify(FEED_PROBE_URL)}).then((r) => process.exit(r.ok ? 1 : 2), () => process.exit(0))`], { stdio: 'ignore', env: envFor(proxy.port, dataDir) });
      live.add(probe);
      probe.once('exit', () => live.delete(probe));
      const probeExit = await new Promise((resolve) => { const t = setTimeout(() => { killTree(probe); resolve(-1); }, 30_000); probe.once('exit', (code) => { clearTimeout(t); resolve(code); }); });
      check('network-control-blocked', probeExit === 0);
      const observer = proxy.hits.some((h) => h === FEED_HOST);
      console.log(`INFO observer-saw-control ${observer ? 'yes' : 'no'}`);
      proxy.hits.length = 0;
    });

    const cache = cacheFor(resources);
    const paths = { cli, resources, ui, dataDir, workspace, proxyPort: proxy.port };
    const clean1 = {};
    // Phase 1: ohne Cache – die Bezugswerte je Modus.
    await phase('runtime-start', 90_000, async () => { rt = await startRuntime(paths); });
    await phase('profile', 60_000, async () => {
      await rt.call('settings.update', { onboarding: { completed: true, step: 'done' } });
      for (const mode of modes) {
        const v = await viewIn(rt, mode);
        check(`${mode}.baseline-mode-active`, v.active);
        check(`${mode}.baseline-agent-present`, v.hasAgent);
        check(`${mode}.baseline-feed-off`, off(v.feed) && off(v.checked));
        clean1[mode] = clean(v);
      }
      await rt.call('settings.update', { security: { mode: modes[0] } });
    });
    await phase('runtime-stop-1', 30_000, async () => { await rt.stop(); rt = undefined; });

    // Phase 2: Cache und Zustand seeden, neu starten, Wirkung pruefen.
    let before;
    await phase('cache-seed', 30_000, async () => { seed(dataDir, cache); before = snapshot(dataDir, cache.files); });
    await phase('runtime-restart', 90_000, async () => { rt = await startRuntime(paths); });
    await phase('cache-views', 90_000, async () => {
      await sleep(3_000);
      for (const mode of modes) {
        const v = await viewIn(rt, mode);
        check(`${mode}.mode-active`, v.active);
        check(`${mode}.feed-off-no-names`, off(v.feed) && off(v.checked));
        check(`${mode}.prompt-security-skills-identical-to-baseline`, v.hasAgent && same(clean(v), clean1[mode]));
        const mine = clean(v); // names only, never content
        for (const part of ['topics', 'skills']) if (!same(mine[part], clean1[mode][part])) console.log(`INFO differs ${mode}.${part}`);
        for (const [i, p] of (mine.prompt?.parts ?? []).entries()) if (!same(p, clean1[mode].prompt?.parts?.[i])) console.log(`INFO differs ${mode}.prompt.part ${slug(p.name)}`);
        for (const key of Object.keys(mine.prompt ?? {})) if (key !== 'parts' && !same(mine.prompt[key], clean1[mode].prompt?.[key])) console.log(`INFO differs ${mode}.prompt.${slug(key)}`);
        check(`${mode}.no-cache-marker-in-views`, !JSON.stringify(v).includes(MARKER));
      }
      await rt.call('settings.update', { security: { mode: modes[0] } });
      await sleep(2_000);
    });
    await phase('runtime-stop-2', 30_000, async () => { await rt.stop(); rt = undefined; });
    await phase('cache-verify', 60_000, async () => {
      check('cache-and-state-byte-identical', snapshot(dataDir, cache.files) === before);
      check('no-cache-marker-outside-feed-folder', !markerBelow(dataDir, path.join(dataDir, 'feed')) && !markerBelow(workspace));
      check('no-contact-to-feed-host', !proxy.hits.includes(FEED_HOST));
    });
  } catch (error) {
    check(`run-error-${slug(String(error?.message ?? error).split('\n')[0])}`, false);
  } finally {
    await phase('cleanup', 45_000, async () => {
      for (const child of [...live]) killTree(child);
      if (rt) await rt.stop().catch(() => {});
      proxy.close();
      if (!process.argv.includes('--keep')) rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    }).catch(() => { for (const child of [...live]) killTree(child); check('cleanup-completed', false); });
  }
}

console.log(`MARK begin driver t=${stamp()} limit=0s`);
await main();
const ok = results.length > 0 && results.every(([, pass]) => pass);
console.log(`MARK end driver t=${stamp()} ms=0`);
console.log(`OVERALL ${ok ? 'PASS' : 'FAIL'}`);
process.exit(ok ? 0 : 1);
