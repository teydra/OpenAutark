// Coherent synthetic schema-91 fixture. Invented IDs/content only. Writes ONLY a NEW db copied from an empty
// schema-91 db (make-empty-s91.mjs). Foreign keys ON while inserting, so a violation throws at once.
// usage: node gen-fixture-s91.mjs <empty-s91.db> <out-dir>   (out-dir must not exist)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
const [emptyDb, outDir] = process.argv.slice(2);
if (!emptyDb || !outDir) { console.error('usage: gen-fixture-s91.mjs <empty-s91.db> <out-dir>'); process.exit(2); }
if (fs.existsSync(outDir)) { console.error('refuse: exists ' + outDir); process.exit(2); }
fs.mkdirSync(outDir, { recursive: true });
const file = path.join(outDir, 'workforce.db');
fs.copyFileSync(emptyDb, file);
const db = new DatabaseSync(file);
db.exec('PRAGMA foreign_keys = ON');
const T0 = Date.UTC(2026, 10, 7, 9, 0, 0); // 2026-11-07 09:00Z, invented "last use" of the old app
const H = 3_600_000, D = 86_400_000, MIN = 60_000;
const J = (o) => JSON.stringify(o);
function ins(table, row) {
  const k = Object.keys(row);
  db.prepare(`INSERT INTO "${table}" (${k.map((c) => `"${c}"`).join(',')}) VALUES (${k.map(() => '?').join(',')})`).run(...Object.values(row));
}
db.exec('BEGIN');
// --- spaces, people, agents (manager chain), devices
ins('spaces', { id: 'sp_demo_a', name: 'Demo Werkstatt', kind: 'team', color: '#4a90d9', sort: 0, created_at: T0 - 30 * D });
ins('spaces', { id: 'sp_demo_b', name: 'Demo Archivraum', kind: 'team', color: '#999999', sort: 1, created_at: T0 - 30 * D, archived_at: T0 - 2 * D });
ins('people', { id: 'per_demo_1', name: 'Erika Beispiel', title: 'Inhaberin (erfunden)', avatar: '{}', scopes: '{}', status: 'active', created_at: T0 - 30 * D, updated_at: T0 - D, joined_at: T0 - 30 * D });
ins('people', { id: 'per_demo_2', name: 'Bruno Muster', title: 'Kollege (erfunden)', avatar: '{}', manager_id: 'per_demo_1', scopes: '{}', status: 'active', created_at: T0 - 20 * D, updated_at: T0 - D, joined_at: T0 - 20 * D });
ins('people_audit', { person_id: 'per_demo_2', at: T0 - 20 * D, actor: 'per_demo_1', action: 'join', details: '{"note":"synthetic"}' });
ins('devices', { id: 'dev_demo_1', name: 'demo-rechner', kind: 'pc', role: 'main', fingerprint: 'fp-demo-0001', addresses: '[]', caps: '{}', status: 'online', self: 1, paired_at: T0 - 30 * D, last_seen_at: T0 });
const agent = (id, name, role, mgr) => ins('agents', { id, name, role, avatar: '{}', space_id: 'sp_demo_a', manager_id: mgr ?? null, instructions: `Erfundene Anweisung von ${name}.`, mode: 'general', status: 'idle', created_by: 'human', created_at: T0 - 25 * D, updated_at: T0 - D, device_id: 'dev_demo_1' });
agent('ag_demo_lead', 'Lia Lead', 'Leitung (erfunden)', null);
agent('ag_demo_dev', 'Dario Dev', 'Entwicklung (erfunden)', 'ag_demo_lead');
agent('ag_demo_ops', 'Olga Ops', 'Betrieb (erfunden)', 'ag_demo_lead');
// --- conversations, members, messages (seq 1..n, last_seq = n), notes, drafts
function conv(id, title, members, msgs, extra = {}) {
  ins('conversations', { id, title, title_named: 1, space_id: 'sp_demo_a', created_by: 'human', last_message_at: T0 - D + msgs.length * MIN, last_seq: msgs.length, created_at: T0 - 10 * D, updated_at: T0 - D + msgs.length * MIN, ...extra });
  for (const [m, k, role] of members) ins('members', { conversation_id: id, member_id: m, kind: k, role: role ?? 'member', read_seq: msgs.length, joined_at: T0 - 10 * D });
  msgs.forEach((m, i) => {
    const mid = `msg_${id.slice(5)}_${String(i + 1).padStart(3, '0')}`;
    ins('messages', { id: mid, conversation_id: id, seq: i + 1, author_id: m[0], author_kind: m[1], body: m[2], created_at: T0 - D + i * MIN, reply_to: m[3] ? `msg_${id.slice(5)}_${String(m[3]).padStart(3, '0')}` : null, task_id: m[4] ?? null, mentions: m[5] ?? '[]' });
    ins('messages_fts', { message_id: mid, conversation_id: id, text: m[2].toLowerCase() });
  });
}
// tasks are inserted later, so messages must not reference them yet: FK is on conversation only, task_id is a plain column
conv('conv_demo_dm', 'Erika und Lia (erfunden)', [['human', 'human', 'owner'], ['ag_demo_lead', 'agent']], [
  ['human', 'human', 'Bitte plane die Inventur der Demo-Werkstatt bis Freitag.'],
  ['ag_demo_lead', 'agent', 'Verstanden, ich lege einen Plan an.', 1, 'task_demo_quest'],
  ['human', 'human', 'Danke. Der Schraubenkauf kann warten.', 2, 'task_demo_later'],
]);
conv('conv_demo_group', 'Werkstatt-Team (erfunden)', [['human', 'human', 'owner'], ['ag_demo_lead', 'agent', 'lead'], ['ag_demo_dev', 'agent'], ['ag_demo_ops', 'agent']], [
  ['human', 'human', '@Dario bitte den Prüfstand beschreiben.', null, null, J(['ag_demo_dev'])],
  ['ag_demo_dev', 'agent', 'Prüfstand beschrieben, Notiz liegt am Task.', 1, 'task_demo_agent'],
  ['ag_demo_ops', 'agent', 'Strom im Raum B ist geprüft.', null],
  ['human', 'human', 'Gut. Wir machen Freitag weiter.'],
]);
conv('conv_demo_old', 'Altes Projekt (erfunden, archiviert)', [['human', 'human', 'owner'], ['ag_demo_ops', 'agent']], [
  ['human', 'human', 'Dieses Projekt ist abgeschlossen.'],
  ['ag_demo_ops', 'agent', 'Alles archiviert.'],
], { archived_at: T0 - 2 * D, space_id: 'sp_demo_b' });
ins('chat_notes', { conversation_id: 'conv_demo_group', text: '# Notizen (erfunden)\n- Prüfstand: Raum B\n', version: 2, updated_at: T0 - D, updated_by: 'human' });
ins('drafts', { conversation_id: 'conv_demo_dm', text: 'Entwurf: Bitte auch Lager prüfen', attachments: '[]', updated_at: T0 - H, secret_ids: '[]' });
// --- tasks (old status vocabulary, due_at/estimate/window/prep columns), parents before children
const task = (id, title, o = {}) => ins('tasks', { id, title, notes: '', created_by: 'human', created_at: T0 - 5 * D, updated_at: T0 - D, ...o });
task('task_demo_quest', 'Inventur planen', { conversation_id: 'conv_demo_dm', message_id: 'msg_demo_dm_001', status: 'working', assignee_kind: 'agent', assignee_id: 'ag_demo_lead', notes: 'Zählen, vergleichen, melden.', goal: 'Bestand bekannt', done_when: 'Liste liegt vor', due_at: T0 + 3 * D, estimate_min: 90, estimate_source: 'agent', mode: 'general', attempts: 1, started_at: T0 - 4 * D, assigned_by: 'human' });
task('task_demo_p1', 'Regal A zählen', { parent_id: 'task_demo_quest', status: 'done', assignee_kind: 'agent', assignee_id: 'ag_demo_ops', completed_at: T0 - 2 * D, result: J({ summary: 'Regal A: 42 Teile' }), estimate_min: 20, spent_ms: 15 * MIN, created_by: 'ag_demo_lead' });
task('task_demo_p2', 'Regal B zählen', { parent_id: 'task_demo_quest', status: 'needs_you', assignee_kind: 'human', assignee_id: 'per_demo_1', human_reason: 'Schlüssel nötig', due_at: T0 + 1 * D, estimate_min: 30, window: J({ date: '2026-11-09', notBefore: '10:00' }), created_by: 'ag_demo_lead' });
task('task_demo_p3', 'Unterpunkt zu B', { parent_id: 'task_demo_p2', status: 'blocked', assignee_kind: 'agent', assignee_id: 'ag_demo_ops', waiting_on: J({ on: 'task', id: 'task_demo_p2' }), depends_on: J(['task_demo_p2']), created_by: 'ag_demo_lead' });
task('task_demo_later', 'Schrauben kaufen', { conversation_id: 'conv_demo_dm', message_id: 'msg_demo_dm_003', status: 'waiting', assignee_kind: 'human', assignee_id: 'per_demo_1', waiting_on: J({ on: 'outside', why: 'Snoozed', until: T0 + 5 * D }), due_at: T0 + 5 * D, estimate_min: 15, assigned_by: 'human' });
task('task_demo_agent', 'Prüfstand beschreiben', { conversation_id: 'conv_demo_group', message_id: 'msg_demo_group_001', status: 'open', assignee_kind: 'agent', assignee_id: 'ag_demo_dev', due_at: T0 + 2 * D, prep: J({ byAgentId: 'ag_demo_dev', note: 'Messprotokoll vorbereitet', links: [{ label: 'Protokoll', url: 'https://example.invalid/protokoll' }] }), ledger: J({ stalls: 1 }), attempts: 2 });
task('task_demo_window', 'Wochenbericht', { status: 'open', assignee_kind: 'human', assignee_id: 'per_demo_1', window: J({ date: '2026-11-13', notBefore: '14:00' }), estimate_min: 45, timer_started_at: T0 - 30 * MIN, spent_ms: 10 * MIN });
task('task_demo_block', 'Telefontermin vorbereiten', { status: 'open', assignee_kind: 'human', assignee_id: 'per_demo_1' });
task('task_demo_timer', 'Rückruf Lieferant', { status: 'open', assignee_kind: 'human', assignee_id: 'per_demo_1' });
task('task_demo_cancel', 'Alter Plan verworfen', { status: 'cancelled', assignee_kind: 'team', completed_at: T0 - 3 * D });
task('task_demo_old', 'Archiviertes Projekt abschließen', { conversation_id: 'conv_demo_old', status: 'done', assignee_kind: 'agent', assignee_id: 'ag_demo_ops', completed_at: T0 - 3 * D, space_id: 'sp_demo_b' });
for (const r of db.prepare('SELECT rowid, id, title, notes FROM tasks').all()) ins('tasks_fts', { rowid: r.rowid, task_id: r.id, text: `${r.title} ${r.notes}`.toLowerCase().trim() });
// --- archived planning data: calendar (event + to-do blocks), sources, day_briefings, task_estimates, schedules, kv marks
ins('calendar_sources', { id: 'local', owner_id: 'per_demo_1', kind: 'local', label: 'Lokal (erfunden)', visible: 1, writable: 1, status: 'ok', created_at: T0 - 30 * D });
const ev = (id, kind, o) => ins('calendar_events', { id, owner_id: 'per_demo_1', kind, set_by: 'human', created_by: 'human', created_at: T0 - 3 * D, updated_at: T0 - 2 * D, source_id: 'local', ...o });
ev('cal_demo_event1', 'event', { title: 'Teamrunde (erfunden)', start_at: T0 + 1 * D, end_at: T0 + 1 * D + H });
ev('cal_demo_event2', 'event', { title: 'Feiertag (erfunden)', start_at: T0 + 6 * D, end_at: T0 + 7 * D, all_day: 1, tz: 'Europe/Vienna' });
ev('cal_demo_block1', 'todo', { task_id: 'task_demo_block', title: 'Telefontermin vorbereiten', start_at: T0 + 2 * D, end_at: T0 + 2 * D + 40 * MIN, set_by: 'agent:ag_demo_lead' });
ev('cal_demo_block2', 'todo', { task_id: 'task_demo_p2', title: 'Regal B zählen', start_at: T0 + 1 * D + 2 * H, end_at: T0 + 1 * D + 3 * H });
ev('cal_demo_agentblock', 'todo', { owner_id: 'ag_demo_dev', task_id: 'task_demo_agent', title: 'Prüfstand (Agent)', start_at: T0 + 2 * D, end_at: T0 + 2 * D + H, set_by: 'agent:ag_demo_dev' });
for (const [d, n] of [['2026-11-05', 3], ['2026-11-06', 4], ['2026-11-07', 2]]) ins('day_briefings', { owner_id: 'per_demo_1', date: d, data: J({ summary: `Tagesbriefing ${d} (erfunden)`, items: n }), created_at: Date.parse(d + 'T05:00:00Z') });
for (const [k, c, m, s] of [['k_demo_01', 'zaehlen', 30, 3], ['k_demo_02', 'anruf', 10, 5], ['k_demo_03', 'bericht', 45, 1]]) ins('task_estimates', { owner_id: 'per_demo_1', key_hash: k, category: c, minutes: m, samples: s, person_set: 0, updated_at: T0 - D });
ins('schedules', { id: 'sch_demo_routine_agent', owner_id: 'ag_demo_ops', kind: 'routine', title: 'Wöchentliche Zählung', spec: J({ cron: '0 8 * * 1' }), payload: J({ taskTemplate: { title: 'Zählung', notes: 'Regal A–C' }, note: 'Erfunden' }), next_at: T0 + 3 * D, runs: 2, active: 1, created_at: T0 - 20 * D });
ins('schedules', { id: 'sch_demo_routine_human', owner_id: 'human', conversation_id: 'conv_demo_dm', kind: 'routine', title: 'Montagsfrage', spec: J({ times: ['09:00'], days: [1] }), payload: J({ body: 'Wie ist der Stand?' }), next_at: T0 + 3 * D, runs: 1, active: 1, created_at: T0 - 20 * D });
ins('schedules', { id: 'sch_demo_timer', owner_id: 'human', task_id: 'task_demo_timer', kind: 'timer', title: 'Rückruf', spec: J({ at: T0 + 4 * D }), payload: '{}', next_at: T0 + 4 * D, active: 1, created_at: T0 - D });
ins('schedules', { id: 'sch_demo_ended', owner_id: 'ag_demo_ops', kind: 'routine', title: 'Beendete Routine', spec: J({ everyMs: 86_400_000 }), payload: '{}', last_at: T0 - 20 * D, runs: 5, active: 0, created_at: T0 - 28 * D });
for (const [ns, k, v] of [['day', 'planned:2026-11-07', '1'], ['day', 'stale-asks', '2026-11-06'], ['app', 'first-run', '"done"'], ['ui', 'sidebar', J({ width: 280 })]]) ins('kv', { ns, key: k, value: v, updated_at: T0 - D });
ins('settings', { key: 'profile', value: J({ name: 'S91 Brueckenprofil (erfunden)', language: 'de' }), updated_at: T0 - 30 * D });
// --- runs / run_items / wakes / splits / knowledge / files / media / spend
ins('runs', { id: 'run_demo_1', agent_id: 'ag_demo_lead', conversation_id: 'conv_demo_dm', task_id: 'task_demo_quest', trigger: 'message', engine: 'demo', model: 'demo-model', status: 'ok', started_at: T0 - D, ended_at: T0 - D + MIN, input_tokens: 100, output_tokens: 40, cost_usd: 0.001, summary: 'Plan angelegt (erfunden)' });
ins('runs', { id: 'run_demo_2', agent_id: 'ag_demo_dev', conversation_id: 'conv_demo_group', task_id: 'task_demo_agent', trigger: 'message', engine: 'demo', model: 'demo-model', status: 'ok', started_at: T0 - D, ended_at: T0 - D + 2 * MIN, input_tokens: 80, output_tokens: 30, cost_usd: 0.001 });
ins('run_items', { id: 'ri_demo_1', run_id: 'run_demo_1', seq: 1, kind: 'text', data: J({ text: 'Plan angelegt' }), created_at: T0 - D });
ins('run_items', { id: 'ri_demo_2', run_id: 'run_demo_1', seq: 2, kind: 'tool', name: 'tasks.add', data: J({ ok: true }), effect_status: 'done', idem_key: 'idem-demo-1', created_at: T0 - D });
ins('wakes', { id: 'wake_demo_1', agent_id: 'ag_demo_ops', conversation_id: 'conv_demo_group', task_id: 'task_demo_p3', reason: 'depends', note: 'warte auf Regal B', due_at: T0 + D, created_at: T0 - D });
ins('split_groups', { id: 'sg_demo_1', agent_id: 'ag_demo_dev', parent_run_id: 'run_demo_2', conversation_id: 'conv_demo_group', task_id: 'task_demo_agent', thread: 'conv_demo_group', goal: 'Prüfstand (erfunden)', status: 'done', created_at: T0 - D });
ins('splits', { id: 'sp_demo_s1', group_id: 'sg_demo_1', agent_id: 'ag_demo_dev', idx: 1, title: 'Teil 1', brief: 'Erfundener Teil', status: 'done', created_at: T0 - D });
ins('knowledge', { id: 'kn_demo_1', scope: 'global', kind: 'fact', source: 'human', title: 'Öffnungszeiten (erfunden)', body: 'Werkstatt offen Mo–Fr 8–16 Uhr.', recorded_at: T0 - 10 * D, created_by: 'human' });
ins('files', { id: 'file_demo_1', name: 'beispiel.txt', mime: 'text/plain', size: 24, created_at: T0 - 5 * D, text_preview: 'Beispieltext (erfunden)' });
ins('media', { file_id: 'file_demo_1', conversation_id: 'conv_demo_group', kind: 'document', mime: 'text/plain', name: 'beispiel.txt', created_at: T0 - 5 * D, updated_at: T0 - 5 * D });
ins('spend', { id: 'sp_demo_x1', agent_id: 'ag_demo_ops', amount: 1.5, currency: 'EUR', kind: 'run', ref: 'run_demo_1', created_at: T0 - D });
db.exec('COMMIT');
// --- self-checks
const one = (q) => db.prepare(q).get();
const n = (q) => db.prepare(q).all().length;
const fk = db.prepare('PRAGMA foreign_key_check').all();
const integ = one('PRAGMA integrity_check').integrity_check;
const logical = {
  lastSeqMismatch: n(`SELECT c.id FROM conversations c WHERE c.last_seq <> COALESCE((SELECT MAX(seq) FROM messages WHERE conversation_id=c.id),0)`),
  seqGaps: n(`SELECT conversation_id FROM messages GROUP BY conversation_id HAVING MAX(seq) <> COUNT(*)`),
  danglingReplyTo: n(`SELECT id FROM messages WHERE reply_to IS NOT NULL AND reply_to NOT IN (SELECT id FROM messages)`),
  danglingMsgTask: n(`SELECT id FROM messages WHERE task_id IS NOT NULL AND task_id NOT IN (SELECT id FROM tasks)`),
  danglingTaskMsg: n(`SELECT id FROM tasks WHERE message_id IS NOT NULL AND message_id NOT IN (SELECT id FROM messages)`),
  danglingAssignee: n(`SELECT id FROM tasks WHERE (assignee_kind='agent' AND assignee_id NOT IN (SELECT id FROM agents)) OR (assignee_kind='human' AND assignee_id NOT IN (SELECT id FROM people))`),
  danglingRunRefs: n(`SELECT id FROM runs WHERE agent_id NOT IN (SELECT id FROM agents) OR (conversation_id IS NOT NULL AND conversation_id NOT IN (SELECT id FROM conversations)) OR (task_id IS NOT NULL AND task_id NOT IN (SELECT id FROM tasks))`),
  danglingWakes: n(`SELECT id FROM wakes WHERE agent_id NOT IN (SELECT id FROM agents) OR (task_id IS NOT NULL AND task_id NOT IN (SELECT id FROM tasks))`),
  danglingCalendarOwner: n(`SELECT id FROM calendar_events WHERE owner_id NOT IN (SELECT id FROM people UNION SELECT id FROM agents)`),
  danglingBlockTask: n(`SELECT id FROM calendar_events WHERE task_id IS NOT NULL AND task_id NOT IN (SELECT id FROM tasks)`),
  danglingScheduleRefs: n(`SELECT id FROM schedules WHERE (task_id IS NOT NULL AND task_id NOT IN (SELECT id FROM tasks)) OR (conversation_id IS NOT NULL AND conversation_id NOT IN (SELECT id FROM conversations))`),
  danglingMembers: n(`SELECT conversation_id FROM members WHERE kind='agent' AND member_id NOT IN (SELECT id FROM agents)`),
  ftsTasksMissing: n(`SELECT id FROM tasks WHERE rowid NOT IN (SELECT rowid FROM tasks_fts)`),
};
const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%\\_fts\\_%' ESCAPE '\\' ORDER BY name`).all().map((r) => r.name);
const rows = Object.fromEntries(tables.map((t) => [t, one(`SELECT count(*) n FROM "${t}"`).n]));
db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.close();
for (const x of ['-wal', '-shm']) if (fs.existsSync(file + x) && fs.statSync(file + x).size === 0) fs.rmSync(file + x);
const sha = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const out = { file, sha256: sha, size: fs.statSync(file).size, schema: 91, integrity: integ, fkViolations: fk.length, logical, rows };
fs.writeFileSync(path.join(outDir, 'FIXTURE-MANIFEST.json'), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out));
if (integ !== 'ok' || fk.length || Object.values(logical).some((v) => v)) process.exit(3);
