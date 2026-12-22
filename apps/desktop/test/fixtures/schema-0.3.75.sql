-- Empty schema 151 from the published v0.3.75 migration chain, via sqlite_master.
-- FTS5 shadow tables and implicit indexes are recreated by SQLite. No customer data.
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL) STRICT;
CREATE TABLE kv (ns TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY (ns, key)) STRICT;
CREATE TABLE spaces (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, color TEXT, sort INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, archived_at INTEGER
) STRICT;
CREATE TABLE agents (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT '', avatar TEXT NOT NULL,
  space_id TEXT REFERENCES spaces(id), manager_id TEXT REFERENCES agents(id), team TEXT,
  instructions TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT 'general', skills TEXT NOT NULL DEFAULT '[]',
  model_policy TEXT NOT NULL DEFAULT '{}', permissions TEXT NOT NULL DEFAULT '{}', budget TEXT NOT NULL DEFAULT '{}',
  device_id TEXT, status TEXT NOT NULL DEFAULT 'idle', status_note TEXT, template TEXT,
  created_by TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER
, based_on TEXT, voice TEXT, variant TEXT, person_manager_id TEXT, homes TEXT NOT NULL DEFAULT '[]', look TEXT) STRICT;
CREATE TABLE conversations (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, title_named INTEGER NOT NULL DEFAULT 0, space_id TEXT,
  created_by TEXT NOT NULL, pinned INTEGER NOT NULL DEFAULT 0, settings TEXT NOT NULL DEFAULT '{}',
  last_message_at INTEGER, last_seq INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, archived_at INTEGER
) STRICT;
CREATE TABLE members (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL, kind TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member',
  read_seq INTEGER NOT NULL DEFAULT 0, joined_at INTEGER NOT NULL, left_at INTEGER, read_device TEXT, read_device_from INTEGER, read_device_to INTEGER,
  PRIMARY KEY (conversation_id, member_id)
) STRICT;
CREATE TABLE messages (
  id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL, author_id TEXT NOT NULL, author_kind TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'text',
  body TEXT NOT NULL DEFAULT '', attachments TEXT NOT NULL DEFAULT '[]', mentions TEXT NOT NULL DEFAULT '[]',
  priority TEXT NOT NULL DEFAULT 'normal', reply_to TEXT, run_id TEXT, task_id TEXT,
  state TEXT NOT NULL DEFAULT 'final', silent INTEGER NOT NULL DEFAULT 0, meta TEXT NOT NULL DEFAULT '{}',
  client_id TEXT, created_at INTEGER NOT NULL, edited_at INTEGER,
  UNIQUE (conversation_id, seq)
) STRICT;
CREATE VIRTUAL TABLE messages_fts USING fts5(message_id UNINDEXED, conversation_id UNINDEXED, text, tokenize = 'unicode61 remove_diacritics 2');
CREATE TABLE drafts (
  conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  text TEXT NOT NULL, attachments TEXT NOT NULL DEFAULT '[]', updated_at INTEGER NOT NULL
, secret_ids TEXT NOT NULL DEFAULT '[]') STRICT;
CREATE VIRTUAL TABLE tasks_fts USING fts5(task_id UNINDEXED, text, tokenize = 'unicode61 remove_diacritics 2');
CREATE TABLE schedules (
  id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, conversation_id TEXT, task_id TEXT, kind TEXT NOT NULL,
  title TEXT NOT NULL, spec TEXT NOT NULL, payload TEXT NOT NULL DEFAULT '{}', next_at INTEGER, last_at INTEGER,
  runs INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, lease TEXT, created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE wakes (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, conversation_id TEXT, task_id TEXT, reason TEXT NOT NULL,
  note TEXT, due_at INTEGER NOT NULL, created_at INTEGER NOT NULL, claimed_at INTEGER, attempts INTEGER NOT NULL DEFAULT 0
, source TEXT, source_label TEXT, mail_origin TEXT) STRICT;
CREATE TABLE runs (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, conversation_id TEXT, task_id TEXT, trigger TEXT NOT NULL,
  engine TEXT, model TEXT, effort TEXT, account_id TEXT, device_id TEXT, status TEXT NOT NULL,
  started_at INTEGER, ended_at INTEGER, input_tokens INTEGER, output_tokens INTEGER, cost_usd REAL,
  error TEXT, summary TEXT, route TEXT
, cost_basis TEXT, notional_usd REAL, source TEXT, source_label TEXT, split_id TEXT, mail_origin TEXT, cached_tokens INTEGER, model_calls INTEGER, cache_write_tokens INTEGER, initiator_person_id TEXT, initiator_message_id TEXT, initiator_message_seq INTEGER, initiator_content_hash TEXT) STRICT;
CREATE TABLE run_items (
  id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, seq INTEGER NOT NULL,
  kind TEXT NOT NULL, name TEXT, data TEXT NOT NULL, effect_status TEXT, idem_key TEXT, created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE engine_sessions (
  agent_id TEXT NOT NULL, conversation_id TEXT NOT NULL, engine TEXT NOT NULL, account_id TEXT,
  session_ref TEXT NOT NULL, cursor_seq INTEGER NOT NULL DEFAULT 0, generation INTEGER NOT NULL DEFAULT 0,
  context_tokens INTEGER, model TEXT, updated_at INTEGER NOT NULL, context_window INTEGER, prompt_key TEXT, mode TEXT, cost_total REAL, cost_ref TEXT, folded_at INTEGER, compacted_at INTEGER,
  PRIMARY KEY (agent_id, conversation_id, engine)
) STRICT;
CREATE TABLE knowledge (
  id TEXT PRIMARY KEY, scope TEXT NOT NULL, scope_id TEXT, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]', source TEXT NOT NULL, confidence REAL NOT NULL DEFAULT 0.7, pinned INTEGER NOT NULL DEFAULT 0,
  valid_from INTEGER, valid_to INTEGER, recorded_at INTEGER NOT NULL, expired_at INTEGER, supersedes TEXT,
  created_by TEXT NOT NULL, uses INTEGER NOT NULL DEFAULT 0, last_used_at INTEGER,
  embedding BLOB, embedding_profile TEXT
) STRICT;
CREATE VIRTUAL TABLE knowledge_fts USING fts5(knowledge_id UNINDEXED, title, body, tokenize = 'unicode61 remove_diacritics 2');
CREATE TABLE accounts (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, label TEXT NOT NULL, auth TEXT NOT NULL, home TEXT, base_url TEXT,
  secret_id TEXT, state TEXT NOT NULL DEFAULT 'unknown', plan TEXT, email TEXT, limits TEXT, cooling_until INTEGER,
  priority INTEGER NOT NULL DEFAULT 0, rotation INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1,
  detected INTEGER NOT NULL DEFAULT 0, device_id TEXT, created_at INTEGER NOT NULL, checked_at INTEGER
, env_var TEXT, credits INTEGER NOT NULL DEFAULT 0, extra_usage INTEGER NOT NULL DEFAULT 0, this_pc_only INTEGER NOT NULL DEFAULT 0, hold TEXT, plan_voice INTEGER NOT NULL DEFAULT 0, check_message TEXT) STRICT;
CREATE TABLE models (
  id TEXT PRIMARY KEY, provider TEXT NOT NULL, model TEXT NOT NULL, name TEXT NOT NULL, engine TEXT NOT NULL,
  efforts TEXT NOT NULL DEFAULT '[]', default_effort TEXT, caps TEXT NOT NULL DEFAULT '{}', scores TEXT,
  tier TEXT NOT NULL DEFAULT 'strong', strengths TEXT NOT NULL DEFAULT '{}', accounts TEXT NOT NULL DEFAULT '[]',
  available INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE spend (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, amount REAL NOT NULL, currency TEXT NOT NULL, kind TEXT NOT NULL,
  ref TEXT, created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE secrets (
  id TEXT PRIMARY KEY, label TEXT NOT NULL, kind TEXT NOT NULL, cipher BLOB, hint TEXT, agents TEXT NOT NULL DEFAULT '[]',
  domains TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL, last_used_at INTEGER
, group_id TEXT REFERENCES secret_groups(id) ON DELETE CASCADE, field TEXT, created_by TEXT, path TEXT NOT NULL DEFAULT '/', description TEXT NOT NULL DEFAULT '', conversation_id TEXT, source TEXT, route TEXT, tags TEXT NOT NULL DEFAULT '[]', uses INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE devices (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, kind TEXT NOT NULL, role TEXT NOT NULL, fingerprint TEXT NOT NULL,
  public_key TEXT, addresses TEXT NOT NULL DEFAULT '[]', caps TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL DEFAULT 'offline',
  self INTEGER NOT NULL DEFAULT 0, paired_at INTEGER, last_seen_at INTEGER, revoked_at INTEGER
, allow TEXT NOT NULL DEFAULT '{}', n INTEGER, user_n INTEGER, added_by INTEGER, added_at INTEGER, comm_only INTEGER NOT NULL DEFAULT 0, security TEXT) STRICT;
CREATE TABLE tokens (
  id TEXT PRIMARY KEY, device_id TEXT, kind TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, scope TEXT NOT NULL,
  name TEXT, created_at INTEGER NOT NULL, expires_at INTEGER, last_used_at INTEGER, revoked_at INTEGER
) STRICT;
CREATE TABLE push_subscriptions (
  id TEXT PRIMARY KEY, device_id TEXT, endpoint TEXT NOT NULL UNIQUE, data TEXT NOT NULL, created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE files (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL,
  text_preview TEXT, width INTEGER, height INTEGER, duration_ms INTEGER, refs INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE feedback (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, text TEXT NOT NULL, author TEXT NOT NULL, screenshot_file_id TEXT,
  annotation_file_id TEXT, context TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL, url TEXT,
  created_at INTEGER NOT NULL, sent_at INTEGER
) STRICT;
CREATE TABLE media (
  file_id TEXT PRIMARY KEY REFERENCES files(id) ON DELETE CASCADE,
  conversation_id TEXT, kind TEXT NOT NULL, mime TEXT NOT NULL, name TEXT NOT NULL,
  width INTEGER, height INTEGER, duration_ms INTEGER, pages INTEGER,
  description TEXT, tags TEXT, described_by TEXT, described_at INTEGER,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
, colors TEXT, peak_db REAL, rms_db REAL, silent INTEGER, loudness_partial INTEGER, measured_at INTEGER, preview_file_id TEXT, preview_state TEXT) STRICT;
CREATE VIRTUAL TABLE media_fts USING fts5(file_id UNINDEXED, name, description, tags, tokenize = 'unicode61 remove_diacritics 2');
CREATE TABLE secret_groups (
  id TEXT PRIMARY KEY, label TEXT NOT NULL, kind TEXT NOT NULL, description TEXT,
  agents TEXT NOT NULL DEFAULT '[]', domains TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL, last_used_at INTEGER,
  created_by TEXT
, source TEXT, route TEXT, tags TEXT NOT NULL DEFAULT '[]', uses INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE people (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '{}',
  manager_id TEXT,
  scopes TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  joined_at INTEGER,
  revoked_at INTEGER
) STRICT;
CREATE TABLE people_audit (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  person_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '{}'
) STRICT;
CREATE TABLE team_patterns (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  source TEXT NOT NULL,
  body TEXT NOT NULL,
  provenance TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) STRICT;
CREATE TABLE person_uploads (
  file_id TEXT NOT NULL,
  person_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  name TEXT NOT NULL,
  size INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (person_id, file_id, conversation_id)
) STRICT;
CREATE TABLE chat_notes (
  conversation_id TEXT PRIMARY KEY REFERENCES conversations(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  version INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL
) STRICT;
CREATE TABLE calendar_events (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  task_id TEXT REFERENCES tasks(id) ON DELETE CASCADE,
  title TEXT,
  notes TEXT,
  start_at INTEGER NOT NULL,
  end_at INTEGER NOT NULL,
  all_day INTEGER NOT NULL DEFAULT 0,
  tz TEXT,
  source_id TEXT NOT NULL DEFAULT 'local',
  external_id TEXT,
  etag TEXT,
  set_by TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'planned',
  read_only INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  rev INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
, meeting TEXT) STRICT;
CREATE TABLE calendar_sources (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  color TEXT,
  visible INTEGER NOT NULL DEFAULT 1,
  writable INTEGER NOT NULL DEFAULT 0,
  secret_id TEXT,
  write_calendar_id TEXT,
  sync_token TEXT,
  pc_device_id TEXT,
  status TEXT NOT NULL DEFAULT 'ok',
  error TEXT,
  last_sync_at INTEGER,
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE split_groups (
  id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  parent_run_id TEXT NOT NULL, conversation_id TEXT, task_id TEXT, source TEXT, source_label TEXT, thread TEXT NOT NULL,
  mode_key TEXT, cwd TEXT, goal TEXT NOT NULL, ultra INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL, started_at INTEGER, ended_at INTEGER, gathered_at INTEGER
, parent_session TEXT) STRICT;
CREATE TABLE splits (
  id TEXT PRIMARY KEY, group_id TEXT NOT NULL REFERENCES split_groups(id) ON DELETE CASCADE,
  agent_id TEXT NOT NULL, idx INTEGER NOT NULL, title TEXT NOT NULL, brief TEXT NOT NULL, returns TEXT,
  context TEXT NOT NULL DEFAULT 'fork', model TEXT, effort TEXT, "after" TEXT NOT NULL DEFAULT '[]', worktree INTEGER NOT NULL DEFAULT 0,
  fork TEXT, branch TEXT, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, error TEXT,
  created_at INTEGER NOT NULL, started_at INTEGER, ended_at INTEGER, temperature REAL, chat TEXT, gathered_at INTEGER, pick TEXT, notify INTEGER NOT NULL DEFAULT 0, UNIQUE (group_id, idx)
) STRICT;
CREATE TABLE vector_files (
  id INTEGER PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  path TEXT NOT NULL,
  mtime INTEGER NOT NULL,
  size INTEGER NOT NULL,
  model TEXT NOT NULL,
  chunks INTEGER NOT NULL,
  done INTEGER NOT NULL,
  embedded_at INTEGER NOT NULL
) STRICT;
CREATE TABLE vector_chunks (
  rowid INTEGER PRIMARY KEY,
  file_id INTEGER NOT NULL REFERENCES vector_files(id) ON DELETE CASCADE,
  chunk INTEGER NOT NULL,
  line_from INTEGER,
  line_to INTEGER,
  vector BLOB NOT NULL,
  snippet TEXT NOT NULL,
  UNIQUE (file_id, chunk)
) STRICT;
CREATE TABLE context_items (
  agent_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  run_id TEXT,
  "order" INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  tokens INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'keep',
  condensed TEXT,
  pinned_until INTEGER,
  origin_engine TEXT,
  origin_model TEXT,
  ref TEXT,
  applied TEXT NOT NULL DEFAULT 'keep',
  marked_by TEXT,
  mark_reason TEXT,
  marked_at INTEGER,
  bytes INTEGER NOT NULL DEFAULT 0,
  pruned_at INTEGER
, pc TEXT, changed INTEGER NOT NULL DEFAULT 0) STRICT;
CREATE TABLE "tasks" (
  id TEXT PRIMARY KEY, conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  message_id TEXT, parent_id TEXT REFERENCES tasks(id) ON DELETE CASCADE, kind TEXT NOT NULL DEFAULT 'todo',
  title TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open',
  assignee_kind TEXT NOT NULL DEFAULT 'team', assignee_id TEXT, created_by TEXT NOT NULL,
  priority INTEGER NOT NULL DEFAULT 0, "at" INTEGER, minutes INTEGER, depends_on TEXT NOT NULL DEFAULT '[]',
  done_when TEXT, widget TEXT, waiting_on TEXT, result TEXT,
  ledger TEXT NOT NULL DEFAULT '{}', sort REAL NOT NULL DEFAULT 0, rev INTEGER NOT NULL DEFAULT 0, client_id TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, completed_at INTEGER, assigned_by TEXT,
  private INTEGER NOT NULL DEFAULT 0, space_id TEXT, source TEXT, source_label TEXT, files TEXT NOT NULL DEFAULT '[]'
) STRICT;
CREATE TABLE context_seq (n INTEGER NOT NULL) STRICT;
CREATE TABLE managed_paths (
  engine TEXT NOT NULL, account_id TEXT NOT NULL, session_ref TEXT NOT NULL, device_id TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL, masker_version INTEGER NOT NULL, cli_version TEXT, transcript TEXT, transcript_bytes INTEGER,
  tail_sha256 TEXT, catalog_epoch INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL,
  PRIMARY KEY (engine, account_id, session_ref)
) STRICT;
CREATE TABLE catalog_epoch (n INTEGER NOT NULL) STRICT;
CREATE TABLE users (
  n INTEGER PRIMARY KEY, ref TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, added_at INTEGER NOT NULL, added_by INTEGER
, facts TEXT) STRICT;
CREATE TABLE stamp_counters (user INTEGER PRIMARY KEY, counter INTEGER NOT NULL) STRICT;
CREATE TABLE schedule_runs (
  id INTEGER PRIMARY KEY,
  schedule_id TEXT NOT NULL REFERENCES schedules(id) ON UPDATE CASCADE ON DELETE CASCADE,
  planned_at INTEGER NOT NULL,
  handled_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('wake-queued', 'sent', 'missed', 'skipped', 'failed')),
  reason TEXT
) STRICT;
CREATE TABLE account_credit_owner (
  account_id TEXT PRIMARY KEY NOT NULL,
  secret_id TEXT NOT NULL,
  proof TEXT,
  revision TEXT,
  held INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE TABLE account_credit_salt (id INTEGER PRIMARY KEY CHECK (id = 1), salt BLOB NOT NULL) STRICT;
CREATE TABLE initiator_insertions (
  insertion_id INTEGER PRIMARY KEY AUTOINCREMENT,
  message_id TEXT NOT NULL UNIQUE REFERENCES messages(id) ON DELETE CASCADE,
  nonce BLOB NOT NULL DEFAULT (randomblob(16))
) STRICT;
CREATE TABLE feed (
  kind TEXT NOT NULL,
  id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  l INTEGER NOT NULL,
  at INTEGER NOT NULL,
  by TEXT NOT NULL DEFAULT '',
  gone INTEGER NOT NULL DEFAULT 0,
  h TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (kind, id)
) WITHOUT ROWID;
CREATE TABLE pending_deliveries (
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  scoped INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX agents_manager ON agents(manager_id);
CREATE INDEX conversations_recent ON conversations(archived_at, pinned, last_message_at);
CREATE INDEX members_member ON members(member_id, left_at);
CREATE UNIQUE INDEX messages_client ON messages(conversation_id, client_id) WHERE client_id IS NOT NULL;
CREATE INDEX messages_task ON messages(task_id) WHERE task_id IS NOT NULL;
CREATE INDEX schedules_due ON schedules(active, next_at);
CREATE INDEX wakes_due ON wakes(claimed_at, due_at);
CREATE INDEX wakes_agent ON wakes(agent_id);
CREATE INDEX runs_agent ON runs(agent_id, started_at);
CREATE INDEX runs_status ON runs(status);
CREATE INDEX run_items_run ON run_items(run_id, seq);
CREATE UNIQUE INDEX run_items_idem ON run_items(idem_key) WHERE idem_key IS NOT NULL;
CREATE INDEX knowledge_scope ON knowledge(scope, scope_id, expired_at);
CREATE INDEX spend_agent ON spend(agent_id, created_at);
CREATE INDEX media_conversation ON media(conversation_id, created_at);
CREATE INDEX media_kind ON media(kind, created_at);
CREATE INDEX messages_files ON messages(conversation_id, attachments) WHERE attachments <> '[]';
CREATE UNIQUE INDEX secrets_group_field ON secrets(group_id, field) WHERE group_id IS NOT NULL;
CREATE INDEX people_manager ON people(manager_id);
CREATE INDEX people_audit_person ON people_audit(person_id, at);
CREATE INDEX person_uploads_recent ON person_uploads(person_id, created_at);
CREATE INDEX person_uploads_file ON person_uploads(file_id);
CREATE INDEX calendar_events_owner_start ON calendar_events(owner_id, start_at);
CREATE INDEX calendar_events_task ON calendar_events(task_id);
CREATE UNIQUE INDEX calendar_events_external ON calendar_events(source_id, external_id);
CREATE INDEX calendar_sources_owner ON calendar_sources(owner_id);
CREATE INDEX runs_task ON runs(task_id, started_at);
CREATE INDEX runs_source ON runs(agent_id, source, started_at);
CREATE INDEX split_groups_agent ON split_groups(agent_id, created_at);
CREATE INDEX split_groups_parent ON split_groups(parent_run_id);
CREATE INDEX split_groups_thread ON split_groups(agent_id, thread, status);
CREATE INDEX splits_agent_status ON splits(agent_id, status);
CREATE INDEX runs_split ON runs(split_id) WHERE split_id IS NOT NULL;
CREATE INDEX vector_files_model ON vector_files(model, embedded_at);
CREATE UNIQUE INDEX context_items_id ON context_items(agent_id, conversation_id, item_id);
CREATE UNIQUE INDEX context_items_order ON context_items(agent_id, conversation_id, "order");
CREATE INDEX context_items_ref ON context_items(agent_id, conversation_id, ref) WHERE ref IS NOT NULL;
CREATE INDEX context_items_chat ON context_items(conversation_id);
CREATE INDEX messages_streaming ON messages(conversation_id) WHERE state = 'streaming';
CREATE INDEX media_preview_file ON media(preview_file_id) WHERE preview_file_id IS NOT NULL;
CREATE INDEX tasks_assignee ON tasks(assignee_id, status);
CREATE INDEX tasks_conversation ON tasks(conversation_id, parent_id);
CREATE INDEX tasks_board ON tasks(status, assignee_kind, "at");
CREATE INDEX tasks_at ON tasks("at") WHERE "at" IS NOT NULL;
CREATE INDEX tasks_parent ON tasks(parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX context_items_changed ON context_items(changed);
CREATE INDEX managed_paths_updated ON managed_paths(updated_at);
CREATE INDEX tasks_message ON tasks(message_id) WHERE message_id IS NOT NULL;
CREATE UNIQUE INDEX devices_n ON devices(n) WHERE n IS NOT NULL;
CREATE INDEX schedule_runs_recent ON schedule_runs(schedule_id, id DESC);
CREATE INDEX account_credit_owner_secret ON account_credit_owner(secret_id);
CREATE UNIQUE INDEX feed_seq ON feed (seq);
CREATE INDEX feed_l ON feed (l);
CREATE INDEX run_items_answers ON run_items(run_id, seq) WHERE kind = 'note' AND name = 'Answer';
CREATE INDEX run_items_opened ON run_items(run_id) WHERE kind = 'tool_call' AND name = 'knowledge.open';
CREATE TRIGGER context_items_changed_insert AFTER INSERT ON context_items BEGIN
  UPDATE context_seq SET n = n + 1;
  UPDATE context_items SET changed = (SELECT n FROM context_seq)
  WHERE agent_id = NEW.agent_id AND conversation_id = NEW.conversation_id AND item_id = NEW.item_id;
END;
CREATE TRIGGER context_items_changed_update AFTER UPDATE ON context_items WHEN NEW.changed = OLD.changed BEGIN
  UPDATE context_seq SET n = n + 1;
  UPDATE context_items SET changed = (SELECT n FROM context_seq)
  WHERE agent_id = NEW.agent_id AND conversation_id = NEW.conversation_id AND item_id = NEW.item_id;
END;
CREATE TRIGGER catalog_epoch_insert AFTER INSERT ON secrets BEGIN
  UPDATE catalog_epoch SET n = n + 1;
END;
CREATE TRIGGER catalog_epoch_update AFTER UPDATE OF cipher ON secrets WHEN NEW.cipher IS NOT OLD.cipher BEGIN
  UPDATE catalog_epoch SET n = n + 1;
END;
CREATE TRIGGER accounts_plan_voice_on AFTER INSERT ON accounts
  WHEN NEW.provider = 'codex' AND NEW.auth = 'cli' AND NEW.plan_voice = 0
BEGIN
  UPDATE accounts SET plan_voice = 1 WHERE id = NEW.id;
END;
CREATE TRIGGER credit_owner_account_change AFTER UPDATE OF provider, auth, base_url, secret_id, env_var, credits ON accounts
WHEN OLD.provider IS NOT NEW.provider OR OLD.auth IS NOT NEW.auth OR OLD.base_url IS NOT NEW.base_url
  OR OLD.secret_id IS NOT NEW.secret_id OR OLD.env_var IS NOT NEW.env_var OR OLD.credits IS NOT NEW.credits
BEGIN
  UPDATE account_credit_owner SET proof = NULL WHERE account_id = OLD.id;
END;
CREATE TRIGGER credit_owner_account_remove AFTER DELETE ON accounts BEGIN
  UPDATE account_credit_owner SET proof = NULL WHERE account_id = OLD.id;
END;
CREATE TRIGGER credit_owner_account_insert AFTER INSERT ON accounts BEGIN
  UPDATE account_credit_owner SET proof = NULL WHERE account_id = NEW.id;
END;
CREATE TRIGGER credit_owner_secret_change AFTER UPDATE OF cipher, kind, id ON secrets
WHEN OLD.cipher IS NOT NEW.cipher OR OLD.kind IS NOT NEW.kind OR OLD.id IS NOT NEW.id
BEGIN
  UPDATE account_credit_owner SET proof = NULL WHERE secret_id IN (OLD.id, NEW.id);
END;
CREATE TRIGGER credit_owner_secret_remove AFTER DELETE ON secrets BEGIN
  UPDATE account_credit_owner SET proof = NULL WHERE secret_id = OLD.id;
END;
CREATE TRIGGER credit_owner_secret_insert AFTER INSERT ON secrets BEGIN
  UPDATE account_credit_owner SET proof = NULL WHERE secret_id = NEW.id;
END;
INSERT INTO "meta" VALUES ('schema', '151');
INSERT INTO "context_seq" VALUES (0);
INSERT INTO "catalog_epoch" VALUES (0);
INSERT INTO "users" VALUES (1, 'human', 'human', 1797936906397, NULL, NULL);
INSERT INTO "account_credit_salt" VALUES (1, zeroblob(32));
