// Test fixture (07.12.2026, old-data takeover): an old data folder of schema 91 – the first public snapshot's schema
// (Autark 0.2.0, migrations 001–091) – that this version cannot open: its tables as that version created them (only those
// the takeover reads; columns from 001-initial.ts of that snapshot), a team of two, a chat, open and finished tasks,
// secrets encrypted with a given key (AES-256-GCM like the headless host), and the plain files around it: memory notes,
// an agent's SYSTEM.md, HUMAN.md and skill, settings.json with its comment lines, theme.css, prompts/, connectors/ and a
// workspace with a shared skill and a project. Invented data only.
// Owns: fixture data only. Never imported by src/.

import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const OLD_SCHEMA = 91;
const T = Date.UTC(2026, 10, 1, 9);

export const SECRETS = { token: { id: 'sec_shop-token', label: 'Shop API token', value: 'tok-fixture-123456789' }, note: { id: 'sec_door-code', label: 'Door code', value: 'code-fixture-4711' } } as const;

/** AES-256-GCM as runtime/host-node.ts writes it: iv (12) | tag (16) | body. */
export function seal(key: Buffer, plain: string): Uint8Array {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return new Uint8Array(Buffer.concat([iv, cipher.getAuthTag(), body]));
}

const TABLES = `
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE agents (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', avatar TEXT NOT NULL,
  space_id TEXT, manager_id TEXT REFERENCES agents(id), team TEXT,
  instructions TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT 'general', skills TEXT NOT NULL DEFAULT '[]',
  model_policy TEXT NOT NULL DEFAULT '{}', permissions TEXT NOT NULL DEFAULT '{}', budget TEXT NOT NULL DEFAULT '{}',
  device_id TEXT, status TEXT NOT NULL DEFAULT 'idle', status_note TEXT, template TEXT,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER
) STRICT;
CREATE TABLE conversations (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, title_named INTEGER NOT NULL DEFAULT 0, space_id TEXT,
  created_by TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, settings TEXT NOT NULL DEFAULT '{}',
  last_message_at INTEGER, last_seq INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER
) STRICT;
CREATE TABLE messages (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, author_id TEXT NOT NULL, author_kind TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'text',
  body TEXT NOT NULL DEFAULT '', attachments TEXT NOT NULL DEFAULT '[]', mentions TEXT NOT NULL DEFAULT '[]',
  priority TEXT NOT NULL DEFAULT 'normal', reply_to TEXT, run_id TEXT, task_id TEXT,
  state TEXT NOT NULL DEFAULT 'final', silent INTEGER NOT NULL DEFAULT 0, meta TEXT NOT NULL DEFAULT '{}',
  client_id TEXT, created_at INTEGER NOT NULL, edited_at INTEGER, UNIQUE (conversation_id, seq)
) STRICT;
CREATE TABLE tasks (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  message_id TEXT, parent_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open',
  assignee_kind TEXT NOT NULL DEFAULT 'team', assignee_id TEXT, created_by TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0, due_at INTEGER, depends_on TEXT NOT NULL DEFAULT '[]',
  goal TEXT, done_when TEXT, mode TEXT, widget TEXT, human_reason TEXT, waiting_on TEXT, result TEXT,
  ledger TEXT NOT NULL DEFAULT '{}', attempts INTEGER NOT NULL DEFAULT 0, sort REAL NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 0, client_id TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, started_at INTEGER, completed_at INTEGER
) STRICT;
CREATE TABLE secrets (
  id TEXT PRIMARY KEY, label TEXT NOT NULL, kind TEXT NOT NULL, cipher BLOB, hint TEXT, agents TEXT NOT NULL DEFAULT '[]',
  domains TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL, last_used_at INTEGER
) STRICT;`;

function fillDatabase(db: DatabaseSync, key: Buffer): void {
  db.exec(TABLES);
  db.prepare(`INSERT INTO meta (key, value) VALUES ('schema', ?)`).run(String(OLD_SCHEMA));
  const agent = db.prepare(`INSERT INTO agents (id, name, role, avatar, manager_id, template, created_by, created_at, updated_at, archived_at) VALUES (?, ?, ?, 'a1', ?, ?, 'human', ?, ?, ?)`);
  agent.run('ag_lead', 'Mira', 'Manager', null, 'manager', T, T, null);
  agent.run('ag_writer', 'Tom', 'Writer', 'ag_lead', 'writer', T, T, null);
  db.prepare(`INSERT INTO conversations (id, title, created_by, last_seq, created_at, updated_at) VALUES ('cv_plan', 'Spring plan', 'human', 3, ?, ?)`).run(T, T);
  const message = db.prepare(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, body, created_at) VALUES (?, 'cv_plan', ?, ?, ?, ?, ?)`);
  message.run('ms_1', 1, 'human', 'human', 'Please plan the spring fair.', T + 1);
  message.run('ms_2', 2, 'ag_lead', 'agent', 'I will draft the stand layout first.', T + 2);
  message.run('ms_3', 3, 'ag_writer', 'agent', '', T + 3);
  const task = db.prepare(`INSERT INTO tasks (id, conversation_id, title, notes, status, assignee_kind, assignee_id, created_by, created_at, updated_at) VALUES (?, 'cv_plan', ?, ?, ?, ?, ?, 'human', ?, ?)`);
  task.run('tk_layout', 'Draft the stand layout', 'Two options, A4.', 'open', 'agent', 'ag_lead', T, T);
  task.run('tk_sign', 'Sign the fair contract', '', 'waiting', 'human', null, T, T);
  task.run('tk_old', 'Book the hall', '', 'done', 'agent', 'ag_lead', T, T);
  const secret = db.prepare(`INSERT INTO secrets (id, label, kind, cipher, created_at) VALUES (?, ?, ?, ?, ?)`);
  secret.run(SECRETS.token.id, SECRETS.token.label, 'api_key', seal(key, SECRETS.token.value), T);
  secret.run(SECRETS.note.id, SECRETS.note.label, 'note', seal(key, SECRETS.note.value), T);
}

function put(dir: string, rel: string, text: string): void {
  const file = path.join(dir, ...rel.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** Writes the old folder into `dir`, its secrets sealed with `key`; `wal`: the last rows stay in a -wal file beside it. */
export function writeOldFolder(dir: string, key: Buffer, options: { wal?: boolean } = {}): void {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'workforce.db');
  if (options.wal) {
    // A second folder holds the open database; its file and its -wal are copied while it is open, as a crash leaves them.
    const live = path.join(dir, '..', `${path.basename(dir)}-live`);
    mkdirSync(live, { recursive: true });
    const db = new DatabaseSync(path.join(live, 'workforce.db'));
    db.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;');
    fillDatabase(db, key);
    writeFileSync(file, readFileSync(path.join(live, 'workforce.db')));
    writeFileSync(`${file}-wal`, readFileSync(path.join(live, 'workforce.db-wal')));
    db.close();
  } else {
    const db = new DatabaseSync(file);
    fillDatabase(db, key);
    db.close();
  }
  put(dir, 'memory/company/customers.md', '---\ntitle: Customers\n---\nThe fair is in April.\n');
  put(dir, 'memory/references/person/style.md', 'Short sentences.\n');
  put(dir, 'memory/agents/ag_lead/lesson.md', 'Ask before booking.\n');
  put(dir, 'agents/ag_lead/SYSTEM.md', '## My role\nI lead the team.\n');
  put(dir, 'agents/ag_lead/HUMAN.md', 'Be brief.\n');
  put(dir, 'agents/ag_lead/skills/fair/SKILL.md', '---\nname: fair\n---\nHow we plan fairs.\n');
  put(dir, 'settings.json', '{\n  // Profile – you and your company\n  "profile": {\n    // Your name\n    "name": "Alex Example",\n    "language": "de",\n    "notes": "Simple words."\n  },\n  "preferences": { "theme": "dark", "enterSends": false }\n}\n');
  put(dir, 'theme.css', ':root { --focus: #345; }\n');
  put(dir, 'prompts/standard.md', '# How I work\nOld standard.\n');
  put(dir, 'connectors/mcp.json', '{"servers":{}}\n');
  put(dir, 'workspace/skills/brand/SKILL.md', '---\nname: brand\n---\nOur colours.\n');
  put(dir, 'workspace/projects/fair/plan.txt', 'Hall B.\n');
}

/** Every file under `dir` with its bytes' hash and size – the folder as it is, to compare before and after. */
export function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const name of readdirSync(path.join(dir, rel)).sort()) {
      const child = rel ? `${rel}/${name}` : name;
      const full = path.join(dir, child);
      const stat = statSync(full);
      if (stat.isDirectory()) { out[`${child}/`] = 'dir'; walk(child); } else out[child] = `${stat.size}:${createHash('sha256').update(readFileSync(full)).digest('hex')}:${stat.mtimeMs}`;
    }
  };
  walk('');
  return out;
}
