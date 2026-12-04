-- Synthetic schema-103 (v0.3.9) profile content. Purely invented: the garden club "Gartenverein Beispiel", Mira, Ida, Bo.
-- Runs on top of apps/desktop/test/fixtures/schema-0.3.9.sql (main 82eb4db5), so every column is the published 0.3.9 one.
-- T = 1795000000000 ms (2026-11-18 11:06:40 UTC). No real person, company, customer or ORENDA datum is in here.

INSERT INTO meta (key, value) VALUES ('seed', 's103-synthetic-v1') ON CONFLICT(key) DO UPDATE SET value = excluded.value;

-- ---- users / firms: people, paired PCs, employer link, tokens -------------------------------------------------------------
INSERT INTO people (id, name, title, avatar, manager_id, scopes, status, created_at, updated_at, joined_at) VALUES
  ('p_mira', 'Mira Beispiel', 'Gartenleiterin', '{}', NULL, '{}', 'active', 1795000000000, 1795000000000, 1795000000000),
  ('p_ida_h', 'Ida Muster', 'Mitglied', '{}', 'p_mira', '{"spaces":["sp_garden"]}', 'active', 1795000000000, 1795000000000, 1795000000100);
INSERT INTO devices (id, name, kind, role, fingerprint, public_key, self, allow, paired_at) VALUES
  ('dev_laptop', 'Miras PC', 'pc', 'owner', 'synthetic-fingerprint', 'synthetic-key', 1, '{}', 1795000000000),
  ('dev_employer', 'Gartenbüro', 'pc', 'owner', 'synthetic-employer', 'synthetic-office-key', 0, '{"joinedAs":"employee"}', 1795000000200),
  ('dev_phone', 'Miras Telefon', 'phone', 'member', 'synthetic-phone-fp', 'synthetic-phone-key', 0, '{}', 1795000000300);
INSERT INTO tokens (id, device_id, kind, hash, scope, name, created_at, last_used_at) VALUES
  ('tok_browser', 'dev_browser', 'person', 'synthetic-hash-not-a-secret', '{"personId":"p_ida_h"}', 'Idas Browser', 1795000000400, 1795000000500);
INSERT INTO kv (ns, key, value, updated_at) VALUES
  ('device', 'identity', '{"id":"dev_laptop","fingerprint":"synthetic-fingerprint","cipher":"fake-ciphertext"}', 1795000000000),
  ('app', 'lang', 'de', 1795000000000),
  ('day', 'note', 'bleibt', 1795000000000);
INSERT INTO settings (key, value, updated_at) VALUES ('theme', '"dark"', 1795000000000);

-- ---- spaces, agents, chats, messages ----------------------------------------------------------------------------------------
INSERT INTO spaces (id, name, kind, created_at) VALUES ('sp_garden', 'Garden', 'project', 1795000000000), ('sp_office', 'Büro', 'project', 1795000000000);
INSERT INTO agents (id, name, role, avatar, space_id, manager_id, instructions, created_by, created_at, updated_at) VALUES
  ('ag_ida', 'Ida', 'Gartenplanung', '{}', 'sp_garden', NULL, 'Plane Beete. Antworte kurz.', 'human', 1795000000000, 1795000000000);
INSERT INTO agents (id, name, role, avatar, space_id, manager_id, instructions, created_by, created_at, updated_at) VALUES
  ('ag_bo', 'Bo', 'Einkauf', '{}', 'sp_office', 'ag_ida', 'Bestelle Saatgut nur nach Freigabe.', 'human', 1795000000000, 1795000000000);
INSERT INTO conversations (id, title, created_by, created_at, updated_at, space_id, last_message_at, last_seq) VALUES
  ('ch_garden', 'Garden chat', 'human', 1795000000000, 1795000000900, 'sp_garden', 1795000000900, 4),
  ('ch_office', 'Büro-Chat', 'human', 1795000000000, 1795000000800, 'sp_office', 1795000000800, 1),
  ('ch_dm', 'Ida privat', 'human', 1795000000000, 1795000000000, NULL, NULL, 0);
INSERT INTO conversations (id, title, created_by, created_at, updated_at, space_id, settings) VALUES
  ('ch_thread_a', 'Thread: Salbei', 'human', 1795000001000, 1795000001000, 'sp_garden', '{"anchorId":"msg_g1","parentId":"ch_garden"}'),
  ('ch_thread_b', 'Thread: verwaist', 'human', 1795000001000, 1795000001000, NULL, '{"anchorId":"msg_x","parentId":"ch_missing"}');
INSERT INTO members (conversation_id, member_id, kind, role, read_seq, joined_at) VALUES
  ('ch_garden', 'human', 'human', 'owner', 3, 1795000000000), ('ch_garden', 'ag_ida', 'agent', 'member', 4, 1795000000000),
  ('ch_office', 'human', 'human', 'owner', 1, 1795000000000), ('ch_office', 'ag_bo', 'agent', 'member', 1, 1795000000000);
INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, kind, body, attachments, created_at) VALUES
  ('msg_g1', 'ch_garden', 1, 'human', 'human', 'text', 'Plant the sage.', '[]', 1795000000100),
  ('msg_g2', 'ch_garden', 2, 'ag_ida', 'agent', 'text', 'Salbei ist notiert – Beet 3 ☀ (Größe 2×1 m).', '[{"fileId":"f_plan","name":"Beetplan.txt"}]', 1795000000200),
  ('msg_task1', 'ch_garden', 3, 'ag_ida', 'agent', 'task', 'Aufgabe: Beet vorbereiten', '[]', 1795000000300),
  ('msg_g4', 'ch_garden', 4, 'human', 'human', 'text', 'Danke!', '[]', 1795000000900),
  ('msg_o1', 'ch_office', 1, 'human', 'human', 'text', 'Saatgut bestellen?', '[]', 1795000000800);
INSERT INTO messages_fts (message_id, conversation_id, text) SELECT id, conversation_id, body FROM messages;
INSERT INTO files (id, name, mime, size, created_at, text_preview, refs) VALUES
  ('f_plan', 'Beetplan.txt', 'text/plain', 21, 1795000000200, 'Beet 3: Salbei', 1);
INSERT INTO engine_sessions (agent_id, conversation_id, engine, session_ref, cursor_seq, generation, updated_at) VALUES
  ('ag_ida', 'ch_garden', 'claude', 'synthetic-session-ref', 4, 1, 1795000000900);
INSERT INTO context_items (agent_id, conversation_id, item_id, kind, "order", created_at, tokens, title) VALUES
  ('ag_ida', 'ch_garden', 'it_1', 'message', 1, 1795000000100, 10, 'Plant the sage.'),
  ('ag_ida', 'ch_garden', 'it_2', 'message', 2, 1795000000200, 7, 'Salbei ist notiert');

-- ---- memory notes in the database (their files are written by the builder) ---------------------------------------------------
INSERT INTO knowledge (id, scope, scope_id, kind, title, body, tags, source, recorded_at, created_by) VALUES
  ('kn_1', 'company', NULL, 'fact', 'Vereinsname', 'Der Verein heißt Gartenverein Beispiel.', '["verein"]', 'human', 1795000000000, 'human'),
  ('kn_2', 'agent', 'ag_ida', 'preference', 'Beetfarben', 'Mira bevorzugt Salbei und Lavendel.', '["beet"]', 'chat:ch_garden', 1795000000100, 'ag_ida');
INSERT INTO knowledge_fts (knowledge_id, title, body) SELECT id, title, body FROM knowledge;

-- ---- tasks (legacy 0.3.9 columns) -------------------------------------------------------------------------------------------
INSERT INTO tasks (id, conversation_id, title, notes, assignee_kind, created_by, created_at, updated_at) VALUES
  ('task_q1', 'ch_garden', 'Garden work', 'Keep the old notes.', 'human', 'human', 1795000000000, 1795000000000);
INSERT INTO tasks (id, parent_id, title, assignee_kind, due_at, estimate_min, estimate_source, spent_ms, goal, mode, human_reason, attempts, started_at, created_by, created_at, updated_at) VALUES
  ('task_due', 'task_q1', 'Plant sage', 'human', 1795003600000, 15, 'person', 120000, 'Salbei im Beet 3', 'deep', 'wartet auf Wetter', 3, 1795000000500, 'human', 1795000000000, 1795000000000);
INSERT INTO tasks (id, parent_id, title, assignee_kind, created_by, created_at, updated_at) VALUES
  ('task_grand', 'task_due', 'Loch graben', 'human', 'human', 1795000000000, 1795000000000);
INSERT INTO tasks (id, parent_id, title, assignee_kind, "window", created_by, created_at, updated_at) VALUES
  ('task_win', 'task_q1', 'Samen sortieren', 'human', '{"date":"2026-11-20","notBefore":"10:30"}', 'human', 1795000000000, 1795000000000),
  ('task_win2', 'task_q1', 'Gießplan drucken', 'human', '{"date":"2026-11-21"}', 'human', 1795000000000, 1795000000000),
  ('task_timer', 'task_q1', 'Frostschutz prüfen', 'human', NULL, 'human', 1795000000000, 1795000000000),
  ('task_block', 'task_q1', 'Kompost wenden', 'human', NULL, 'human', 1795000000000, 1795000000000);
INSERT INTO tasks (id, parent_id, title, status, assignee_kind, waiting_on, created_by, created_at, updated_at) VALUES
  ('task_snooze', 'task_q1', 'Zaun streichen', 'waiting', 'human', '{"on":"outside","why":"Snoozed","until":1795086400000}', 'human', 1795000000000, 1795000000000),
  ('task_otherwait', 'task_q1', 'Rasen mähen', 'waiting', 'human', '{"on":"who","who":"ag_ida","why":"Ask Ida"}', 'human', 1795000000000, 1795000000000),
  ('task_paused', 'task_q1', 'Teich reinigen', 'waiting', 'human', '{"on":"who","who":"human","why":"Paused by you","since":1795000000000}', 'human', 1795000000000, 1795000000000);
INSERT INTO tasks (id, title, assignee_kind, assignee_id, due_at, estimate_min, estimate_source, created_by, created_at, updated_at) VALUES
  ('task_agent', 'Saatgutliste prüfen', 'agent', 'ag_ida', 1795000999000, 30, 'agent', 'human', 1795000000000, 1795000000000);
INSERT INTO tasks (id, title, assignee_kind, assignee_id, prep, created_by, created_at, updated_at) VALUES
  ('task_prep', 'Beet vorbereiten', 'human', NULL,
   '{"byAgentId":"ag_ida","note":"Beet vorbereitet","links":[{"label":"Plan","url":"https://example.invalid/plan"}]}', 'human', 1795000000000, 1795000000000);
INSERT INTO tasks (id, conversation_id, message_id, title, assignee_kind, created_by, created_at, updated_at) VALUES
  ('task_card', 'ch_garden', 'msg_task1', 'Aufgabe: Beet vorbereiten', 'human', 'ag_ida', 1795000000300, 1795000000300);
INSERT INTO tasks (id, conversation_id, message_id, title, assignee_kind, created_by, created_at, updated_at) VALUES
  ('task_ask', 'ch_office', 'msg_o1', 'Saatgut bestellen', 'human', 'human', 1795000000800, 1795000000800);
INSERT INTO tasks (id, title, assignee_kind, ledger, created_by, created_at, updated_at) VALUES
  ('task_ledger', 'Ledger prüfen', 'human', '{"stalls":3,"givenIn":"ch_garden","keep":"yes"}', 'human', 1795000000000, 1795000000000);
INSERT INTO tasks (id, title, status, assignee_kind, result, completed_at, created_by, created_at, updated_at) VALUES
  ('task_done', 'Salbei gepflanzt', 'done', 'human', '{"summary":"Salbei gepflanzt"}', 1795000000700, 'human', 1795000000000, 1795000000700);
INSERT INTO tasks (id, title, assignee_kind, created_by, created_at, updated_at) VALUES
  ('task_alone', 'Einzelne Notiz', 'human', 'human', 1795000000000, 1795000000000);
INSERT INTO tasks_fts (rowid, task_id, text) SELECT rowid, id, lower(title || ' ' || notes) FROM tasks;

-- ---- calendar / planning ----------------------------------------------------------------------------------------------------
INSERT INTO calendar_sources (id, owner_id, kind, label, created_at) VALUES ('cs_ics', 'human', 'ics', 'Garten-Kalender', 1795000000000);
INSERT INTO calendar_events (id, owner_id, kind, task_id, title, notes, start_at, end_at, source_id, set_by, created_by, created_at, updated_at) VALUES
  ('ev_fest', 'human', 'event', NULL, 'Gartenfest', 'Mit Kuchen', 1795600000000, 1795607200000, 'cs_ics', 'human', 'human', 1795000000000, 1795000000000),
  ('ev_block', 'human', 'block', 'task_block', NULL, NULL, 1795010800000, 1795013500000, 'local', 'ag_ida', 'ag_ida', 1795000000000, 1795000000000),
  ('ev_focus', 'human', 'focus', NULL, 'Fokuszeit', NULL, 1795020000000, 1795023600000, 'local', 'ag_ida', 'ag_ida', 1795000000000, 1795000000000);
INSERT INTO task_estimates (owner_id, key_hash, category, minutes, samples, person_set, updated_at) VALUES
  ('human', 'hash-a', 'garten', 20, 4, 1, 1795000000000), ('ag_ida', 'hash-b', NULL, 45, 2, 0, 1795000000000);
INSERT INTO day_briefings (owner_id, date, data, created_at) VALUES
  ('human', '2026-11-18', '{"summary":"Heute: Salbei pflanzen"}', 1795000000000),
  ('human', '2026-11-19', '{"summary":"Morgen: Samen sortieren"}', 1795000000000);
INSERT INTO kv (ns, key, value, updated_at) VALUES
  ('day', 'planned:2026-11-18', '{"at":1795003600000}', 1795000000000),
  ('day', 'stale-asks', '[]', 1795000000000),
  ('tasks', 'ringsTo', '1795005000000', 1795000000000),
  ('sync', 'cursor:dev_employer', '42', 1795000000000);
INSERT INTO schedules (id, owner_id, conversation_id, task_id, kind, title, spec, payload, next_at, last_at, runs, active, created_at) VALUES
  ('sch_agent', 'ag_ida', NULL, NULL, 'routine', 'Beete prüfen', '{"cron":"0 8 * * 1"}', '{"note":"Wetter","taskTemplate":{"title":"Beete prüfen","notes":"Wasser"}}', 1795600000000, NULL, 0, 1, 1795000000000),
  ('sch_human', 'human', 'ch_garden', NULL, 'routine', 'Gießen', '{"cron":"0 18 * * *"}', '{"body":"Gießen!"}', 1795600000000, NULL, 0, 1, 1795000000000),
  ('sch_timer', 'human', NULL, 'task_timer', 'timer', 'Frost', '{"at":1795007200000}', '{}', 1795007200000, NULL, 0, 1, 1795000000000),
  ('sch_old_inactive', 'ag_ida', NULL, NULL, 'routine', 'Alt', '{"cron":"0 8 * * 1"}', '{"note":"alt"}', NULL, 1795000000000, 3, 0, 1795000000000),
  ('sch_recent_inactive', 'ag_ida', NULL, NULL, 'routine', 'Jung', '{"cron":"30 7 * * 1-5"}', '{"note":"jung"}', NULL, 1796256000000, 1, 0, 1795000000000);
