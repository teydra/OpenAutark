// 11.12.2026 (task 23.1.106, Sara's letters test on 0.3.52): a file the run wrote and its answer names by a short path
// (`Workforce/Brief.pdf`) becomes its absolute path in the stored line – the UI's path chip (ui/workspace/path-text.ts)
// takes only absolute paths. Both ways an agent's text lands: the closing answer (postAgentMessage) and a <chat> block or
// chat.send (send with runId). Owns: these assertions only. Never: real engines, files or network.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { agent, harness } from './harness.ts';
import { completeWrittenPaths, writtenFileNamed } from '../../../src/runtime/chat/written-paths.ts';

const PDF = '/var/tmp/ux/letters/Workforce/Brief-Vermieter-Heizung.pdf';

function setup(written: string[]) {
  const h = harness();
  h.org.add(agent('ag_mgr', 'Manager', { mode: 'manager' }));
  const chat = h.chats.create({ agentIds: ['ag_mgr'], createdBy: 'human' });
  h.db.run(`INSERT INTO runs (id, agent_id, trigger, status) VALUES ('run_1', 'ag_mgr', 'message', 'running')`);
  written.forEach((path, seq) => h.db.run(
    `INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES (?, 'run_1', ?, 'tool_result', 'files.write', ?, 0)`,
    [`ri_${seq}`, seq + 1, JSON.stringify({ ok: true, fileObservation: { path, kind: 'write' } })],
  ));
  h.db.run(`INSERT INTO run_items (id, run_id, seq, kind, name, data, created_at) VALUES ('ri_read', 'run_1', 99, 'tool_result', 'files.read', ?, 0)`,
    [JSON.stringify({ ok: true, fileObservation: { path: '/var/tmp/ux/letters/Workforce/Mietvertrag.pdf', kind: 'read' } })]);
  return { h, chat };
}

test('the closing answer: a short path of a file the run wrote is stored as its absolute path', () => {
  const { h, chat } = setup([PDF]);
  const line = h.chats.postAgentMessage(chat.id, 'ag_mgr', 'run_1', { body: 'Der Brief ist fertig:\n\n📄 `Workforce/Brief-Vermieter-Heizung.pdf`', state: 'final' });
  assert.equal(line.body, `Der Brief ist fertig:\n\n📄 \`${PDF}\``);
});

test('a <chat> block (send with runId) gets the same; without a runId, or by a person, nothing changes', () => {
  const { h, chat } = setup([PDF]);
  assert.equal(h.chats.send({ conversationId: chat.id, body: 'Hier: `Brief-Vermieter-Heizung.pdf`', authorId: 'ag_mgr', runId: 'run_1' }).body, `Hier: \`${PDF}\``);
  assert.equal(h.chats.send({ conversationId: chat.id, body: 'Hier: `Brief-Vermieter-Heizung.pdf`', authorId: 'ag_mgr' }).body, 'Hier: `Brief-Vermieter-Heizung.pdf`');
  assert.equal(h.chats.send({ conversationId: chat.id, body: 'Wo ist `Brief-Vermieter-Heizung.pdf`?', authorId: 'human', runId: 'run_1' }).body, 'Wo ist `Brief-Vermieter-Heizung.pdf`?');
});

test('only a file this run wrote, named by whole segments, once: read files, other names, fences and absolute paths stay', () => {
  const { h } = setup([PDF, '/var/tmp/ux/letters/Workforce/Brief-Vermieter-Heizung.html', '/home/a/x/notes.md', '/home/a/y/notes.md']);
  const done = (body: string) => completeWrittenPaths(h.db, 'run_1', body);
  assert.equal(done('`Workforce/Brief-Vermieter-Heizung.html`'), '`/var/tmp/ux/letters/Workforce/Brief-Vermieter-Heizung.html`');
  assert.equal(done('`Mietvertrag.pdf`'), '`Mietvertrag.pdf`', 'a file it only read');
  assert.equal(done('`Heizung.pdf`'), '`Heizung.pdf`', 'not a whole segment');
  assert.equal(done('`notes.md`'), '`notes.md`', 'two written files match: no guess');
  assert.equal(done('`x/notes.md`'), '`/home/a/x/notes.md`', 'one more segment makes it one');
  assert.equal(done('`Workforce`'), '`Workforce`', 'no extension: a word, not a file');
  assert.equal(done(`\`${PDF}\``), `\`${PDF}\``, 'already absolute');
  assert.equal(done('```\n`Brief-Vermieter-Heizung.pdf`\n```'), '```\n`Brief-Vermieter-Heizung.pdf`\n```', 'fenced code stays');
  assert.equal(completeWrittenPaths(h.db, 'run_other', '`Brief-Vermieter-Heizung.pdf`'), '`Brief-Vermieter-Heizung.pdf`', 'another run wrote nothing');
});

test('Windows: backslashes or slashes, any case, name the written file', () => {
  const written = ['C:\\Users\\Ada\\Workforce\\Brief.pdf'];
  assert.equal(writtenFileNamed('Workforce\\Brief.pdf', written), written[0]);
  assert.equal(writtenFileNamed('workforce/brief.PDF', written), written[0]);
  assert.equal(writtenFileNamed('C:\\Users\\Ada\\Workforce\\Brief.pdf', written), undefined, 'an absolute path is the chip already');
});

test('an edited answer gets the same chip: the edit runs the same completion as the post', () => {
  const { h, chat } = setup([PDF]);
  const line = h.chats.postAgentMessage(chat.id, 'ag_mgr', 'run_1', { body: 'Fertig.', state: 'final' });
  const edited = h.chats.edit(line.id, 'Der Brief ist neu:\n\n📄 `Workforce/Brief-Vermieter-Heizung.pdf`', 'ag_mgr');
  assert.equal(edited.body, `Der Brief ist neu:\n\n📄 \`${PDF}\``);
});
