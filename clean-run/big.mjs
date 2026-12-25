// The big mode of drive.mjs (--big, --big --trial): the size rules of the cleanup at a database of about 2.6 GB, and whether it
// keeps up with a team that writes 700 MB a day. The app is the real one and every round begins with the end of a real turn.
// The months of work are rows put in by SQL in the shape the app writes (runs/journal.ts, tools/journal.ts), because a million
// real steps would take days. What may go is judged by big-check.mjs, not by the product.
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { checkLine, checkRest, checkRound, DAY, due, onTheLine, RULE } from './big-check.mjs';

const MIN = 60_000; const HOUR = 60 * MIN; const DAILY = 700_000_000; const HOURLY = DAILY / 24;
const MOVED = 'Stopped: the agent moved to another PC before this part ended.';
const BUSY = ['Ada', 'Ben', 'Cleo', 'Dan', 'Eva', 'Finn', 'Gil', 'Hana'];
const FRONT = 1_000_000; // the made-up rows begin at this number, so that older ones can be put in front of them later
const mb = (bytes) => Math.round(bytes / 100_000) / 10; // 1 MB = 1,000,000 bytes, as the limits in the app count
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const hashOf = (row) => sha(JSON.stringify([row.seq, row.kind, row.name, row.data, row.effect_status])).slice(0, 16);

export async function big(d) {
  const { results, say, sleep, DB, DATA, BLOBS, LOG, OUT, TRIAL, OLD, NEW, setOffset, clockNow, start, stop, read, count, turn, call, newAgent, subscribe, quiet, agents, output, nested, sampler, logFrom, traceDaysTo, traceSetting, long, size } = d;
  // The trial goes through every stage at the same size, a few rounds each, so that a mistake of the driver shows early.
  const MOST = TRIAL ? 3 : 70; const BURST_DAYS = TRIAL ? 0.15 : 2.9; const STEADY = TRIAL ? 2 : 24; const HISTORY = TRIAL ? 40_000 : 200_000; const HISTORY_ROUNDS = TRIAL ? 2 : 8;
  Object.assign(results, { scale: { big: true, trial: TRIAL, most: MOST, burstDays: BURST_DAYS, steady: STEADY, history: HISTORY }, stages: {}, rounds: [], points: [], controls: {} });
  const { save } = d;

  // ---------------------------------------------------------------- made-up work

  let state = 20261225; const rnd = () => { state = (state + 0x6D2B79F5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz';
  const timed = (prefix, ms) => { let time = ''; for (let i = 0, n = Math.floor(ms); i < 9; i += 1) { time = ALPHABET[n % 32] + time; n = Math.floor(n / 32); } let tail = ''; for (let i = 0; i < 8; i += 1) tail += ALPHABET[Math.floor(rnd() * 32)]; return `${prefix}_${time}${tail}`; };
  const pool = Array.from({ length: 9000 }, (_, i) => `job ${i} line ${Math.floor(rnd() * 1e6)} value ${rnd().toFixed(9)} "${['open', 'closed', 'waiting', 'checked'][i % 4]}" done`).join('\n');
  const text = (chars) => { const from = Math.floor(rnd() * (pool.length - chars)); return pool.slice(from, from + chars); };
  const between = (from, to) => from + Math.floor(rnd() * (to - from));

  const made = new Map(); // run id -> what the driver knows of a run
  const stays = new Map(); // run id -> Map(step id -> hash): steps that must never go
  const whole = new Map(); // the same with every step, for runs that must stay whole
  const files = new Map(); // file id -> the time of its mark
  const agentNames = () => [...BUSY, 'Quiet', 'Still'];

  function statements(db) {
    let mark;
    return {
      run: db.prepare("INSERT INTO runs (rowid, id, agent_id, conversation_id, trigger, engine, model, effort, status, started_at, ended_at, input_tokens, output_tokens, cost_usd, summary, split_id) VALUES (?, ?, ?, ?, 'message', 'fake', 'made-up', 'high', 'done', ?, ?, ?, ?, ?, ?, ?)"),
      item: db.prepare('INSERT INTO run_items (rowid, id, run_id, seq, kind, name, data, effect_status, idem_key, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
      file: db.prepare("INSERT OR IGNORE INTO files (id, name, mime, size, created_at, refs) VALUES (?, 'shell.exec-output.txt', 'text/plain', ?, ?, 0)"),
      mark: { run: (...row) => (mark ??= db.prepare("INSERT OR IGNORE INTO tool_outputs (file_id, item_id, at) VALUES (?, '', ?)")).run(...row) }, // the build before the update has no such table
      pages: db.prepare('PRAGMA page_count'), free: db.prepare('PRAGMA freelist_count'),
    };
  }
  const usedBy = (st) => (Number(Object.values(st.pages.get())[0]) - Number(Object.values(st.free.get())[0])) * 4096;

  function store(st, at) { // a stored full text of its own, as the app keeps one for an answer over 4,000 characters
    const body = Buffer.from(`${randomBytes(12).toString('hex')}\n${text(rnd() < 0.2 ? between(9000, 16000) : 4040)}`); const id = sha(body);
    const dir = path.join(BLOBS, id.slice(0, 2), id.slice(2, 4)); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, id), body);
    st.file.run(id, body.length, Math.floor(at)); st.mark.run(id, Math.floor(at)); files.set(id, Math.floor(at));
    return id;
  }

  /** One turn: its steps in order, in the shape the app writes. More than half of the bytes are what tools answered. */
  function steps(run, { blocks, real, st }) {
    const rows = []; const span = (run.ended - run.started) / (blocks * 3 + 1);
    const add = (kind, name, data, effect = 'none', idem = null) => { const seq = rows.length + 1; const at = Math.floor(run.started + span * seq); rows.push({ id: timed('ri', at), seq, kind, name, data: JSON.stringify(data), effect_status: effect, idem_key: idem, created_at: at }); return rows.at(-1); };
    for (let i = 0; i < blocks; i += 1) {
      const callId = `call_${run.id.slice(-8)}_${i}`; const opened = i === 0 && run.special === 'opened'; const name = opened ? 'knowledge.open' : ['shell.exec', 'files.read', 'web.fetch'][i % 3];
      add('reasoning', null, { summary: text(between(300, 900)) });
      add('tool_call', name, { callId, args: { command: text(between(200, 1100)) } }, run.special === 'unknown' && i === 1 ? 'unknown' : 'none', `${run.id}:${callId}`);
      const capped = rnd() < 0.4; const answer = capped ? `${text(4000)}… [${between(200, 30000)} more chars]` : text(between(200, 2800));
      const at = Math.floor(run.started + span * (rows.length + 1));
      const blob = capped ? (real ? store(st, at) : randomBytes(32).toString('hex')) : undefined;
      add('tool_result', name, { callId, ok: true, preview: answer.slice(0, 600), blobIds: [], output: { content: [{ type: 'text', text: answer }], isError: false }, ...(blob ? { outputChars: 4000 + between(200, 30000), outputBlob: blob } : {}) }, 'none', `${run.id}:${callId}:result`);
    }
    add('note', 'Answer', { answer: true, text: text(between(200, 900)) });
    return rows;
  }

  let firstRun = true; let firstItem = true;
  /** Turns side by side: their steps lie in the database in the order of time, so those of one turn are spread over many pages. */
  function wave(st, from, to, list, real) {
    const at = Math.floor(from); const end = Math.floor(from + Math.max(MIN, Math.min(20 * MIN, (to - from) * 0.9)));
    const runs = list.map((one, i) => ({ ...one, id: timed('run', at + i), started: at + i, ended: end + i }));
    let bytes = 0;
    const all = runs.map((run) => {
      const agent = agents[run.agent];
      st.run.run(firstRun ? FRONT : null, run.id, agent.id, agent.chat, run.started, run.ended, between(20_000, 200_000), between(500, 9000), Math.round(rnd() * 1e6) / 1e6 + 0.0001, `Piece ${run.id.slice(-6)}`, run.split ?? null); firstRun = false;
      const rows = steps(run, { blocks: run.blocks ?? between(18, 31), real, st }); const own = rows.reduce((sum, row) => sum + row.data.length + 230, 0); bytes += own + 350;
      const keep = new Map(); for (const row of rows) if (row.name === 'Answer' || row.effect_status === 'unknown' || (row.kind === 'tool_call' && row.name === 'knowledge.open')) keep.set(row.id, hashOf(row));
      if (run.special === 'kept') { // the call an agent kept, and its answer
        const pair = rows.filter((row) => row.kind.startsWith('tool_')).slice(6, 8); keptCalls.push(pair[0].id); for (const row of pair) keep.set(row.id, hashOf(row));
      }
      if (['Quiet', 'Still'].includes(run.agent) || ['open', 'moved'].includes(run.special)) whole.set(run.id, new Map(rows.map((row) => [row.id, hashOf(row)])));
      stays.set(run.id, keep); made.set(run.id, { id: run.id, agent: run.agent, special: run.special ?? null, ended: run.ended, stay: keep.size, rows: rows.length, bytes: own, real: false });
      return rows;
    });
    for (let i = 0, any = true; any; i += 1) { any = false; for (let r = 0; r < all.length; r += 1) { const row = all[r][i]; if (!row) continue; any = true; st.item.run(firstItem ? FRONT : null, row.id, runs[r].id, row.seq, row.kind, row.name, row.data, row.effect_status, row.idem_key, row.created_at); firstItem = false; } }
    return bytes;
  }
  const keptCalls = [];

  /** Work spread evenly over a time until the database has grown by so many bytes. */
  function work(db, { from, to, bytes, real = false, extra = [], each = 20 }) {
    const st = statements(db); const begun = usedBy(st); let own = 0; let ratio = 1.1; let t = from; let waves = 0; let open = false; const due_ = [...extra].sort((a, b) => a.at - b.at); let runs = 0;
    const commit = () => { if (open) db.exec('COMMIT'); open = false; };
    while (t < to) {
      if (!open) { db.exec('BEGIN IMMEDIATE'); open = true; }
      while (due_.length && due_[0].at <= t) { const one = due_.shift(); own += wave(st, t, t + 10 * MIN, [one], real); runs += 1; }
      waves += 1; const special = (i) => (i === 0 && waves % 25 === 0 ? 'opened' : i === 1 && waves % 40 === 0 ? 'unknown' : i === 3 && keepAt.length && t >= keepAt[0] ? (keepAt.shift(), 'kept') : undefined); // Dan is the fourth
      const list = BUSY.map((agent, i) => ({ agent, special: special(i) }));
      const guess = Math.max(MIN, ((to - from) * 1_050_000 * ratio) / bytes); const mine = wave(st, t, t + guess, list, real); own += mine; runs += list.length;
      t += Math.max(1000, ((to - from) * mine * ratio) / bytes);
      if (waves % each === 0) { commit(); const now = usedBy(st) - begun; if (own > 20_000_000) ratio = now / own; }
    }
    commit(); return { waves, runs, grown: usedBy(st) - begun };
  }
  const keepAt = [];
  const openDb = (closed) => { const db = new DatabaseSync(DB, { timeout: 8000 }); db.exec(`PRAGMA synchronous = ${closed ? 'OFF' : 'NORMAL'}; PRAGMA cache_size = -200000; PRAGMA foreign_keys = OFF`); return db; };
  const disk = () => { const at = fs.statfsSync(DATA); return at.bavail * at.bsize; };

  // ---------------------------------------------------------------- what is there

  const usedNow = () => read((db) => (count(db, 'PRAGMA page_count') - count(db, 'PRAGMA freelist_count')) * count(db, 'PRAGMA page_size'));
  const kvOf = (db, ns, key) => { const row = db.prepare('SELECT value FROM kv WHERE ns = ? AND key = ?').get(ns, key); try { return row && JSON.parse(row.value); } catch { return row?.value; } };
  const lineHash = new Map(); // a made-up turn's own line: tokens, costs, summary
  const answersOf = "kind = 'note' AND name IN ('Answer', 'To my origin') OR effect_status IN ('unknown', 'pending') OR (kind = 'tool_call' AND name = 'knowledge.open')";

  function look(before) {
    return read((db) => {
      const rows = new Map(db.prepare('SELECT run_id, COUNT(*) AS n FROM run_items GROUP BY run_id').all().map((row) => [row.run_id, row.n]));
      const newest = new Set(); for (const { id } of db.prepare('SELECT id FROM agents').all()) for (const run of db.prepare('SELECT id FROM runs WHERE agent_id = ? AND split_id IS NULL ORDER BY started_at DESC, rowid DESC LIMIT 60').all(id)) newest.add(run.id);
      const open = new Set(db.prepare("SELECT r.id FROM runs r JOIN splits s ON s.id = r.split_id JOIN split_groups g ON g.id = s.group_id WHERE g.status IN ('pending', 'running', 'settled')").all().map((run) => run.id));
      const kept = new Set(); for (const { value } of db.prepare("SELECT value FROM kv WHERE ns = 'fold'").all()) { const fold = JSON.parse(value); for (const id of [...(fold.keep ?? []), ...Object.keys(fold.rewritten ?? {})]) kept.add(id); }
      const runs = new Map(); const wrong = [];
      for (const row of db.prepare(`SELECT id, agent_id, status, started_at, ended_at, input_tokens, output_tokens, cost_usd, summary, split_id FROM runs WHERE NOT (rowid BETWEEN ? AND ?)`).iterate(historyFrom, historyTo)) {
        let known = made.get(row.id);
        if (known) { const hash = sha(JSON.stringify(Object.values(row))).slice(0, 16); if (!lineHash.has(row.id)) lineHash.set(row.id, hash); else if (lineHash.get(row.id) !== hash) wrong.push({ run: row.id, why: 'the line of the turn (tokens, costs) changed' }); } else {
          const ended = row.ended_at !== null && !['running', 'queued'].includes(row.status) ? row.ended_at : null; const own = db.prepare(`SELECT id, seq, kind, name, data, effect_status, (${answersOf}) AS stay FROM run_items WHERE run_id = ?`).all(row.id);
          const calls = new Set(own.filter((one) => kept.has(one.id)).map((one) => JSON.parse(one.data).callId)); const must = own.filter((one) => one.stay || kept.has(one.id) || (one.kind.startsWith('tool_') && calls.has(JSON.parse(one.data).callId)));
          if (!stays.has(row.id) || ended === null) stays.set(row.id, new Map(must.map((one) => [one.id, hashOf(one)])));
          known = { id: row.id, ended, stay: stays.get(row.id).size, bytes: own.reduce((sum, one) => sum + one.data.length + 230, 0), real: true };
        }
        const protect = newest.has(row.id) ? 'one of the newest 60 turns' : open.has(row.id) ? 'part of an open group' : known.special === 'moved' ? 'part of a group that moved' : known.ended === null ? 'its turn has not ended' : null;
        runs.set(row.id, { id: row.id, ended: known.ended, protect, real: known.real, stay: known.stay, bytes: known.bytes, rows: rows.get(row.id) ?? 0, agent: known.agent, special: known.special });
      }
      // The steps that must stay are looked at by themselves wherever something went.
      const fetch = db.prepare('SELECT id, seq, kind, name, data, effect_status FROM run_items WHERE run_id = ?');
      for (const run of runs.values()) {
        const old = before?.runs.get(run.id); if (!old || old.rows <= run.rows) continue;
        const here = new Map(fetch.all(run.id).map((row) => [row.id, hashOf(row)])); const lost = [...stays.get(run.id)].filter(([id, hash]) => here.get(id) !== hash);
        if (lost.length) wrong.push({ run: run.id, special: run.special, why: `${lost.length} steps that must stay are gone or changed` });
      }
      for (const id of before?.runs.keys() ?? []) if (!runs.has(id)) wrong.push({ run: id, why: 'the turn itself is gone' });
      const cards = new Set(db.prepare('SELECT id FROM files').all().map((row) => row.id));
      let youngFiles = 0; const now = clockNow(); let goneFiles = 0; for (const [id, at] of files) if (!cards.has(id)) { goneFiles += 1; if (now - at < 3 * DAY) youngFiles += 1; else files.delete(id); }
      if (youngFiles) wrong.push({ why: `${youngFiles} stored full texts younger than 3 days are gone` });
      const walk = kvOf(db, 'tool_outputs', 'walk');
      return { runs, wrong, goneFiles, numbers: { rows: [...rows.values()].reduce((a, b) => a + b, 0), runs: runs.size, files: cards.size, used: (count(db, 'PRAGMA page_count') - count(db, 'PRAGMA freelist_count')) * 4096, file: size(DB) }, resume: kvOf(db, 'privacy', 'traces.resume') ?? null, whole: Boolean(walk?.whole) };
    });
  }

  // ---------------------------------------------------------------- why a round is fast or slow

  // Looked at from outside before each round: what SQLite believes about the size of the table (sqlite_stat1), the way it takes to the newest
  // step, which the cleanup asks for twice for every 15 steps it removes (files/tool-outputs.ts, tail()), and what waits in the WAL.
  // The driver sees in the source under test which hints the queries carry, and asks for their plan in the same words.
  const source = (file) => { try { return fs.readFileSync(path.join(NEW, 'src/runtime', file), 'utf8'); } catch { return ''; } };
  const HINTS = results.hints = { tail: source('files/tool-outputs.ts').includes('FROM run_items NOT INDEXED'), calls: source('privacy/traces.ts').includes('FROM run_items INDEXED BY run_items_run WHERE run_id = ? AND id IN') };
  const TAIL = `SELECT rowid AS row, id FROM run_items ${HINTS.tail ? 'NOT INDEXED ' : ''}WHERE rowid <= ? ORDER BY rowid DESC LIMIT 1`;
  const CALLS = `SELECT id, data ->> '$.callId' AS call FROM run_items ${HINTS.calls ? 'INDEXED BY run_items_run ' : ''}WHERE run_id = ? AND id IN (SELECT value FROM json_each(?))`;
  // The delete of one batch (privacy/traces.ts, clear()), only its plan: the outer part must go to its 15 rows, not read the whole table for them.
  const REMOVE = `DELETE FROM run_items WHERE rowid IN (SELECT rowid FROM run_items WHERE run_id = ? AND rowid <= ? AND NOT (kind = 'note' AND name IS NOT NULL AND name IN (?, ?))
    AND NOT (kind = 'tool_call' AND name IS NOT NULL AND name = 'knowledge.open') AND coalesce(effect_status, 'none') NOT IN ('pending', 'unknown') ORDER BY seq LIMIT ?)`;
  // The repaired build chooses the rows first and deletes each by its number; the driver sees in its source which of the two it has.
  const REPAIRED = source('privacy/traces.ts').includes("'DELETE FROM run_items WHERE rowid = ?'"); results.repairedDelete = REPAIRED;
  const removePlan = (db, end) => { const plan = (sql, ...values) => db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...values).map((row) => row.detail).join(' | '); if (!REPAIRED) return plan(REMOVE, 'none', end, 'a', 'b', 15); const choose = plan(REMOVE.slice(REMOVE.indexOf('(SELECT') + 1, -1), 'none', end, 'a', 'b', 15); const drop = plan('DELETE FROM run_items WHERE rowid = ?', end); return /^SCAN/.test(choose) ? choose : `${drop} | ${choose}`; };
  const statistics = (db) => (count(db, "SELECT COUNT(*) FROM sqlite_schema WHERE name = 'sqlite_stat1'") ? db.prepare('SELECT tbl, idx, stat FROM sqlite_stat1 ORDER BY tbl, idx').all() : []);
  const way = () => read((db) => { const end = Number(db.prepare('SELECT max(rowid) AS r FROM run_items').get().r); const plan = db.prepare(`EXPLAIN QUERY PLAN ${TAIL}`).all(end).map((row) => row.detail).join(' | '); const ask = db.prepare(TAIL); ask.get(end); const from = performance.now(); ask.get(end); return { knownRows: Math.max(0, ...statistics(db).filter((row) => row.tbl === 'run_items').map((row) => Number(row.stat.split(' ')[0]))), walMB: mb(size(`${DB}-wal`)), remove: removePlan(db, end), calls: db.prepare(`EXPLAIN QUERY PLAN ${CALLS}`).all('none', '[]').map((row) => row.detail).join(' | '), plan, direct: !/TEMP B-TREE/.test(plan), ms: Math.round((performance.now() - from) * 100) / 100 }; });
  const proc = (file) => { try { return fs.readFileSync(`/proc/${file}`, 'utf8'); } catch { return ''; } };
  const waitingMB = () => { const text = proc('meminfo'); const kb = (key) => Number(new RegExp(`^${key}: +(\\d+)`, 'm').exec(text)?.[1] ?? 0); return text ? Math.round((kb('Dirty') + kb('Writeback')) / 102.4) / 10 : null; }; // written, but not on the disk yet
  const spent = () => { const pid = d.rt()?.child.pid; const stat = pid && proc(`${pid}/stat`); if (!stat) return null; const own = stat.slice(stat.lastIndexOf(')') + 2).split(' '); const io = proc(`${pid}/io`); const bytes = (key) => Number(new RegExp(`^${key}: (\\d+)`, 'm').exec(io)?.[1] ?? 0); return { cpuMs: (Number(own[11]) + Number(own[12])) * 10, readMB: mb(bytes('read_bytes')), writtenMB: mb(bytes('write_bytes')) }; };
  /** What the runtime itself does while it cleans up: its functions by their own time, each with who called it. Node opens its inspector on SIGUSR1, so the app under test stays as it is. */
  async function profiler() {
    const pid = d.rt()?.child.pid; if (!pid || process.platform !== 'linux') return async () => null;
    try {
      process.kill(pid, 'SIGUSR1'); let target; for (let i = 0; i < 50 && !target; i += 1) { await sleep(100); target = await fetch('http://127.0.0.1:9229/json/list').then((answer) => answer.json()).then((list) => list[0]?.webSocketDebuggerUrl).catch(() => undefined); }
      if (!target) throw new Error('no inspector'); const socket = new WebSocket(target); await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('no connection to the inspector')); });
      let asked = 0; const open = new Map(); socket.onmessage = (event) => { const said = JSON.parse(event.data); open.get(said.id)?.(said.result ?? { error: said.error }); open.delete(said.id); }; const ask = (method, params = {}) => new Promise((resolve) => { asked += 1; open.set(asked, resolve); socket.send(JSON.stringify({ id: asked, method, params })); });
      await ask('Profiler.enable'); await ask('Profiler.setSamplingInterval', { interval: 1000 }); await ask('Profiler.start');
      return async () => { const { profile } = await ask('Profiler.stop'); socket.close(); return summed(profile); };
    } catch (error) { return async () => ({ error: error.message }); }
  }
  function summed(profile) {
    const nodes = new Map(profile.nodes.map((node) => [node.id, node])); for (const node of profile.nodes) for (const child of node.children ?? []) nodes.get(child).parent = node.id;
    const own = new Map(); profile.samples.forEach((id, i) => own.set(id, (own.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0) / 1000)); const texts = new Map();
    const lineOf = ({ url, lineNumber, columnNumber }) => { if (!url.startsWith('file:')) return ''; if (!texts.has(url)) { try { texts.set(url, fs.readFileSync(new URL(url), 'utf8').split('\n')); } catch { texts.set(url, []); } } return (texts.get(url)[lineNumber] ?? '').slice(columnNumber, columnNumber + 260).trim(); };
    const sums = new Map(); for (const [id, ms] of own) { const chain = []; for (let node = nodes.get(id); node && chain.length < 6; node = nodes.get(node.parent)) chain.push(node.callFrame); const key = chain.map((one) => `${one.functionName || '(no name)'}:${one.lineNumber + 1}`).join(' < '); const sum = sums.get(key) ?? { ms: 0, chain }; sum.ms += ms; sums.set(key, sum); }
    const top = [...sums].sort((a, b) => b[1].ms - a[1].ms).slice(0, 14); return { allMs: Math.round([...own.values()].reduce((a, b) => a + b, 0)), top: top.map(([who, { ms, chain }]) => ({ ms: Math.round(ms), who, source: chain.slice(0, 5).map(lineOf).filter(Boolean).slice(0, 4) })) };
  }
  const less = (after, before) => (after && before ? Object.fromEntries(Object.keys(after).map((key) => [key, Math.round((after[key] - before[key]) * 10) / 10])) : null);

  // ---------------------------------------------------------------- one round

  let last; let n = 0; let historyFrom = -2; let historyTo = -1; let wrongRounds = 0;
  function judge(row, before, after, { traceDays, clock, usedBefore }) {
    const runs = [...after.runs.values()].map((run) => ({ ...run, before: before.runs.get(run.id)?.rows ?? made.get(run.id)?.rows ?? run.rows, after: run.rows }));
    const facts = { traceDays, clock, clockEnd: clockNow(), usedBefore, usedAfter: after.numbers.used, runs };
    const seen = checkRound(facts); const wrong = [...seen.wrong, ...after.wrong]; const madeUp = runs.filter((run) => !run.real); const left = due({ traceDays, clock, used: after.numbers.used, runs: madeUp });
    Object.assign(row, { rowsGone: seen.rows, madeUpGone: madeUp.reduce((sum, run) => sum + Math.max(0, run.before - run.after), 0), kinds: seen.kinds, usedAfterMB: mb(after.numbers.used), slackMB: mb(seen.slack), partial: seen.partial, filesGone: after.goneFiles, left: { runs: left.runs, mb: mb(left.bytes) }, cut: after.resume !== null, whole: after.whole, wrong: wrong.length });
    if (wrong.length) { wrongRounds += 1; results.violations.push({ round: row.n, label: row.label, wrong: wrong.slice(0, 40), more: Math.max(0, wrong.length - 40) }); say(`WRONG in round ${row.n}`, wrong.slice(0, 4)); }
    return { facts, seen };
  }

  /** load: so many bytes of new work first, as a team writes them in the hour before. starter: false only watches (after a start). */
  async function round(label, { advance = 61 * MIN, load = 0, kill = false, starter = true, quick = false, profile = false } = {}) {
    if (d.offset() + advance > 48 * DAY) throw new Error('the clock would go too far: at 90 days other rules begin'); // the oldest work is 41 days old at the start
    await setOffset(d.offset() + advance); n += 1; const traceDays = await traceSetting(); const row = { n, label, traceDays, clock: new Date(clockNow()).toISOString().slice(0, 16) };
    const before = last; const usedAtRest = usedNow();
    if (load) { const from = performance.now(); const db = openDb(false); try { const now = clockNow(); const grown = work(db, { from: now - 60 * MIN, to: now - 5 * MIN, bytes: load, real: true, each: 1 }); row.newMB = mb(grown.grown); row.newRuns = grown.runs; row.putInMs = Math.round(performance.now() - from); } finally { db.close(); } }
    const newestRow = read((db) => Number(db.prepare('SELECT max(rowid) AS r FROM run_items').get().r));
    const usedBefore = usedNow(); row.usedBeforeMB = mb(usedBefore); const logAt = size(LOG); const clock = clockNow(); row.how = { ...way(), waitingMB: waitingMB() }; const stopProfile = profile ? await profiler() : undefined; const spentBefore = spent(); const enough = 15_000_000 + (kill ? older() : 0); const stopSampler = quick ? undefined : sampler(); if (!quick) await sleep(300);
    const peek = new DatabaseSync(DB, { readOnly: true }); peek.exec('PRAGMA busy_timeout = 8000'); const pages = peek.prepare('PRAGMA page_count'); const free = peek.prepare('PRAGMA freelist_count');
    const used = () => (Number(Object.values(pages.get())[0]) - Number(Object.values(free.get())[0])) * 4096;
    if (starter) await turn(agents.Starter, `Round ${n}: ${label}`);
    const from = performance.now(); let lowest = used(); const top = lowest; row.usedBytes = { before: usedBefore, afterTheFirstTurn: top }; let first = null; let lastChange = 0; let readMs = null; let probe;
    while (performance.now() - from < 45_000) {
      const ms = performance.now() - from; const now = used();
      if (now < lowest) { first ??= ms; lastChange = ms; lowest = now; }
      if (readMs === null) { const walk = kvOf(peek, 'tool_outputs', 'walk'); if (walk?.whole && walk.row >= newestRow || (first !== null && walk?.whole)) readMs = ms; }
      if (kill && top - now >= enough) break;
      if (!probe && !quick && ms > 1500 && !kill) { const asked = performance.now(); probe = turn(agents.Gus, `A question while it cleans up. ${long()}`).then(() => Math.round(performance.now() - asked)); probe.catch(() => undefined); }
      if (ms > 22_000 && ms - lastChange > 2500) break;
      await sleep(kill ? 20 : 200);
    }
    if (kill) {
      const exited = new Promise((resolve) => { d.rt().child.once('exit', resolve); }); d.rt().child.kill('SIGKILL'); await exited; peek.close(); await stopSampler?.().catch(() => undefined); d.rt().client.close(); d.waiting.clear();
      row.killedAfterMs = Math.round(performance.now() - from); say('runtime killed in the middle of a size round', { afterMs: row.killedAfterMs, goneMB: mb(top - lowest) });
      const checked = read((db) => db.prepare('PRAGMA quick_check').all().map((one) => Object.values(one)[0])); row.quickCheck = checked.slice(0, 3);
    } else {
      row.turnMeanwhileMs = await probe; peek.close(); row.answers = await stopSampler?.(); row.readMs = readMs === null ? null : Math.round(readMs); row.firstChangeMs = first === null ? null : Math.round(first); row.lastChangeMs = Math.round(lastChange); row.spent = less(spent(), spentBefore); if (stopProfile) { (results.profiles ??= {})[`round ${n}, ${label}`] = await stopProfile(); }
    }
    const after = look(before); row.usedBytes.after = after.numbers.used; const { facts } = judge(row, before, after, { traceDays, clock, usedBefore });
    row.goneMB = mb(Math.max(0, usedBefore - after.numbers.used)); row.rows = after.numbers.rows; row.files = after.numbers.files;
    const log = logFrom(logAt); row.log = log.filter((line) => /clean|remov|output|trace/i.test(line.msg ?? '')).map((line) => `${line.msg} ${JSON.stringify(line.data ?? {})}`).slice(0, 8);
    row.loud = log.filter((line) => ['warn', 'error'].includes(line.level)).map((line) => `${line.level} ${line.msg} ${JSON.stringify(line.data ?? {}).slice(0, 160)}`).slice(0, 5);
    const group = read((db) => ({ status: db.prepare('SELECT status FROM split_groups WHERE id = ?').get(results.openGroup).status, parts: db.prepare("SELECT s.title, s.status, s.error, (SELECT COUNT(*) FROM runs r WHERE r.split_id = s.id AND r.status != 'done') AS cut FROM splits s WHERE s.group_id = ? ORDER BY s.idx").all(results.openGroup) }));
    row.openGroup = `${group.status}: ${group.parts.filter((one) => one.status !== 'pending').map((one) => `${one.title} ${one.status}, cut off ${one.cut} times${one.error ? ` (${one.error})` : ''}`).join('; ')}`;
    row.sinceLastMB = mb(after.numbers.used - usedAtRest); last = after; results.rounds.push(row); save(); table();
    say(`round ${n} "${label}"`, { usedMB: `${row.usedBeforeMB} -> ${row.usedAfterMB}`, rowsGone: row.rowsGone, kinds: Object.fromEntries(Object.entries(row.kinds).map(([key, value]) => [key, value.runs])), newest: [row.how.knownRows, row.how.direct ? 'direct' : 'whole table', row.how.ms], spent: row.spent, waitingMB: row.how.waitingMB, change: [row.firstChangeMs, row.lastChangeMs], cut: row.cut, left: row.left, files: row.filesGone, answers: row.answers && [row.answers.median, row.answers.max], turn: row.turnMeanwhileMs, group: row.openGroup, wrong: row.wrong });
    if (!['pending', 'running', 'settled'].includes(group.status)) throw new Error(`the open group closed, so the run cannot prove that its parts stay: ${row.openGroup}`);
    if (wrongRounds >= 4) throw new Error('four rounds went wrong');
    if (kill) { await start(NEW, 'after a hard end in the middle of a size round'); await round('what the start after the hard end does', { advance: 0, starter: false, quick: true }); }
    if (!kill) lastFacts = facts; return row;
  }
  const ARMS = ['30 days, statistics as before the fill', '30 days, after a clean stop', '30 days, only the small statistics put back', '30 days, small statistics and an index newer than they are'];
  const older = () => due({ traceDays: 30, clock: clockNow() + 61 * MIN, used: 1_500_000_000, runs: [...last.runs.values()].map((run) => ({ ...run, after: run.rows })) }).bytes; // over 7 days and still there
  let lastFacts; // of the newest round, for the look at rest and for the two wrong beliefs

  /** Hour after hour until two rounds found nothing and none was cut short. The driver's own turns do not count here: each one pushes an older one out of the newest 60, so a few steps go every hour. */
  async function untilRest(label, { first = 61 * MIN, killWhen } = {}) {
    let empty = 0; let advance = first; let rounds = 0; let killed = false; const stage = { label, from: n + 1 };
    while (empty < 2 && rounds < (TRIAL ? 14 : MOST)) {
      const kill = Boolean(killWhen && !killed && killWhen()); if (kill) killed = true;
      const row = await round(label, { advance, kill }); advance = 61 * MIN; rounds += 1; empty = !row.madeUpGone && !row.cut && row.whole && !kill ? empty + 1 : 0;
    }
    Object.assign(stage, { to: n, rest: empty >= 2, usedMB: mb(last.numbers.used) });
    // The turns of a round go on writing after the clean-up asked for the size. If they alone lift the database over a limit, the next round has to take the next run, and then it has to be at rest.
    const atRest = () => ({ traceDays: lastFacts.traceDays, clock: lastFacts.clock, used: last.numbers.used, runs: lastFacts.runs.filter((run) => !run.real) }); let decided;
    if (stage.rest && onTheLine(atRest())) { const over = last.numbers.used; const row = await round(label); row.onTheLine = true; decided = checkLine(lastFacts); stage.onTheLine = { restedAtBytes: over, bytesOfThatRound: results.rounds.at(-2).usedBytes, nextRound: n, stepsGone: row.madeUpGone, endsAtBytes: last.numbers.used }; Object.assign(stage, { to: n, usedMB: mb(last.numbers.used) }); say(`a hair over the limit at rest, so one more round: ${label}`, stage.onTheLine); }
    if (stage.rest) { const wrong = decided ?? checkRest(atRest()); if (wrong.length) { stage.wrong = wrong; results.violations.push({ label: `${label}, at rest`, wrong }); say(`WRONG at rest: ${label}`, wrong); } }
    results.stages[label] = stage; save(); return stage;
  }

  // ---------------------------------------------------------------- the company

  const T = () => Date.now(); // the clock stands at the real time while the big fill runs
  async function company() {
    results.disk = { start: mb(disk()) };
    await setOffset(-41 * DAY); await start(OLD, 'the build before the update');
    await call('settings.update', { onboarding: { completed: true, step: 'done' }, profile: { name: 'Test Person', company: 'Test Company' } }); await traceDaysTo(0);
    for (const name of [...agentNames(), 'Starter', 'Gus']) await newAgent(name); await subscribe();
    for (const name of BUSY) await turn(agents[name], `A real turn. ${long()} ${long()}`);
    const hang = (i) => `[[hang:wait-${i} {"command":"wait-for-figures"}]]`; // a name of its own for each, see drive.mjs
    const parts = { closed: [{ title: 'Left', brief: `Collect. ${long(200)}` }, { title: 'Right', brief: `Collect. ${long(200)}` }], open: [{ title: 'Collect', brief: `Collect the figures. ${long(220)}` }, ...Array.from({ length: 9 }, (_, i) => ({ title: `Wait ${i + 1}`, brief: `Wait for the figures. ${hang(i + 1)}`, after: [i + 1] }))] };
    const groups = {};
    for (const name of ['closed', 'open']) {
      await quiet(agents.Cleo); const before = new Set(read((db) => db.prepare('SELECT id FROM split_groups').all()).map((one) => one.id)); await turn(agents.Cleo, `Split it. [[tool:agents.split ${nested({ goal: `Figures, ${name}`, parts: parts[name] })}]]`);
      groups[name] = read((db) => db.prepare('SELECT id FROM split_groups').all()).find((one) => !before.has(one.id)).id;
      const now = () => read((db) => ({ group: db.prepare('SELECT status FROM split_groups WHERE id = ?').get(groups[name]).status, parts: db.prepare('SELECT id, status FROM splits WHERE group_id = ? ORDER BY idx').all(groups[name]) }));
      const ready = (one) => (name === 'closed' ? !['pending', 'running', 'settled'].includes(one.group) : one.parts[0].status === 'done' && one.parts[1].status === 'running');
      for (let i = 0; i < 300 && !ready(now()); i += 1) await sleep(200); if (!ready(now())) throw new Error(`the ${name} group is ${JSON.stringify(now())}`);
      groups[`${name}Part`] = now().parts[0].id; say(`group ${name}`, now().group);
    }
    results.openGroup = groups.open;
    const keptOne = await output(agents.Dan, 'This one I need again.'); const other = await output(agents.Dan, 'This one I do not.');
    await turn(agents.Dan, `[[tool:compact ${JSON.stringify({ handover: 'I hand over to myself. The first list of figures stays in my context, because I compare every later list with it. The second list was a trial. Next step: go on with the daily pieces, one after the other, and compare each of them with the first list.', hideBefore: other.callItem, keep: [keptOne.callItem] })}]]`);
    const fold = read((db) => db.prepare("SELECT key, value FROM kv WHERE ns = 'fold'").all()).find((row) => row.key.startsWith(`${agents.Dan.id}|`)); if (!fold || !(JSON.parse(fold.value).keep ?? []).includes(keptOne.callItem)) throw new Error('the kept call is not in the fold');
    await sleep(2000); await stop(); await setOffset(0);

    // The app is closed: 40 days of work, put in before the update, as the real company's rows were there before it.
    const now = T(); const from = performance.now(); const db = openDb(true); const ago = (days) => now - days * DAY; const grown = [];
    try {
      const page = count(db, 'PRAGMA page_size'); if (page !== 4096) throw new Error(`a page has ${page} bytes`);
      const moved = 'sgr_mvd00001'; const movedPart = 'spl_mvd00001';
      db.prepare("INSERT INTO split_groups (id, agent_id, parent_run_id, thread, goal, status, created_at, ended_at, gathered_at) VALUES (?, ?, 'run_p', 'main', 'A group that moved', 'gathered', ?, ?, ?)").run(moved, agents.Cleo.id, ago(13), ago(11), ago(11));
      db.prepare("INSERT INTO splits (id, group_id, agent_id, idx, title, brief, status, error, created_at, ended_at) VALUES (?, ?, ?, 0, 'Part', 'Collect.', 'stopped', ?, ?, ?)").run(movedPart, moved, agents.Cleo.id, MOVED, ago(13), ago(11));
      const extra = [];
      for (let i = 0; i < 70; i += 1) { extra.push({ at: ago(39 - i * 0.01), agent: 'Quiet', blocks: 20 }); extra.push({ at: ago(5.6 - i * 0.012), agent: 'Still', blocks: 20 }); }
      for (const day of [35, 12, 12, 5, 5]) { extra.push({ at: ago(day), agent: 'Cleo', split: groups.openPart, special: 'open' }); extra.push({ at: ago(day), agent: 'Cleo', split: groups.closedPart, special: 'closed' }); if (day < 30) extra.push({ at: ago(day), agent: 'Cleo', split: movedPart, special: 'moved' }); }
      keepAt.push(ago(38), ago(12), ago(6.5), ago(5));
      for (const [older, younger, bytes] of [[40, 30, 50e6], [30, 7, 400e6], [7, 3, REPAIRED ? 3800e6 : 1000e6], [3, 0.005, 1200e6]]) {
        const some = work(db, { from: ago(older), to: ago(younger), bytes, extra: extra.filter((one) => one.at < ago(younger) && one.at >= ago(older)) }); grown.push({ days: `${older} to ${younger}`, mb: mb(some.grown), runs: some.runs }); say(`filled ${older} to ${younger} days ago`, grown.at(-1));
      }
      const value = JSON.parse(fold.value); value.keep.push(...keptCalls); db.prepare("UPDATE kv SET value = ? WHERE ns = 'fold' AND key = ?").run(JSON.stringify(value), fold.key); db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      const facts = db.prepare("SELECT COUNT(*) AS rows, avg(length(data)) AS chars, sum(CASE WHEN kind = 'tool_result' THEN length(data) ELSE 0 END) * 1.0 / sum(length(data)) AS results FROM run_items").get();
      results.fill = { segments: grown, seconds: Math.round((performance.now() - from) / 1000), rows: facts.rows, averageChars: Math.round(facts.chars), shareOfToolResults: Math.round(facts.results * 100) / 100, usedMB: mb(usedBy(statements(db))), bytesPerRow: Math.round(usedBy(statements(db)) / facts.rows), keptCalls: keptCalls.length, turns: made.size };
    } finally { db.close(); }
    say('the company', results.fill); results.disk.filled = mb(disk());
    // The update takes a 0 under "Default: 90" for an old default and makes it 30 once (settings/read.ts, resources/updates.md). Here the 0
    // must hold from the first moment, so the file names the new default, as it does for somebody who set the 0 again after the update.
    const settings = path.join(DATA, 'settings.json'); const said = fs.readFileSync(settings, 'utf8'); const chosen = said.replace(/Default: 90([^\n]*\n\s*"traceDays": 0)/, 'Default: 30$1'); if (chosen === said) throw new Error('settings.json has no 0 under "Default: 90"'); fs.writeFileSync(settings, chosen);
    results.notes.push('Before the update the driver wrote "Default: 30" above the 0 in settings.json: under "Default: 90" the update makes a 0 to 30 once, on purpose.');
    await start(NEW, 'the update, with its copy of the database'); const backups = path.join(DATA, 'backups', 'pre-upgrade'); const copies = fs.existsSync(backups) ? fs.readdirSync(backups).filter((name) => name.endsWith('.db')) : [];
    results.updateCopyMB = copies.map((name) => mb(size(path.join(backups, name)))); if ((await traceSetting()) !== 0) throw new Error('the update changed traceDays 0');
    for (const name of copies) fs.rmSync(path.join(backups, name)); results.notes.push('The safety copy of the update was removed by the driver after the start, for room on the disk.');
    results.disk.afterUpdate = mb(disk()); await sleep(3000); last = look(); lastFacts = undefined; save();
    const now_ = read((db) => count(db, 'SELECT COUNT(*) FROM run_items')); if (now_ < results.fill.rows) throw new Error(`steps went at the update: ${results.fill.rows} -> ${now_}`);
  }

  /** The app is closed while rows are put in, and the clock moves before it starts again; what a start removes by itself is judged as a round of its own. */
  async function whileClosed(label, fn, advance = 0) {
    const days_ = await traceSetting(); await stop(); const db = openDb(true); let answer; try { answer = fn(db); db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); } finally { db.close(); }
    await setOffset(d.offset() + advance); await start(NEW, label); if ((await traceSetting()) !== days_) throw new Error('traceDays changed over a start'); await round(`after the start: ${label}`, { advance: 0, starter: false, quick: true }); return answer;
  }

  // ---------------------------------------------------------------- the stages

  async function stages() {
    await round('traceDays 0: nothing may go', { advance: 0 }); await round('traceDays 0: nothing may go');
    // At rest: within the hour after a round no other begins.
    const stopSampler = sampler(); await sleep(20_000); const answers = await stopSampler(); const turns = []; for (let i = 0; i < 5; i += 1) { const asked = performance.now(); await turn(agents.Gus, `A question while it rests. ${long()}`); turns.push(Math.round(performance.now() - asked)); await sleep(300); }
    results.rest = { usedMB: mb(usedNow()), answers, turnsMs: turns }; say('at rest', results.rest);

    // The same database, round after round: as the fill left it, after a clean stop, and with only the statistics from before put back. The fill put
    // a million steps in while the app was closed, so SQLite knows the tiny company before it; the app renews that only at a clean close (db/database.ts, close()).
    if (process.platform === 'linux') execFileSync('sync'); // what the fill and the update wrote is on the disk: a slow round is not waiting for that
    await traceDaysTo(30); const small = read(statistics); results.smallStatistics = small;
    await round(ARMS[0]); if (!REPAIRED) await round(ARMS[0], { profile: true });
    // A waiting part of the open group is put back after every clean stop, at most five times (splits/reconcile.ts, PUT_BACKS): with a sixth start
    // before the hard end it fails for good and the group closes. So the repaired build has its clean stop last, and the rounds after it go on from there.
    if (!REPAIRED) { await whileClosed('a clean stop, nothing put in', () => 0); await round(ARMS[1]); }
    await whileClosed('the small statistics again', (db) => { results.renewedStatistics = statistics(db); if (!results.renewedStatistics.length) return; db.exec('DELETE FROM sqlite_stat1'); for (const row of small) db.prepare('INSERT INTO sqlite_stat1 (tbl, idx, stat) VALUES (?, ?, ?)').run(row.tbl, row.idx, row.stat); }); await round(ARMS[2], { profile: !REPAIRED });
    if (REPAIRED) { await whileClosed('the same, one index newer than the statistics', (db) => { db.exec('DELETE FROM sqlite_stat1'); for (const row of small) if (row.idx !== 'run_items_pending') db.prepare('INSERT INTO sqlite_stat1 (tbl, idx, stat) VALUES (?, ?, ?)').run(row.tbl, row.idx, row.stat); }); await round(ARMS[3]); }
    await whileClosed(REPAIRED ? 'a clean stop, nothing put in' : 'a clean stop again, nothing put in', () => 0); if (REPAIRED) await round(ARMS[1]);
    await untilRest('30 days: down to 2 GB', { killWhen: () => older() < 150_000_000 }); // the hard end comes once only what is younger than 7 days is left to go
    if (results.stages['30 days: down to 2 GB'].rest) {
      const at = { traceDays: 30, clock: lastFacts.clock, used: last.numbers.used, runs: lastFacts.runs };
      results.controls['told that the limit were 1.5 GB, at rest'] = checkRest(at, { ...RULE, hard: 1_500_000_000 })[0]?.why ?? 'NOT RED';
    }
    const sized = results.rounds.find((row) => row.kinds.over3.runs > 0 && row.usedAfterMB < 2990); if (sized) results.controls['told that the limit were 3 GB, first round that took from 3 to 7 days and ended below it'] = checkRound({ traceDays: 30, clock: 0, clockEnd: 8 * DAY, usedBefore: sized.usedBeforeMB * 1e6, usedAfter: sized.usedAfterMB * 1e6, runs: [{ id: 'one', ended: 3 * DAY, protect: null, real: false, before: 75, after: 1, stay: 1, bytes: 130_000 }] }, { ...RULE, hard: 3_000_000_000 }).wrong[0]?.why ?? 'NOT RED';

    // A team that writes 700 MB a day: 2.9 such days while the app is closed, then the same each hour while it runs.
    const span = BURST_DAYS * DAY; await whileClosed('700 MB a day for some days', (db) => { const from = clockNow(); const some = work(db, { from, to: from + span, bytes: DAILY * BURST_DAYS, real: true }); results.burst = { ...some, grown: mb(some.grown), files: files.size }; say('700 MB a day put in', results.burst); }, span);
    results.disk.burst = mb(disk()); let caught = 0; let rounds = 0;
    while (caught < STEADY && rounds < MOST + STEADY) { const row = await round('700 MB a day', { load: HOURLY }); rounds += 1; caught = (caught > 0 || (row.whole && row.left.mb <= 1)) ? caught + 1 : 0; if (caught === 1) results.caughtUpAt = n; if (TRIAL && rounds >= MOST) break; if (rounds >= 40 && !caught && rounds >= MOST) break; }

    // The same with a long history: turns whose steps went weeks ago keep their answer, and the cleanup passes by them again and again.
    const range = await whileClosed(`${HISTORY} old turns that hold only their answer`, (db) => {
      const st = statements(db); const base = Number(db.prepare('SELECT coalesce(max(rowid), 0) AS r FROM runs WHERE rowid < ?').get(FRONT).r) + 1; const items = Number(db.prepare('SELECT coalesce(max(rowid), 0) AS r FROM run_items WHERE rowid < ?').get(FRONT).r) + 1;
      const from = Date.now() - 41 * DAY + 3 * HOUR; const step = (20 * HOUR) / HISTORY; if (base + HISTORY >= FRONT || items + HISTORY >= FRONT) throw new Error('no room in front'); db.exec('BEGIN IMMEDIATE');
      for (let i = 0; i < HISTORY; i += 1) { const at = Math.floor(from + i * step); const id = timed('run', at); const agent = agents[BUSY[i % BUSY.length]]; st.run.run(base + i, id, agent.id, agent.chat, at, at + 1000, 1000, 100, 0.01, null, null); st.item.run(items + i, timed('ri', at), id, 76, 'note', 'Answer', JSON.stringify({ answer: true, text: text(between(200, 900)) }), 'none', null, at + 900); if (i % 20_000 === 19_999) db.exec('COMMIT; BEGIN IMMEDIATE'); }
      db.exec('COMMIT'); historyFrom = base; historyTo = base + HISTORY - 1; return { base, items };
    }, 12 * HOUR); // half a day at once, so that these rounds have more to do than they manage and show the most they can
    for (let i = 0; i < HISTORY_ROUNDS; i += 1) await round(`700 MB a day, ${HISTORY} old turns in front`, { load: HOURLY });
    await whileClosed('without the old turns again', (db) => { const left = Number(db.prepare('SELECT COUNT(*) AS n FROM run_items WHERE rowid BETWEEN ? AND ?').get(range.items, range.items + HISTORY - 1).n); results.historyAnswersLeft = left; if (left !== HISTORY) results.violations.push({ label: 'old turns that hold only their answer', wrong: [{ why: `${left} of ${HISTORY} answers are left` }] }); db.exec('BEGIN IMMEDIATE'); db.prepare('DELETE FROM run_items WHERE rowid BETWEEN ? AND ?').run(range.items, range.items + HISTORY - 1); db.prepare('DELETE FROM runs WHERE rowid BETWEEN ? AND ?').run(range.base, range.base + HISTORY - 1); db.exec('COMMIT'); historyFrom = -2; historyTo = -1; });

    await untilRest('five days later', { first: 5 * DAY }); await untilRest('two more days later', { first: 2 * DAY }); await untilRest('ten more days later', { first: 10 * DAY }); await untilRest('all over 30 days', { first: 14 * DAY });
  }

  async function finish() {
    const code = await stop(); const lost = []; let checked = 0; let full = 0;
    read((db) => {
      const fetch = db.prepare('SELECT id, seq, kind, name, data, effect_status FROM run_items WHERE run_id = ?'); const newest = new Set([...last.runs.values()].filter((run) => run.protect === 'one of the newest 60 turns').map((run) => run.id)); const groups = { quiet: 0, open: 0, moved: 0, kept: 0, unknown: 0, opened: 0 };
      for (const [id, keep] of stays) { const one = made.get(id); const all = whole.get(id); const must = all && (newest.has(id) || ['open', 'moved'].includes(one.special)) ? all : keep; const here = new Map(fetch.all(id).map((row) => [row.id, hashOf(row)])); const bad = [...must].filter(([item, hash]) => here.get(item) !== hash); checked += must.size; if (must === all) full += 1; if (bad.length) lost.push({ run: id, special: one?.special, gone: bad.length }); const key = ['Quiet', 'Still'].includes(one?.agent) && newest.has(id) ? 'quiet' : one?.special; if (key in groups && !bad.length) groups[key] += 1; }
      results.finish = { stopCode: code, stepsThatHadToStay: checked, runsThatHadToStayWhole: full, lost: lost.slice(0, 20), sound: groups, openGroup: db.prepare('SELECT status FROM split_groups WHERE id = ?').get(results.openGroup).status, quietOwn: ['Quiet', 'Still'].flatMap((name) => db.prepare('SELECT id, trigger, started_at, summary FROM runs WHERE agent_id = ? AND split_id IS NULL ORDER BY started_at DESC, rowid DESC LIMIT 60').all(agents[name].id).filter((run) => !made.has(run.id)).map((run) => ({ agent: name, trigger: run.trigger, daysAgo: Math.round((clockNow() - run.started_at) / DAY), summary: String(run.summary ?? '').slice(0, 60) }))), integrity: db.prepare('PRAGMA integrity_check').all().map((row) => Object.values(row)[0]).slice(0, 5), usedMB: mb(last.numbers.used) };
    });
    if (lost.length) results.violations.push({ label: 'at the end', wrong: lost.slice(0, 40) }); say('at the end', results.finish);
  }

  // ---------------------------------------------------------------- what it shows

  const middle = (list) => { const sorted = list.filter((one) => one !== null && one !== undefined).sort((a, b) => a - b); return sorted.length ? sorted[Math.floor(sorted.length / 2)] : null; };
  function speed(rows) { // only rounds that used up their time say what the most is
    const busy = rows.filter((row) => row.cut && !row.killedAfterMs && row.rowsGone > 0); const mean = (key) => (busy.length ? Math.round(busy.reduce((sum, row) => sum + (row[key] ?? 0), 0) / busy.length * 10) / 10 : null);
    return { rounds: rows.length, everyRound: { inMB: Math.round(rows.reduce((sum, row) => sum + (row.newMB ?? 0), 0)), outMB: Math.round(rows.reduce((sum, row) => sum + (row.goneMB ?? 0), 0)), lastChangeMs: middle(rows.map((row) => row.lastChangeMs)) }, cutByTime: busy.length, meanMB: mean('goneMB'), meanRows: mean('rowsGone'), meanFiles: mean('filesGone'), meanReadMs: mean('readMs'), meanLastChangeMs: mean('lastChangeMs'), perDayMB: busy.length ? Math.round(mean('goneMB') * 24) : null };
  }
  function summary() {
    const rows = results.rounds; const at = (label) => rows.filter((row) => row.label === label); const stage = (label) => results.stages[label] ?? {}; const some = (list, kind) => list.reduce((sum, row) => sum + row.kinds[kind].runs, 0);
    const zero = rows.filter((row) => row.traceDays === 0); const down = rows.filter((row) => row.traceDays === 30 && row.n <= (stage('30 days: down to 2 GB').to ?? 0)); const steady = at('700 MB a day'); const after = results.caughtUpAt ? steady.filter((row) => row.n >= results.caughtUpAt) : []; const history = rows.filter((row) => /^700 MB a day, .*old turns in front/.test(row.label));
    const young = some(rows, 'young'); const killed = rows.find((row) => row.killedAfterMs); const next = killed && rows.filter((row) => row.n > killed.n).slice(0, 3); const five = at('five days later'); const two = at('two more days later'); const ten = at('ten more days later'); const all = at('all over 30 days');
    results.keepUp = { neededMB: DAILY / 1e6, withoutNewWork: speed(down.filter((row) => ![ARMS[0], ARMS[2], ARMS[3]].includes(row.label))), onSmallStatistics: speed([...at(ARMS[0]), ...at(ARMS[2]), ...at(ARMS[3])]), whileItWrites: speed(steady), withLongHistory: speed(history), backlogMB: steady.map((row) => row.left.mb), usedMB: steady.map((row) => row.usedAfterMB), historyBacklogMB: history.map((row) => row.left.mb), historyUsedMB: history.map((row) => row.usedAfterMB), caughtUpAt: results.caughtUpAt ?? null, steadyDay: after.length ? { rounds: after.length, inMB: Math.round(after.reduce((sum, row) => sum + row.newMB, 0)), outMB: Math.round(after.reduce((sum, row) => sum + row.goneMB, 0)), usedFrom: after[0].usedAfterMB, usedTo: after.at(-1).usedAfterMB, lastChangeMs: middle(after.map((row) => row.lastChangeMs)) } : null };
    const sizeRounds = rows.filter((row) => row.answers && row.kinds.over3.rows + row.kinds.over7.rows > 0);
    results.answerTimes = { rest: results.rest, sizeRounds: sizeRounds.length, median: middle(sizeRounds.map((row) => row.answers.median)), p95: middle(sizeRounds.map((row) => row.answers.p95)), p99: middle(sizeRounds.map((row) => row.answers.p99)), maxMiddle: middle(sizeRounds.map((row) => row.answers.max)), maxWorst: Math.max(0, ...sizeRounds.map((row) => row.answers.max)), turnMiddle: middle(sizeRounds.map((row) => row.turnMeanwhileMs)), turnWorst: Math.max(0, ...sizeRounds.map((row) => row.turnMeanwhileMs ?? 0)) };
    const point = (nr, what, ok, evidence) => results.points.push({ nr, what, ok: Boolean(ok), evidence }); results.points = []; const f = results.fill ?? {}; const end = results.finish ?? {};
    point(1, REPAIRED ? 'a company of about 5.4 GB, enough for four full rounds' : 'a company of about 2.6 GB', f.usedMB >= 2500 && f.rows > 1_200_000, f);
    point(2, 'traceDays 0: nothing goes', zero.length >= 2 && zero.every((row) => row.rowsGone === 0 && row.usedBeforeMB >= 2500), zero.map((row) => [row.usedBeforeMB, row.rowsGone]));
    point(3, '30: over 7 days first, then the oldest from 3 to 7, stops under 2 GB', stage('30 days: down to 2 GB').rest && !stage('30 days: down to 2 GB').wrong && some(down, 'over30') && some(down, 'over7') && some(down, 'over3') && stage('30 days: down to 2 GB').usedMB <= 2001 && stage('30 days: down to 2 GB').usedMB > 1950, { runs: { over30: some(down, 'over30'), from7: some(down, 'over7'), from3: some(down, 'over3'), young: some(down, 'young') }, endsAtMB: stage('30 days: down to 2 GB').usedMB, onTheLine: stage('30 days: down to 2 GB').onTheLine ?? null });
    point(3, 'nothing younger than 3 days goes, also with the last three days alone over 2 GB', young === 0 && after.filter((row) => row.usedAfterMB > 2000 && row.left.mb <= 1).length >= 3, { young, roundsOver2GBWithNothingLeftToTake: after.filter((row) => row.usedAfterMB > 2000 && row.left.mb <= 1).length });
    point(4, 'over 1 GB what is over 7 days goes, and it stops under 1 GB', stage('two more days later').rest && some([...five, ...two], 'over7') && stage('two more days later').usedMB <= 1001 && stage('two more days later').usedMB > 950, { endsAtMB: stage('two more days later').usedMB, runs: some([...five, ...two], 'over7') });
    point(4, 'under 1 GB nothing goes before 30 days, then it does', ten.filter((row) => row.rowsGone === 0 && row.rows > 100_000).length >= 2 && some(ten, 'over7') <= 5 && some(all, 'over30') > 0 && stage('all over 30 days').rest, { tenDaysLater: ten.map((row) => [row.usedAfterMB, row.rowsGone, row.rows]), over30: some(all, 'over30') });
    point(5, 'what must stay stayed, the database is sound', end.integrity?.join() === 'ok' && end.lost?.length === 0 && end.sound?.quiet + end.quietOwn?.length === 120 && ['open', 'moved', 'kept', 'unknown', 'opened'].every((key) => end.sound[key] > 0) && ['pending', 'running', 'settled'].includes(end.openGroup), end);
    point(6, 'a hard end in the middle of a size round', killed && killed.quickCheck?.join() === 'ok' && killed.kinds.over3.runs > 0 && killed.left.mb > 0 && next?.some((row) => row.kinds.over3.runs > 0), killed && { round: killed.n, afterMs: killed.killedAfterMs, rows: killed.rowsGone, usedMB: [killed.usedBeforeMB, killed.usedAfterMB], halfDoneRuns: killed.partial, next: next.map((row) => ({ n: row.n, label: row.label, rows: row.rowsGone, usedAfterMB: row.usedAfterMB })) });
    point(7, 'measured: does it keep up with 700 MB a day (measured, not: it does)', results.keepUp.whileItWrites.rounds >= 24 && results.keepUp.withoutNewWork.rounds > 0 && history.length >= 6, results.keepUp);
    const arms = ARMS.map((label) => at(label).map((row) => ({ rows: row.rowsGone, mb: row.goneMB, ...row.how, ...row.spent, answers: row.answers && [row.answers.median, row.answers.p95, row.answers.max], turnMs: row.turnMeanwhileMs }))); const [small, renewed, again, newer] = arms; const most = (list) => Math.max(...list.map((one) => one.rows));
    results.cause = Object.fromEntries(ARMS.map((label, i) => [label, arms[i]]));
    if (REPAIRED) point(7, 'repaired: small statistics no longer slow a round, on the same database', small.length && renewed.length && again.length && newer.length && [...small, ...again, ...newer].every((one) => one.knownRows < 100 && one.rows > 0.6 * most(renewed) && one.turnMs < 500 && one.answers[2] < 500 && !/SCAN run_items/.test(`${one.remove} ${one.calls}`) && one.direct) && renewed.every((one) => one.knownRows > 1_000_000), results.cause);
    else point(7, 'why it was slow at first: only the statistics decide, on the same database', small.length && renewed.length && again.length && most(renewed) > 20 * Math.max(most(small), most(again)), results.cause);
    point(8, 'answer times in a size round and at rest', results.rest?.answers?.asked > 100 && sizeRounds.length >= 5, results.answerTimes);
    point(0, 'the two wrong beliefs were seen', Object.keys(results.controls).length === 2 && !Object.values(results.controls).includes('NOT RED'), results.controls);
  }
  function table() {
    const lines = ['| # | round | new MB | used MB | steps gone | MB gone | turns over 30 / 7–30 / 3–7 / under 3 days | files gone | journal read after | changes from – to | cut by time | MB still due | answer median / max ms | a turn meanwhile | rows SQLite knows of, way to the 15 rows of a batch, WAL MB | processor ms / MB written | wrong |', '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|', ...results.rounds.map((r) => `| ${r.n} | ${r.label} (${r.traceDays}) | ${r.newMB ?? '–'} | ${r.usedBeforeMB} → ${r.usedAfterMB} | ${r.rowsGone} | ${r.goneMB} | ${r.kinds.over30.runs} / ${r.kinds.over7.runs} / ${r.kinds.over3.runs} / ${r.kinds.young.runs} | ${r.filesGone} | ${r.readMs ?? '–'} ms | ${r.killedAfterMs ? `killed after ${r.killedAfterMs} ms` : `${r.firstChangeMs ?? '–'} – ${r.lastChangeMs} ms`} | ${r.cut ? 'yes' : 'no'} | ${r.left.mb} | ${r.answers ? `${r.answers.median} / ${r.answers.max}` : '–'} | ${r.turnMeanwhileMs ?? '–'} ms | ${r.how.knownRows}, ${/^SCAN run_items/.test(r.how.remove) ? 'reads the whole table' : 'direct'}, ${r.how.walMB} | ${r.spent ? `${r.spent.cpuMs} / ${r.spent.writtenMB}` : '–'} | ${r.wrong} |`)];
    fs.writeFileSync(path.join(OUT, 'table.md'), `${lines.join('\n')}\n`);
  }

  let failed;
  try { await company(); await stages(); } catch (error) { failed = error; say(`STOPPED: ${error.message}`, { stack: String(error.stack).slice(0, 900) }); }
  try { if (last && d.rt()) await finish(); } catch (error) { failed ??= error; say(`the end was not reached: ${error.message}`, { stack: String(error.stack).slice(0, 600) }); }
  try { summary(); if (results.rounds.length) table(); } catch (error) { failed ??= error; say(`no summary: ${error.message}`, { stack: String(error.stack).slice(0, 600) }); }
  results.unproven = [...(failed ? [`the run stopped early: ${failed.message}`] : []), ...results.points.filter((one) => !one.ok).map((one) => `${one.nr}: ${one.what}`)]; save();
  return failed;
}
