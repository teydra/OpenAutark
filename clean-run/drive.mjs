// Runs the automatic cleanup in a really running headless Autark: a test company with 60 days of work, then real rounds,
// each started by the end of a real turn, and after every round a check that does not ask the product's own rules.
//   node drive.mjs --old <apps/desktop of the build before> --new <apps/desktop of the build under test> --work <empty folder> --out <folder> [--small | --big [--trial]]
// No account, no key, no network: the runtime's own fake engine answers. The clock of the runtime is moved by clock.cjs.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';

const arg = (name) => { const at = process.argv.indexOf(`--${name}`); return at < 0 ? undefined : process.argv[at + 1]; };
const HERE = path.dirname(fileURLToPath(import.meta.url));
const OLD = path.resolve(arg('old')); const NEW = path.resolve(arg('new'));
const WORK = path.resolve(arg('work')); const OUT = path.resolve(arg('out'));
const SMALL = process.argv.includes('--small'); const BIG = process.argv.includes('--big'); // big: the size rules at 2.6 GB, in big.mjs
const DATA = path.join(WORK, 'company'); const DB = path.join(DATA, 'workforce.db'); const BLOBS = path.join(DATA, 'blobs');
const CLOCK = path.join(WORK, 'clock'); const LOG = path.join(DATA, 'logs', 'runtime.log'); const SETTINGS = path.join(DATA, 'settings.json');
const SEC = 1000; const MIN = 60 * SEC; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const range = (from, to) => Array.from({ length: from - to + 1 }, (_, i) => from - i);
const SCALE = SMALL
  ? { busy: 3, oldDays: [60, 58], oldTurns: 2, newDays: [49, 48, 47, 45, 44, 40, 35, 20, 10, 5, 4, 3, 2, 1, 0], turns: 8, outputs: 2, killAfter: 12 }
  : { busy: 6, oldDays: range(60, 51), oldTurns: 4, newDays: range(50, 0), turns: 8, outputs: 5, killAfter: 150 };
fs.mkdirSync(DATA, { recursive: true }); fs.mkdirSync(OUT, { recursive: true });
const { connect } = await import(pathToFileURL(path.join(NEW, 'test/e2e/lib/runtime-client.mjs')).href);
const { testNetworkEnv } = await import(pathToFileURL(path.join(NEW, 'scripts/test-network-env.mjs')).href);

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const mb = (bytes) => Math.round(bytes / 1024 / 1024 * 10) / 10;
const zero = performance.now();
let offset = 0; let clockSet = false; // the first setting goes back 60 days, from then on only forward
const results = { scale: SCALE, small: SMALL, starts: [], rounds: [], must: [], notes: [], violations: [] };
const story = []; // the order of events, for the case that something is gone that had to stay
function say(text, detail) {
  const row = { s: Math.round((performance.now() - zero) / 100) / 10, clock: new Date(Date.now() + offset).toISOString().slice(0, 19), text, ...(detail === undefined ? {} : { detail }) };
  story.push(row);
  console.log(`[${row.s}s ${row.clock}] ${text}${detail === undefined ? '' : ` ${JSON.stringify(detail).slice(0, 700)}`}`);
}
const save = () => { fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(results, null, 1)); fs.writeFileSync(path.join(OUT, 'story.json'), story.map((row) => JSON.stringify(row)).join('\n')); };

// ---------------------------------------------------------------- the clock

async function setOffset(next) {
  if (clockSet && next < offset) throw new Error(`the clock may only go forward: ${offset} -> ${next}`);
  offset = next; clockSet = true;
  fs.writeFileSync(`${CLOCK}.new`, String(offset)); fs.renameSync(`${CLOCK}.new`, CLOCK);
  await sleep(160); // every thread looks each 50 ms
}
const at = (daysAgo, minutes = 0) => -daysAgo * DAY - 3 * HOUR + minutes * MIN;
const clockNow = () => Date.now() + offset;

// ---------------------------------------------------------------- the runtime

let rt; // { child, client, port, token, app }
const agents = {}; // name -> { id, chat }
const ended = new Set(); // runs seen as ended
const waiting = new Map(); // agent id -> { resolve }
const listeners = new Set();
let starts = 0;

function onFrame(frame) {
  if (frame.event === 'run.upserted') {
    const run = frame.data;
    if (run.endedAt && run.status !== 'running' && run.status !== 'queued' && !ended.has(run.id)) {
      ended.add(run.id);
      const waiter = waiting.get(run.agentId);
      if (waiter && !run.splitId && run.trigger === 'message') { waiting.delete(run.agentId); waiter.resolve(run); }
    }
  }
  for (const listener of [...listeners]) if (listener.match(frame)) { listeners.delete(listener); listener.resolve(frame.data); }
}
function next(match, ms, what) {
  return new Promise((resolve, reject) => {
    const listener = { match, resolve }; listeners.add(listener);
    setTimeout(() => { if (listeners.delete(listener)) reject(new Error(`timeout: ${what}`)); }, ms).unref();
  });
}
const call = (method, params) => rt.client.call(method, params);
async function subscribe() {
  await call('events.subscribe', { topics: ['org', 'chats', 'tasks', 'system', ...Object.values(agents).map((agent) => `runs:${agent.id}`)] });
}

async function start(app, why) {
  const from = performance.now(); starts += 1;
  const args = ['--disable-warning=ExperimentalWarning', '--require', path.join(HERE, 'clock.cjs'), path.join(app, 'app', 'runtime-cli.mjs'),
    '--data', DATA, '--resources', path.join(app, 'resources'), '--ui', path.join(app, 'app', 'ui'), '--port', '0', '--peer', 'off', '--relay', 'off', '--fake', '--log'];
  const child = spawn(process.execPath, args, { cwd: app, stdio: ['ignore', 'pipe', 'pipe'], env: testNetworkEnv(DATA, { CLEAN_RUN_CLOCK: CLOCK, AUTARK_NO_COUNT: '1' }) }); // a test must not be counted as a user
  const errors = fs.createWriteStream(path.join(WORK, `stderr-${starts}.log`)); child.stderr.pipe(errors);
  const info = await new Promise((resolve, reject) => {
    let out = ''; const timer = setTimeout(() => reject(new Error('the runtime did not start in time')), BIG ? 900_000 : 120_000); // the update copies the database first
    child.stdout.on('data', (chunk) => {
      out += chunk; const line = out.split('\n').find((entry) => entry.trim().startsWith('{') && entry.trim().endsWith('}'));
      if (line) { clearTimeout(timer); resolve(JSON.parse(line)); }
    });
    child.once('exit', (code, signal) => { clearTimeout(timer); reject(new Error(`the runtime ended at its start (${code ?? signal}); see stderr-${starts}.log`)); });
  });
  const client = await connect(info.port, info.token);
  client.events.push = (frame) => { onFrame(frame); return 0; }; // months of work would fill the list
  rt = { child, client, port: info.port, token: info.token, app };
  await subscribe();
  const ms = Math.round(performance.now() - from);
  results.starts.push({ n: starts, why, build: app === OLD ? 'before' : 'under test', ms });
  say(`runtime started (${why})`, { ms, pid: child.pid });
}
async function stop(signal = 'SIGTERM') {
  const from = performance.now(); const { child, client } = rt; client.close(); child.kill(signal);
  const code = await new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode) resolve(child.exitCode ?? child.signalCode); else child.once('exit', (c, s) => resolve(c ?? s));
    setTimeout(() => resolve('still running after 30 s'), 30_000).unref();
  });
  waiting.clear();
  say(`runtime ended (${signal})`, { code, ms: Math.round(performance.now() - from) });
  return code;
}

// ---------------------------------------------------------------- reading what is there, beside the product

function read(fn) {
  const db = new DatabaseSync(DB, { readOnly: true });
  try { db.exec('PRAGMA busy_timeout = 8000'); return fn(db); } finally { db.close(); }
}
const count = (db, sql, ...params) => Number(Object.values(db.prepare(sql).get(...params))[0]);
function blobs() {
  const files = new Map(); const odd = [];
  const list = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
  const walk = (dir) => {
    for (const entry of list(dir)) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/^[0-9a-f]{64}$/.test(entry.name)) { try { files.set(entry.name, fs.statSync(full).size); } catch { /* going right now */ } } else odd.push(path.relative(BLOBS, full));
    }
  };
  walk(BLOBS);
  return { files, odd };
}
const blobPath = (id) => path.join(BLOBS, id.slice(0, 2), id.slice(2, 4), id);
const size = (file) => { try { return fs.statSync(file).size; } catch { return 0; } };
const filesOf = (data) => [...(typeof data.outputBlob === 'string' ? [data.outputBlob] : []), ...(Array.isArray(data.blobIds) ? data.blobIds : [])];

/** Every step of every turn: its run, a hash of the row, and which files it names. */
function steps(db) {
  const rows = new Map(); const owners = new Map();
  for (const row of db.prepare('SELECT id, run_id, seq, kind, name, data, effect_status, created_at FROM run_items').iterate()) {
    rows.set(row.id, { run: row.run_id, kind: row.kind, name: row.name, effect: row.effect_status, hash: sha(JSON.stringify([row.seq, row.kind, row.name, row.data, row.effect_status])).slice(0, 16) });
    if (row.kind !== 'tool_result') continue;
    let data; try { data = JSON.parse(row.data); } catch { continue; }
    for (const id of filesOf(data)) { if (!owners.has(id)) owners.set(id, []); owners.get(id).push({ run: row.run_id, item: row.id, call: data.callId }); }
  }
  return { rows, owners };
}

/** Every stored file somebody names: all tables but the ones that only list files, the notes on disk and the settings file. */
function named(db) {
  const found = new Map(); const add = (text, where) => { for (const [id] of text.matchAll(/(?<![0-9a-f])[0-9a-f]{64}(?![0-9a-f])/g)) if (!found.has(id)) found.set(id, where); };
  const skip = new Set(['files', 'tool_outputs', 'run_items', 'feed', 'folder_files']); const skipNs = new Set(['files.reclaim', 'tool_outputs', 'files.retiring']);
  const tables = db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table'").all().filter((table) => !skip.has(table.name) && !/^sqlite_|_fts/.test(table.name) && !/VIRTUAL TABLE/i.test(table.sql ?? ''));
  for (const { name } of tables) {
    for (const row of db.prepare(`SELECT * FROM "${name}"`).iterate()) {
      if (name === 'kv' && skipNs.has(row.ns)) continue;
      for (const [column, value] of Object.entries(row)) if (typeof value === 'string' && value.length >= 64) add(value, `${name}.${column}${name === 'kv' ? ` (${row.ns})` : ''}`);
    }
  }
  const walk = (dir) => { for (const entry of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, entry.name); if (entry.isDirectory()) walk(full); else if (entry.name.endsWith('.md')) add(fs.readFileSync(full, 'utf8'), `note ${path.relative(DATA, full)}`); } };
  if (fs.existsSync(path.join(DATA, 'memory'))) walk(path.join(DATA, 'memory'));
  if (fs.existsSync(SETTINGS)) add(fs.readFileSync(SETTINGS, 'utf8'), 'settings.json');
  return found;
}

function look() {
  const disk = blobs();
  return read((db) => {
    const { rows, owners } = steps(db);
    const runs = new Map(db.prepare('SELECT id, agent_id, split_id, status, started_at, ended_at FROM runs').all().map((run) => [run.id, run]));
    const newest = new Set();
    for (const { id } of db.prepare('SELECT id FROM agents').all()) for (const run of db.prepare('SELECT id FROM runs WHERE agent_id = ? AND split_id IS NULL ORDER BY started_at DESC, rowid DESC LIMIT 60').all(id)) newest.add(run.id);
    const open = new Set(db.prepare("SELECT r.id FROM runs r JOIN splits s ON s.id = r.split_id JOIN split_groups g ON g.id = s.group_id WHERE g.status IN ('pending', 'running', 'settled')").all().map((run) => run.id));
    const groups = Object.fromEntries(db.prepare('SELECT id, status FROM split_groups').all().map((group) => [group.id, group.status]));
    const marks = new Map(db.prepare('SELECT file_id, MIN(at) AS first, MAX(at) AS last FROM tool_outputs GROUP BY file_id').all().map((mark) => [mark.file_id, mark]));
    const kept = new Set();
    for (const { value } of db.prepare("SELECT value FROM kv WHERE ns = 'fold'").all()) { try { const fold = JSON.parse(value); for (const id of [...(fold.keep ?? []), ...Object.keys(fold.rewritten ?? {})]) kept.add(id); } catch { /* none */ } }
    const cards = new Set(db.prepare('SELECT id FROM files').all().map((file) => file.id));
    const page = count(db, 'PRAGMA page_size'); const pages = count(db, 'PRAGMA page_count'); const free = count(db, 'PRAGMA freelist_count');
    return {
      disk, rows, owners, runs, newest, open, groups, marks, kept, cards, named: named(db), clock: clockNow(),
      numbers: {
        files: disk.files.size, bytes: [...disk.files.values()].reduce((all, one) => all + one, 0), marked: marks.size, rows: rows.size, runs: runs.size,
        messages: count(db, 'SELECT COUNT(*) FROM messages'), tasks: count(db, 'SELECT COUNT(*) FROM tasks'), media: count(db, 'SELECT COUNT(*) FROM media'),
        dbFile: size(DB), dbUsed: (pages - free) * page, wal: size(`${DB}-wal`), retiring: count(db, "SELECT COUNT(*) FROM kv WHERE ns = 'files.retiring'"), odd: disk.odd.length,
      },
    };
  });
}

/** Marked files that are still there although no step and nothing else names them: what the cleanup noted about each, and who named it at the look before. */
function ownerless(before, now) {
  const ids = [...now.disk.files.keys()].filter((id) => now.marks.get(id)?.first > 0 && !now.owners.has(id) && !now.named.has(id) && !fixtures.unmarked.has(id));
  const runOf = (id) => { const run = now.runs.get(id); return run ? { run: id, agent: Object.keys(agents).find((name) => agents[name].id === run.agent_id) ?? run.agent_id, status: run.status, newest: now.newest.has(id), endedHoursAgo: run.ended_at ? Math.round((now.clock - run.ended_at) / HOUR) : null } : { run: id, missing: true }; };
  const files = read((db) => ids.slice(0, 8).map((id) => ({
    id, bytes: now.disk.files.get(id), card: db.prepare('SELECT name, created_at FROM files WHERE id = ?').get(id),
    marks: db.prepare('SELECT item_id, at, again FROM tool_outputs WHERE file_id = ?').all(id).map((mark) => ({ item: mark.item_id, hoursOld: Math.round((now.clock - mark.at) / HOUR), againInHours: mark.again ? Math.round((mark.again - now.clock) / HOUR * 10) / 10 : 0, step: now.rows.has(mark.item_id) ? runOf(now.rows.get(mark.item_id).run) : 'no such step' })),
    inTextOf: db.prepare('SELECT id, run_id, kind, name FROM run_items WHERE instr(data, ?) > 0 LIMIT 5').all(id).map((row) => ({ item: row.id, kind: row.kind, name: row.name, ...runOf(row.run_id) })),
    before: { owners: (before?.owners.get(id) ?? []).map((owner) => ({ item: owner.item, ...runOf(owner.run) })), named: before?.named.get(id) ?? null },
  })));
  return { count: ids.length, files };
}

// ---------------------------------------------------------------- turns

async function quiet(agent, ms = 60_000) { // no turn of the agent's own thread runs or waits
  const until = performance.now() + ms;
  while (read((db) => count(db, "SELECT COUNT(*) FROM runs WHERE agent_id = ? AND split_id IS NULL AND status IN ('queued', 'running')", agent.id))) {
    if (performance.now() > until) throw new Error('the agent does not come to rest');
    await sleep(100);
  }
}
async function turn(agent, body) {
  await quiet(agent);
  const run = new Promise((resolve, reject) => {
    const waiter = { resolve }; waiting.set(agent.id, waiter);
    setTimeout(() => { if (waiting.get(agent.id) !== waiter) return; waiting.delete(agent.id); reject(new Error(`no end of a turn within 120 s: ${body.slice(0, 200)}`)); }, 120_000).unref(); // only its own waiter: a later turn may wait by now
  });
  await call('messages.send', { conversationId: agent.chat, body });
  return run;
}
let seed = 0;
const lines = (rows) => { seed += 1; return `awk 'BEGIN{srand(${seed}); for(i=0;i<${rows};i++) printf "job ${seed} line %d value %d item %d done\\n", i, rand()*1000000000, rand()*1000000}'`; };
const long = (rows = 180, how = 'size') => `[[${how}:shell.exec ${JSON.stringify({ command: lines(rows) })}]]`;
const nested = (value) => JSON.stringify(value).split('[[').join('\\u005b\\u005b').split(']]').join('\\u005d\\u005d');

/** The files a turn's answers were stored in, as soon as the journal names them. */
async function stored(runId, wanted = 1) {
  for (let i = 0; i < 100; i += 1) {
    const found = read((db) => db.prepare("SELECT id, data FROM run_items WHERE run_id = ? AND kind = 'tool_result' ORDER BY seq").all(runId)).flatMap((row) => filesOf(JSON.parse(row.data)).map((id) => ({ id, item: row.id, call: JSON.parse(row.data).callId })));
    if (new Set(found.map((one) => one.id)).size >= wanted) return found;
    await sleep(50);
  }
  throw new Error(`the full text of turn ${runId} was not stored`);
}

const must = []; // { key, id, sha, run, why }
function keep(key, id, why, run) {
  const bytes = fs.readFileSync(blobPath(id));
  must.push({ key, id, sha: sha(bytes), bytes: bytes.length, why, ...(run ? { run } : {}) });
}
async function output(agent, text, rows) {
  const run = await turn(agent, `${text} ${long(rows)}`);
  const [file] = await stored(run.id);
  const item = read((db) => db.prepare("SELECT id FROM run_items WHERE run_id = ? AND kind = 'tool_call' ORDER BY seq LIMIT 1").get(run.id)).id;
  return { ...file, run: run.id, callItem: item };
}

// ---------------------------------------------------------------- months of work

async function newAgent(name) {
  const agent = await call('agents.create', { name });
  const chat = await call('chats.direct', { memberId: agent.id });
  agents[name] = { id: agent.id, chat: chat.id, name };
}
const BUSY = ['Ada', 'Ben', 'Cleo', 'Dan', 'Eva', 'Finn'].slice(0, Math.max(4, SCALE.busy));

async function workday(day, turns, outputs) {
  for (let t = 0; t < turns; t += 1) {
    await setOffset(Math.max(offset, at(day, 60 + t * 7)));
    await Promise.all(BUSY.map((name, a) => {
      const tools = Array.from({ length: outputs }, (_, i) => long((t * 5 + a + i) % 15 === 0 ? 900 : 180, i === 0 && t % 4 === 0 ? 'tool' : 'size'));
      return turn(agents[name], `Day ${day}, piece ${t + 1}. ${tools.join(' ')}`);
    }));
  }
}

const fixtures = {};
async function fixturesOn(day) {
  const { Ada, Ben, Cleo, Dan, Quiet } = agents;
  if ([49, 48, 47].includes(day)) for (let i = 0; i < (day === 47 ? 22 : 24); i += 1) await turn(Quiet, `Quiet work ${day}/${i}. ${long()}`); // 70 in all, then silence
  if (day === 45) {
    const plain = (body, extra = {}) => call('messages.send', { conversationId: Ada.chat, body, silent: true, ...extra });
    let file = await output(Ada, 'For a message.'); await plain(`The figures are in ${file.id}, please keep them.`); keep('named in a chat message', file.id, 'message text', file.run);
    file = await output(Ada, 'For an attachment.'); await plain('Attached.', { attachments: [{ fileId: file.id, name: 'figures.txt', mime: 'text/plain', size: size(blobPath(file.id)) }] }); keep('attached to a chat message', file.id, 'attachment', file.run);
    file = await output(Ada, 'For a task.'); await call('tasks.create', { title: 'Read the figures', notes: `They are in ${file.id}.`, to: 'human' }); keep('named in a task', file.id, 'task notes', file.run);
    file = await output(Ada, 'For a note.'); await turn(Ada, `[[tool:memory.write ${JSON.stringify({ title: 'Where the figures are', description: 'The place of the figures', text: `The figures are in ${file.id}.` })}]]`); keep('named in a note', file.id, 'note', file.run);
    file = await output(Ada, 'For a note that moves.'); await turn(Ada, `[[tool:memory.write ${JSON.stringify({ title: 'Alpha figures', description: 'The figures of project alpha', text: `Alpha: ${file.id}.`, folder: 'alpha-before' })}]]`); keep('named in a note whose folder is renamed', file.id, 'note', file.run);
    file = await output(Ada, 'For a note by hand.'); fixtures.byHand = file.id; keep('named in a note somebody writes by hand', file.id, 'note', file.run);
    file = await output(Ada, 'For the settings.'); fixtures.settings = file.id; await call('settings.update', { profile: { notes: `The report lies in ${file.id}.` } }); keep('named in the settings', file.id, 'settings', file.run);
    // Its library row comes in prepare(): a message that is deleted takes its attachment along (files/cleanup.ts, as before this change).
    file = await output(Ada, 'For the library.'); keep('only in the media library', file.id, 'media library', file.run); fixtures.library = file.id;
    for (const name of ['saved by hand with the same bytes', 'saved by hand, not in the library any more']) {
      file = await output(Ada, 'To be saved.'); const saved = await call('files.upload', { name: 'saved.txt', mime: 'text/plain', dataBase64: fs.readFileSync(blobPath(file.id)).toString('base64') });
      if (saved.id !== file.id) throw new Error('the same bytes got another id'); keep(name, file.id, 'saved by a person', file.run); fixtures.saved = file.id;
    }
    file = await output(Ada, 'For a message that goes.'); const gone = await plain(`Not for long: ${file.id}.`); await call('messages.delete', { id: gone.id }); fixtures.mustGo = [{ key: 'named only in a deleted message', id: file.id }];
  }
  if (day === 44) { // a turn cut off in the middle: nobody knows whether its command took effect
    const begun = next((frame) => frame.event === 'run.item' && frame.data.kind === 'tool_call' && frame.data.name === 'bash', 60_000, 'the hanging command');
    await call('messages.send', { conversationId: Ben.chat, body: 'Export it now [[hang:bash {"command":"export-report --month 10"}]]' });
    fixtures.unknownRun = (await begun).runId; await sleep(300);
    await stop('SIGKILL'); await start(NEW, 'after a hard end in the middle of a turn');
    await sleep(3000); await quiet(Ben);
    const rows = read((db) => db.prepare('SELECT id, effect_status FROM run_items WHERE run_id = ?').all(fixtures.unknownRun));
    fixtures.unknownRows = rows.filter((row) => ['unknown', 'pending'].includes(row.effect_status)).map((row) => row.id);
    if (!fixtures.unknownRows.length) throw new Error('no step with an unknown effect');
    say('a turn with an unknown outcome', { rows: rows.map((row) => row.effect_status) });
  }
  if (day === 40) {
    // Every waiting part has a step name of its own: after a restart the made-up engine does not begin a step again whose name its
    // input says to verify, and that line travels on in the part's answer. With one name for all, one restart ended the whole row.
    const hang = (n) => `[[hang:wait-${n} {"command":"wait-for-figures"}]]`;
    const openParts = [{ title: 'Collect', brief: `Collect the figures. ${long(220)} ${long(260)}` }, ...Array.from({ length: 9 }, (_, i) => ({ title: `Wait ${i + 1}`, brief: `Wait for the figures. ${hang(i + 1)}`, after: [i + 1] }))];
    const closedParts = [{ title: 'Left', brief: `Collect. ${long(200)}` }, { title: 'Right', brief: `Collect. ${long(200)}` }];
    for (const [name, parts] of [['closed', closedParts], ['open', openParts]]) {
      await quiet(Cleo); const before = new Set(read((db) => db.prepare('SELECT id FROM split_groups').all()).map((group) => group.id));
      await turn(Cleo, `Split it. [[tool:agents.split ${nested({ goal: `Figures, ${name}`, parts })}]]`);
      const group = read((db) => db.prepare('SELECT id FROM split_groups').all()).find((one) => !before.has(one.id)).id;
      const state = () => read((db) => ({ group: db.prepare('SELECT status FROM split_groups WHERE id = ?').get(group).status, parts: db.prepare('SELECT status FROM splits WHERE group_id = ? ORDER BY idx').all(group).map((part) => part.status) }));
      const ready = (now) => (name === 'closed' ? !['pending', 'running', 'settled'].includes(now.group) : now.parts[0] === 'done' && now.parts[1] === 'running');
      for (let i = 0; i < 300 && !ready(state()); i += 1) await sleep(200);
      if (!ready(state())) throw new Error(`the ${name} group is ${JSON.stringify(state())}`);
      const runs = read((db) => db.prepare('SELECT r.id FROM runs r JOIN splits s ON s.id = r.split_id WHERE s.group_id = ? AND r.status = ?').all(group, 'done')).map((run) => run.id);
      const files = []; for (const run of runs) files.push(...await stored(run, name === 'open' ? 2 : 1).catch(() => []));
      if (files.length < 2) throw new Error(`the parts of the ${name} group stored ${files.length} full texts`);
      if (name === 'open') { fixtures.openGroup = group; files.forEach((file, i) => keep(`part of an open group, ${i + 1}`, file.id, 'open group', runs[0])); } else fixtures.mustGo.push(...files.map((file, i) => ({ key: `part of a closed group, ${i + 1}`, id: file.id })));
      say(`group ${name}`, state());
    }
  }
  if (day === 35) {
    const first = await output(Dan, 'This one I need again.'); const second = await output(Dan, 'This one I do not.');
    const handover = 'I hand over to myself. The first list of figures stays in my context, because I compare every later list with it. The second list was a trial. Next step: go on with the daily pieces, one after the other, and compare each of them with the first list.';
    await turn(Dan, `[[tool:compact ${JSON.stringify({ handover, hideBefore: second.callItem, keep: [first.callItem] })}]]`);
    const fold = read((db) => db.prepare("SELECT key, value FROM kv WHERE ns = 'fold'").all()).find((row) => row.key.startsWith(`${Dan.id}|`));
    if (!fold || !(JSON.parse(fold.value).keep ?? []).includes(first.callItem)) throw new Error(`the kept call is not in the fold: ${fold?.value?.slice(0, 400)}`);
    fixtures.keptCall = first; keep('a call an agent kept when it compacted', first.id, 'kept call', first.run);
  }
}

// ---------------------------------------------------------------- the checks after a round

const days = (settings) => settings.lifecycle?.retention?.traceDays;
class Gone extends Error {}
/** What went between two looks, and whether every one of it was allowed to go. Rules written here on their own, not taken from the code. */
function check(label, before, after, { traceDays, unmarked }) {
  const wrong = []; const mustIds = new Map(must.map((one) => [one.id, one]));
  const goneFiles = [...before.disk.files.keys()].filter((id) => !after.disk.files.has(id));
  const goneRows = [...before.rows].filter(([id]) => !after.rows.has(id));
  const blame = (id) => {
    const why = []; const owners = before.owners.get(id) ?? []; const mark = before.marks.get(id) ?? after.marks.get(id);
    if (mustIds.has(id)) why.push(`must stay: ${mustIds.get(id).key}`);
    if (unmarked.has(id)) why.push('was there before the update');
    if (!mark) why.push('carries no mark'); else if (mark.first === 0) why.push('saved on purpose'); else if (after.clock - mark.last < 3 * DAY) why.push('younger than 3 days');
    if (after.named.has(id)) why.push(`named in ${after.named.get(id)}`);
    for (const owner of owners) {
      if (after.newest.has(owner.run)) why.push('one of the newest 60 turns'); if (after.open.has(owner.run)) why.push('part of an open group');
      if (after.kept.has(owner.item)) why.push('kept by its agent');
    }
    if (id === fixtures.keptCall?.id) why.push('kept by its agent');
    if (traceDays === 0) why.push('traceDays is 0');
    return why;
  };
  for (const id of goneFiles) { const why = blame(id); if (why.length) wrong.push({ file: id, why, owners: before.owners.get(id) }); }
  const limit = (after.numbers.dbUsed > 1024 ** 3 ? Math.min(7, traceDays) : traceDays) * DAY;
  for (const [id, row] of goneRows) {
    const why = []; const run = after.runs.get(row.run);
    if (!run) why.push('its turn is gone as a whole');
    else {
      if (!run.ended_at) why.push('its turn has not ended'); else if (after.clock - run.ended_at < limit) why.push(`its turn is ${Math.round((after.clock - run.ended_at) / DAY)} days old, ${traceDays} are kept`);
      if (after.newest.has(row.run)) why.push('one of the newest 60 turns'); if (after.open.has(row.run)) why.push('part of an open group');
    }
    if (['unknown', 'pending'].includes(row.effect)) why.push('its outcome is unknown');
    if (['Answer', 'To my origin'].includes(row.name)) why.push('an answer');
    if (after.kept.has(id) || row.run === fixtures.keptCall?.run) why.push('kept by its agent');
    if (traceDays === 0) why.push('traceDays is 0');
    if (why.length) wrong.push({ row: id, kind: row.kind, name: row.name, run: row.run, why });
  }
  for (const one of must) {
    let now; try { now = sha(fs.readFileSync(blobPath(one.id))); } catch (error) { now = String(error.code); }
    if (now !== one.sha) wrong.push({ file: one.id, why: [`must stay: ${one.key}`, `now ${now}`] });
  }
  for (const id of unmarked) if (!after.disk.files.has(id)) wrong.push({ file: id, why: ['was there before the update'] });
  for (const id of fixtures.unknownRows ?? []) if (after.rows.get(id)?.hash !== before.rows.get(id)?.hash) wrong.push({ row: id, why: ['its outcome is unknown'] });
  for (const id of after.cards) if (!after.disk.files.has(id)) wrong.push({ file: id, why: ['a card without its bytes'] });
  for (const id of after.disk.files.keys()) if (!after.cards.has(id)) wrong.push({ file: id, why: ['bytes without a card'] });
  for (const run of before.runs.keys()) if (!after.runs.has(run)) wrong.push({ run, why: ['the turn itself is gone'] });
  for (const key of ['tasks', 'media']) if (after.numbers[key] < before.numbers[key]) wrong.push({ why: [`${key}: ${before.numbers[key]} before, ${after.numbers[key]} after`] });
  if (after.numbers.messages < before.numbers.messages) wrong.push({ why: [`messages: ${before.numbers.messages} before, ${after.numbers.messages} after`] });
  if (after.numbers.retiring || after.numbers.odd) wrong.push({ why: [`left half way: ${after.numbers.retiring} notes, files ${after.disk.odd.slice(0, 5).join(', ')}`] });
  const changed = [...before.rows].filter(([id, row]) => after.rows.has(id) && after.rows.get(id).hash !== row.hash); const changedRows = changed.length;
  const changedSteps = changed.slice(0, 20).map(([id, row]) => ({ id, kind: row.kind, name: row.name, run: row.run, effect: [row.effect, after.rows.get(id).effect], openGroup: [before.open.has(row.run), after.open.has(row.run)], turn: [before.runs.get(row.run)?.ended_at ? 'ended' : 'not ended', after.runs.get(row.run)?.ended_at ? 'ended' : 'not ended'] }));
  const summary = { goneFiles: goneFiles.length, goneBytes: goneFiles.reduce((all, id) => all + before.disk.files.get(id), 0), goneRows: goneRows.length, changedRows, ...(changedRows ? { changedSteps } : {}), wrong: wrong.length };
  if (wrong.length) {
    results.violations.push({ label, wrong: wrong.slice(0, 200), more: Math.max(0, wrong.length - 200) });
    fs.writeFileSync(path.join(OUT, `gone-${results.violations.length}.json`), JSON.stringify({ label, wrong, story: story.slice(-400) }, null, 1));
    say(`WRONG after ${label}`, wrong.slice(0, 5));
  }
  return summary;
}

// ---------------------------------------------------------------- rounds

const logFrom = (from) => {
  let text = ''; try { const all = fs.readFileSync(LOG); text = all.subarray(all.length < from ? 0 : from).toString('utf8'); } catch { /* none yet */ }
  return text.split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
};
const stats = (times) => { const sorted = [...times].sort((a, b) => a - b); const p = (q) => Math.round((sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))] ?? 0) * 10) / 10; return { asked: sorted.length, median: p(0.5), p95: p(0.95), p99: p(0.99), max: p(1) }; };
function sampler() {
  const worker = new Worker(path.join(HERE, 'latency.mjs'), { workerData: { lib: pathToFileURL(path.join(NEW, 'test/e2e/lib/runtime-client.mjs')).href, port: rt.port, token: rt.token } });
  const done = new Promise((resolve) => { worker.once('message', resolve); worker.once('error', (error) => resolve({ times: [], failed: 1, error: String(error) })); });
  return async () => { worker.postMessage('stop'); const { times, failed } = await done; return { ...stats(times), ...(failed ? { failed } : {}) }; };
}
let last; // the newest look
let nextRound = 1;
const traceSetting = async () => days(await call('settings.get')) ?? 30; // a default may be left out of the answer

async function round(label, { advance = 61 * MIN, kill = false } = {}) {
  await setOffset(offset + advance);
  const n = nextRound; nextRound += 1; const traceDays = await traceSetting(); const before = last ?? look();
  const logAt = size(LOG); const stopSampler = sampler(); await sleep(400);
  const counter = new DatabaseSync(DB, { readOnly: true }); counter.exec('PRAGMA busy_timeout = 8000');
  const files = counter.prepare('SELECT COUNT(*) AS n FROM files'); const rows = counter.prepare('SELECT COUNT(*) AS n FROM run_items'); const retiring = counter.prepare("SELECT COUNT(*) AS n FROM kv WHERE ns = 'files.retiring'");
  await turn(agents.Starter, `Round ${n}: ${label}`);
  const from = performance.now(); const curve = []; const first = { files: files.get().n, rows: rows.get().n };
  const row = { n, label, traceDays, clock: new Date(clockNow()).toISOString().slice(0, 16) };
  if (kill) {
    let seen = 0;
    while (performance.now() - from < 28_000) {
      const gone = first.files - files.get().n; seen = retiring.get().n;
      if (gone >= SCALE.killAfter && seen > 0) break;
      await new Promise((resolve) => { setImmediate(resolve); });
    }
    const exited = new Promise((resolve) => { rt.child.once('exit', resolve); }); rt.child.kill('SIGKILL'); await exited; counter.close(); await stopSampler().catch(() => undefined); rt.client.close(); waiting.clear();
    const half = read((db) => count(db, "SELECT COUNT(*) FROM kv WHERE ns = 'files.retiring'")); const disk = blobs();
    row.killedAfterMs = Math.round(performance.now() - from); row.halfWay = { notes: half, files: disk.odd.length }; say('runtime killed in the middle of the round', { ...row.halfWay, afterMs: row.killedAfterMs });
    await start(NEW, 'after a hard end in the middle of a round'); await sleep(4000);
  } else {
    let probe; let lastChange = 0; let seen = { ...first };
    while (performance.now() - from < 45_000) {
      const ms = performance.now() - from; const now = { files: files.get().n, rows: rows.get().n };
      if (now.files !== seen.files || now.rows < seen.rows) { lastChange = ms; curve.push([Math.round(ms), now.files, now.rows]); } seen = now;
      if (!probe && ms > 1500) { const asked = performance.now(); probe = turn(agents.Gus, `A question while it cleans up. ${long()}`).then(() => Math.round(performance.now() - asked)); probe.catch(() => undefined); }
      if (ms > 23_000 && ms - lastChange > 3000) break;
      await sleep(200);
    }
    row.turnMeanwhileMs = await probe; counter.close(); row.answers = await stopSampler(); row.lastChangeMs = Math.round(lastChange);
    row.curve = curve.filter((_, i) => i % Math.max(1, Math.ceil(curve.length / 24)) === 0 || i === curve.length - 1);
  }
  const after = look(); const log = logFrom(logAt);
  row.log = log.filter((line) => /clean|remov|retir|output|trace/i.test(line.msg ?? '')).map((line) => ({ msg: line.msg, ...(line.data ? { data: line.data } : {}) })).slice(0, 20);
  row.loud = log.filter((line) => ['warn', 'error'].includes(line.level)).map((line) => `${line.level} ${line.msg} ${JSON.stringify(line.data ?? {}).slice(0, 200)}`).slice(0, 10);
  row.before = before.numbers; row.after = after.numbers; Object.assign(row, check(label, before, after, { traceDays, unmarked: fixtures.unmarked }));
  row.ownerless = ownerless(before, after);
  row.openGroup = after.groups[fixtures.openGroup];
  row.openParts = read((db) => db.prepare('SELECT status, error FROM splits WHERE group_id = ? ORDER BY idx').all(fixtures.openGroup)).map((part) => (part.error ? `${part.status}: ${String(part.error).slice(0, 120)}` : part.status));
  last = after; results.rounds.push(row); save();
  say(`round ${n} "${label}"`, { traceDays, files: `${before.numbers.files} -> ${after.numbers.files}`, mb: `${mb(before.numbers.bytes)} -> ${mb(after.numbers.bytes)}`, rows: `${before.numbers.rows} -> ${after.numbers.rows}`, lastChangeMs: row.lastChangeMs, answers: row.answers, wrong: row.wrong });
  if (row.wrong) throw new Gone(label);
  if (!['pending', 'running', 'settled'].includes(row.openGroup)) throw new Error(`the open group is ${row.openGroup} (${row.openParts.join('; ')}): the run cannot prove its case any more`);
  return row;
}
async function untilEmpty(label, first = 61 * MIN) {
  let empty = 0; let advance = first;
  for (let i = 0; i < 60 && empty < 2; i += 1) { const row = await round(label, { advance }); empty = row.goneFiles || row.goneRows ? 0 : empty + 1; advance = 61 * MIN; }
  if (empty < 2) throw new Error(`${label}: still something to remove after 60 rounds`);
}
const traceDaysTo = async (n) => { await call('settings.update', { lifecycle: { retention: { traceDays: n } } }); const now = await traceSetting(); if (now !== n) throw new Error(`traceDays is ${now}, not ${n}`); say(`traceDays set to ${n}`); };
const written = () => { const text = fs.readFileSync(SETTINGS, 'utf8'); const found = /Default: (\d+)[^\n]*\n\s*"traceDays":\s*(\d+)/.exec(text); return found ? { default: Number(found[1]), value: Number(found[2]) } : undefined; };

// ---------------------------------------------------------------- the run

async function fill() {
  await setOffset(at(SCALE.oldDays[0] + 1)); await start(OLD, 'the build before the update'); await call('settings.update', { onboarding: { completed: true, step: 'done' }, profile: { name: 'Test Person', company: 'Test Company' } });
  for (const name of [...BUSY, 'Quiet', 'Starter', 'Gus']) await newAgent(name);
  await subscribe();
  for (const day of SCALE.oldDays) { await workday(day, SCALE.oldTurns, 3); say(`day ${day} (before the update)`); }
  await sleep(2000); results.settings = { before: written() }; fs.copyFileSync(SETTINGS, path.join(WORK, 'settings-before.json')); await stop();
  fixtures.unmarked = new Set(blobs().files.keys());
  await setOffset(Math.max(offset, at(50, -60))); await start(NEW, 'the update'); results.settings.afterUpdate = { answer: days(await call('settings.get')) ?? null, file: written() }; say('settings before and after the update', results.settings);
  if (results.settings.before?.value !== 90 || (await traceSetting()) !== 30) results.notes.push(`the update did not turn 90 into 30: ${JSON.stringify(results.settings)}`);
  await traceDaysTo(0); // so months of work can lie there, all of it marked by the build under test
  for (const day of SCALE.newDays) {
    await setOffset(Math.max(offset, at(day))); await fixturesOn(day); await workday(day, SCALE.turns, SCALE.outputs);
    if (SMALL || day % 5 === 0) { const now = read((db) => ({ rows: count(db, 'SELECT COUNT(*) FROM run_items'), files: count(db, 'SELECT COUNT(*) FROM files') })); say(`day ${day}`, now); }
  }
}

async function prepare() {
  await setOffset(0); await sleep(2000); await stop();
  const db = new DatabaseSync(DB); // the app is closed: one library row goes by hand, so that only the saving itself protects that file, and one comes by hand, so that only the library protects that one
  try {
    db.prepare("INSERT INTO media (file_id, conversation_id, kind, mime, name, created_at, updated_at) VALUES (?, NULL, 'document', 'text/plain', 'library.txt', ?, ?)").run(fixtures.library, clockNow(), clockNow());
    results.notes.push('One media row was added by SQL while the app was closed (no chat, no description): it proves the rule that a file in the library stays, not a way a person gets there.');
    db.prepare('DELETE FROM media_fts WHERE rowid IN (SELECT rowid FROM media WHERE file_id = ?)').run(fixtures.saved); db.prepare('DELETE FROM media WHERE file_id = ?').run(fixtures.saved);
    results.notes.push(`One media row was removed by SQL while the app was closed (still in the search index: ${count(db, 'SELECT COUNT(*) FROM media_fts WHERE file_id = ?', fixtures.saved)}).`);
  } finally { db.close(); }
  await start(NEW, 'before the rounds'); await sleep(3000);
  const memory = path.join(DATA, 'memory'); const folders = fs.readdirSync(memory, { recursive: true, withFileTypes: true }).filter((entry) => entry.isDirectory());
  const alpha = folders.find((entry) => entry.name === 'alpha-before'); if (!alpha) throw new Error(`no folder alpha-before among the notes: ${folders.map((entry) => entry.name).join(', ')}`);
  fs.renameSync(path.join(alpha.parentPath, 'alpha-before'), path.join(alpha.parentPath, 'alpha-after')); // as in a file manager
  fs.mkdirSync(path.join(memory, 'company'), { recursive: true }); fs.writeFileSync(path.join(memory, 'company', 'by-hand.md'), `# Written by hand\n\nThe figures are in ${fixtures.byHand}.\n`); await sleep(3000);
  results.library = read((d) => ({ library: Boolean(d.prepare('SELECT 1 AS ok FROM media WHERE file_id = ?').get(fixtures.library)), savedMark: d.prepare('SELECT at FROM tool_outputs WHERE file_id = ?').all(fixtures.saved).map((row) => row.at), savedInLibrary: Boolean(d.prepare('SELECT 1 AS ok FROM media WHERE file_id = ?').get(fixtures.saved)) }));
  if (!results.library.library || results.library.savedInLibrary) throw new Error(`the library cases are not as planned: ${JSON.stringify(results.library)}`);
  last = look();
  const early = fixtures.mustGo.filter((one) => !last.disk.files.has(one.id)); if (early.length) throw new Error(`gone before the first round, so the rounds cannot prove it: ${early.map((one) => one.key).join(', ')}`);
  const quietRuns = read((d) => d.prepare('SELECT id FROM runs WHERE agent_id = ? AND split_id IS NULL ORDER BY started_at DESC, rowid DESC').all(agents.Quiet.id)).map((run) => run.id);
  const byRun = new Map(); for (const [id, owners] of last.owners) for (const owner of owners) byRun.set(owner.run, [...(byRun.get(owner.run) ?? []), id]);
  quietRuns.slice(0, 60).forEach((run, i) => { for (const id of byRun.get(run) ?? []) keep(`turn ${i + 1} of the newest 60 of a quiet agent`, id, 'newest 60 turns', run); });
  fixtures.quietRows = [...last.rows].filter(([, row]) => quietRuns.slice(0, 60).includes(row.run)).map(([id, row]) => [id, row.hash]);
  results.quiet = { turns: quietRuns.length, files: must.filter((one) => one.why === 'newest 60 turns').length, rows: fixtures.quietRows.length };
  results.start = last.numbers; results.unmarked = fixtures.unmarked.size; results.must = must; save();
  say('before the first round', { ...last.numbers, unmarked: fixtures.unmarked.size, must: must.length, quiet: results.quiet, library: results.library });
  const stopSampler = sampler(); const asked = performance.now(); await turn(agents.Gus, `A question while it rests. ${long()}`); results.idle = { turnMs: Math.round(performance.now() - asked) }; await sleep(27_000); results.idle.answers = await stopSampler(); last = look(); // this turn's own round removes nothing: traceDays is 0
  say('at rest', results.idle);
}

async function rounds() {
  await round('traceDays 0: nothing may go'); if (results.rounds.at(-1).goneFiles || results.rounds.at(-1).goneRows) throw new Gone('traceDays 0');
  await traceDaysTo(30);
  if (!SMALL) await round('first real round'); // the small company is empty after one round, so there the hard end has to come first
  await round('hard end in the middle', { kill: true });
  await round('the first after the hard end');
  const code = await stop(); // the restart in the middle, together with an old settings file that comes back
  results.settings.stopCode = code; fs.copyFileSync(path.join(WORK, 'settings-before.json'), SETTINGS); await start(NEW, 'the restart in the middle, with the settings file of before the update');
  await call('settings.update', { profile: { notes: `The report lies in ${fixtures.settings}.` } });
  results.settings.oldFileBack = { answer: await traceSetting(), file: written() }; say('the old settings file is back', results.settings.oldFileBack);
  if (results.settings.oldFileBack.answer !== 90) results.notes.push('An old settings file that came back did not keep its 90 days.');
  const steps90 = [await round('the old file says 90 days'), await round('the old file says 90 days')];
  results.settings.rowsGoneAt90 = steps90.map((row) => row.goneRows); await traceDaysTo(30);
  await untilEmpty('an hour later');
  await untilEmpty('a day later', 25 * HOUR);
  await untilEmpty('four days later', 4 * DAY);
  await untilEmpty('35 days later', 35 * DAY);
  // A file that had to stay is looked at again only after a day; when its steps go in that same round, it can go only now.
  await untilEmpty('two days after that', 2 * DAY);
}

async function end() {
  results.finish = {};
  const through = []; // every file that had to stay, read the way the app reads it
  for (const id of new Set([...must.map((one) => one.id), ...fixtures.unmarked])) {
    let got; try { got = sha(Buffer.from((await call('files.read', { id })).dataBase64, 'base64')); } catch (error) { got = String(error.message); }
    if (got !== id) through.push({ id, got });
  }
  const stillNamed = []; // the steps of the turns behind them, as the app shows them
  for (const one of must.filter((each) => each.run)) {
    const items = await call('runs.items', { runId: one.run }).catch(() => []); const row = items.find((item) => filesOf(item.data ?? {}).includes(one.id));
    stillNamed.push({ key: one.key, steps: items.length, fullText: row ? !row.data.outputGone : null });
  }
  const kept = fixtures.keptCall; const answer = next((frame) => ['message.created', 'message.updated'].includes(frame.event) && frame.data.authorId === agents.Dan.id && frame.data.state === 'final' && frame.data.body.includes('job '), 60_000, 'the restored call').catch((error) => ({ body: String(error) }));
  await call('events.subscribe', { topics: ['org', 'chats', 'tasks', 'system', ...Object.values(agents).map((agent) => `runs:${agent.id}`), `chat:${agents.Dan.chat}`] });
  await turn(agents.Dan, `[[tool:context.restore ${JSON.stringify({ id: kept.callItem })}]]`); const beginning = fs.readFileSync(blobPath(kept.id), 'utf8').split('\n').slice(0, 5); const said = (await answer).body;
  results.finish.restored = { asked: kept.callItem, lines: beginning.length, found: beginning.filter((line) => said.includes(line)).length };
  const now = look(); const ageOf = (id) => (now.marks.has(id) ? Math.round((now.clock - now.marks.get(id).last) / DAY) : undefined);
  // The restore above is a turn of Dan's after the last round: it pushes his oldest protected turn out of the newest 60, and no round follows that could take it.
  const nameOf = (agentId) => Object.keys(agents).find((name) => agents[name].id === agentId) ?? agentId;
  const slid = new Set([...last.newest].filter((run) => !now.newest.has(run) && now.runs.get(run)?.agent_id === agents.Dan.id));
  const about = (id) => { const run = now.runs.get(id); return { run: id, agent: nameOf(run?.agent_id), endedDaysAgo: run?.ended_at ? Math.round((now.clock - run.ended_at) / DAY) : null, protectedAfterLastRound: last.newest.has(id), protectedNow: now.newest.has(id) }; };
  results.finish.slidOut = [...last.newest].filter((run) => !now.newest.has(run)).map(about); const otherRows = new Map();
  const left = {}; const unexplained = [];
  for (const id of now.disk.files.keys()) {
    const owners = now.owners.get(id) ?? []; const mark = now.marks.get(id);
    const why = fixtures.unmarked.has(id) ? 'there before the update' : !mark ? 'no tool output' : mark.first === 0 ? 'saved by a person' : now.named.has(id) ? 'named somewhere' : owners.some((owner) => now.newest.has(owner.run)) ? 'newest 60 turns' : owners.some((owner) => now.open.has(owner.run)) ? 'open group' : owners.some((owner) => slid.has(owner.run)) ? 'newest 60 turns until the turn after the last round' : id === kept.id ? 'kept by its agent' : ageOf(id) < 3 ? 'younger than 3 days' : 'unexplained';
    left[why] = (left[why] ?? 0) + 1; if (why === 'unexplained') unexplained.push({ id, days: ageOf(id), owners, runs: owners.map((owner) => about(owner.run)) });
  }
  const rowsLeft = {}; for (const row of now.rows.values()) { const run = now.runs.get(row.run); const why = now.newest.has(row.run) ? 'newest 60 turns' : now.open.has(row.run) ? 'open group' : slid.has(row.run) ? 'newest 60 turns until the turn after the last round' : ['unknown', 'pending'].includes(row.effect) ? 'outcome unknown' : row.run === kept.run ? 'kept by its agent' : ['Answer', 'To my origin'].includes(row.name) ? 'an answer' : now.clock - run.ended_at < 30 * DAY ? 'younger than 30 days' : `other: ${row.kind} ${row.name ?? ''}`; rowsLeft[why] = (rowsLeft[why] ?? 0) + 1; if (why.startsWith('other')) otherRows.set(row.run, about(row.run)); }
  results.finish.otherRowsOf = [...otherRows.values()].slice(0, 20); results.finish.ownerless = ownerless(last, now);
  const quietSame = fixtures.quietRows.filter(([id, hash]) => now.rows.get(id)?.hash === hash).length;
  const goneSample = [...fixtures.mustGo]; const goneNow = goneSample.map((one) => ({ key: one.key, gone: !now.disk.files.has(one.id) })); const sampleRead = await call('files.read', { id: goneSample[0].id }).then(() => 'still readable', (error) => `${error.code}: ${error.message}`);
  Object.assign(results.finish, { readThroughApp: { asked: must.length + fixtures.unmarked.size, different: through }, steps: stillNamed.filter((one) => !/newest 60/.test(one.key)), quietStepsShown: stillNamed.filter((one) => /newest 60/.test(one.key)).every((one) => one.fullText === true), quietRowsSame: `${quietSame} of ${fixtures.quietRows.length}`, filesLeft: left, unexplained: unexplained.slice(0, 20), rowsLeft, mustGo: goneNow, readingAGoneOne: sampleRead });
  save(); say('at the end', results.finish);
  const code = await stop(); await start(NEW, 'the last clean start'); const info = await call('system.info'); const chats = await call('chats.list'); const lines = await call('messages.list', { conversationId: agents.Ada.chat }); await sleep(3000);
  const after = look(); results.finish.lastStart = { stopCode: code, version: info.version, chats: chats.length, messages: lines.length, files: after.numbers.files, rows: after.numbers.rows, ...check('the last clean start', now, after, { traceDays: 30, unmarked: fixtures.unmarked }) }; await stop();
  results.finish.integrity = read((db) => db.prepare('PRAGMA integrity_check').all().map((row) => Object.values(row)[0])); results.finish.everyFileIsItsName = [...after.disk.files.keys()].every((id) => sha(fs.readFileSync(blobPath(id))) === id);
}

/** What the run did not prove although it reached its end: exit 0 has to mean all of it. */
function unproven({ settings, rounds: done, finish }) {
  const open = []; const expect = (ok, what) => { if (!ok) open.push(what); };
  expect(settings.before?.value === 90 && (settings.afterUpdate?.answer ?? 30) === 30 && settings.afterUpdate?.file?.value === 30, 'the update turns the old default 90 into 30');
  expect(settings.oldFileBack?.answer === 90 && settings.rowsGoneAt90?.every((n) => n === 0), 'an old settings file that comes back keeps its 90 days');
  expect(done.some((row) => row.halfWay?.notes > 0), 'the hard end came in the middle of a removal');
  expect(done.reduce((all, row) => all + row.goneFiles, 0) > 0 && done.reduce((all, row) => all + row.goneRows, 0) > 0, 'files and steps really went');
  expect(finish.readThroughApp?.different.length === 0, 'every file that had to stay reads the same through the app');
  expect(finish.steps?.every((one) => one.fullText !== false), 'no step that is still there lost a full text that had to stay');
  expect(finish.quietStepsShown === true && /^([1-9]\d*) of \1$/.test(finish.quietRowsSame ?? ''), 'the newest 60 turns of the quiet agent are unchanged');
  expect(finish.restored?.lines > 0 && finish.restored.found === finish.restored.lines, 'the call an agent kept comes back in full');
  expect(finish.mustGo?.every((one) => one.gone), 'what nobody needs is gone');
  expect(finish.slidOut?.length <= 1, 'at most one turn left the newest 60 after the last round');
  expect(finish.unexplained?.length === 0, 'every file that is left has a reason');
  expect(finish.lastStart?.wrong === 0 && finish.integrity?.join() === 'ok' && finish.everyFileIsItsName === true, 'a clean last start, a sound database, every file matches its checksum');
  return open;
}

let failed;
try {
  if (BIG) {
    failed = await (await import('./big.mjs')).big({
      results, say, save, sleep, DB, DATA, BLOBS, LOG, OUT, OLD, NEW, TRIAL: process.argv.includes('--trial'), setOffset, offset: () => offset, clockNow, start, stop, rt: () => rt, waiting,
      read, count, size, turn, quiet, call, newAgent, subscribe, agents, output, nested, long, sampler, logFrom, traceDaysTo, traceSetting,
    });
  } else { await fill(); await prepare(); await rounds(); }
} catch (error) { failed = error; say(`STOPPED: ${error.message}`, { stack: String(error.stack).slice(0, 900) }); }
try { if (rt && fixtures.keptCall && last) await end(); } catch (error) { failed ??= error; say(`the end was not reached: ${error.message}`, { stack: String(error.stack).slice(0, 600) }); }
try { if (rt && rt.child.exitCode === null && !rt.child.signalCode) await stop(); } catch { /* it is gone */ }
const loud = {}; for (const file of fs.existsSync(path.dirname(LOG)) ? fs.readdirSync(path.dirname(LOG)) : []) for (const line of fs.readFileSync(path.join(path.dirname(LOG), file), 'utf8').split('\n')) { try { const entry = JSON.parse(line); if (['warn', 'error'].includes(entry.level)) { const key = `${entry.level} ${entry.msg}`; loud[key] ??= { times: 0, first: JSON.stringify(entry.data ?? {}).slice(0, 300) }; loud[key].times += 1; } } catch { /* no line of the log */ } }
results.loud = loud; results.threads = fs.existsSync(`${CLOCK}.threads`) ? fs.readFileSync(`${CLOCK}.threads`, 'utf8').split('\n').filter(Boolean).reduce((all, line) => { const kind = line.replace(/^\d+ /, '').replace(/ \d+$/, ''); all[kind] = (all[kind] ?? 0) + 1; return all; }, {}) : {};
if (!BIG) results.unproven = failed ? ['the run stopped early'] : unproven(results);
results.ended = failed ? `stopped: ${failed.message}` : results.unproven.length ? `complete, but not proven: ${results.unproven.join('; ')}` : 'complete'; results.seconds = Math.round((performance.now() - zero) / 1000);
const table = BIG ? [] : ['| # | round | traceDays | files | MB of files | steps | database used MB (file) | last change after | answer median / max ms | a turn meanwhile | wrong |', '|---|---|---|---|---|---|---|---|---|---|---|',
  ...results.rounds.map((r) => `| ${r.n} | ${r.label} | ${r.traceDays} | ${r.before.files} → ${r.after.files} | ${mb(r.before.bytes)} → ${mb(r.after.bytes)} | ${r.before.rows} → ${r.after.rows} | ${mb(r.before.dbUsed)} → ${mb(r.after.dbUsed)} (${mb(r.after.dbFile)}) | ${r.killedAfterMs ? `killed after ${r.killedAfterMs} ms` : `${r.lastChangeMs} ms`} | ${r.answers ? `${r.answers.median} / ${r.answers.max}` : '–'} | ${r.turnMeanwhileMs ?? '–'} ms | ${r.wrong} |`)];
if (!BIG) fs.writeFileSync(path.join(OUT, 'table.md'), `${table.join('\n')}\n`); save();
console.log(`RUN ${results.ended} after ${results.seconds} s, ${results.rounds.length} rounds, ${results.violations.length} violations`);
process.exit(results.violations.length ? 3 : results.unproven.length ? 2 : 0);
