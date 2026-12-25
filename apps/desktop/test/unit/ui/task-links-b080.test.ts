// B-080 – what the person can reach from a chat, checked on the components' source (the unit tests
// have no DOM): a chat's task status line opens the task (same text and time) – a pointer and a hover underline show it;
// a message's files are first in its menu (Open, and on the desktop Show in folder); the pane's file tab wraps long
// lines and keeps in step by fraction. 04.12.2026: the step and result tests went with StepList and ResultView. (Work's search, report and detail went with Work – Quests 20.11.2026; the Tasks page's search is
// tasks/task-search.ts, tested in test/unit/tasks-page.)
// Owns: these assertions only. Never: renders.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const UI = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../src/ui');
const source = (name: string): string => readFileSync(path.join(UI, name), 'utf8');

test('a task status line in a chat is a button that opens the task; other status lines stay quiet rows', () => {
  const item = source('chat/MessageItem.tsx');
  assert.match(item, /status\?\.type\.startsWith\('task_'\)/, 'only task_* lines');
  assert.match(item, /const id = status\.details\?\.taskId;\s*return typeof id === 'string' && id \? id : message\.taskId;/, 'details.taskId, else the message\'s own');
  assert.match(item, /<button type="button" class=\{`\$\{kind\} open`\}[^>]*onClick=\{\(\) => openTask\(taskId\)\}>\{parts\}<\/button>/);
  // 22.12.2026 (2.1.103): in the task's own chat its line would lead to where the person already is – a quiet row there.
  assert.match(item, /const row = !taskId \|\| here \? <div class=\{kind\}[^>]*>\{parts\}<\/div>/, 'the same text and time either way');
  assert.equal((item.match(/<StatusLineRow /g) ?? []).length, 1, 'one shape: a burst of one line and of many render their lines alike');
});

test('the task line shows it opens: a pointer and a hover underline, no box change', () => {
  const chat = readFileSync(path.join(UI, 'styles', 'chat.css'), 'utf8');
  assert.match(chat, /\.status-line\.open:hover > span \{ text-decoration: underline; text-underline-offset: 3px; \}/);
});

test('a message\'s files come first in its menu: Open <name>, and on the desktop Show <name> in folder', () => {
  const actions = source('chat/MessageActions.tsx');
  assert.match(actions, /label: `Open \$\{attachment\.name\}`, onSelect: \(\) => openAttachment\(attachment, message\.conversationId\)/);
  assert.match(actions, /const reveal = platform === 'desktop' && can\('files\.open'\);/);
  assert.match(actions, /label: `Show \$\{attachment\.name\} in folder`, onSelect: \(\) => showAttachment\(attachment\)/);
  assert.match(actions, /return files\.length \? \[\{ items: files \}, \{ items \}\] : \[\{ items \}\];/);
  const attachments = source('chat/Attachments.tsx');
  assert.match(attachments, /export function openAttachment\(/);
  assert.match(attachments, /export function showAttachment\(attachment: Attachment\): void \{\s*if \(isLocalFile\(attachment\.fileId\)\) return;\s*rpc\.call\('files\.open', \{ id: attachment\.fileId, reveal: true \}\)\.catch/);
});

test('the pane\'s file tab wraps a long line and keeps in step by fraction', () => {
  const view = source('workspace/FileView.tsx');
  assert.match(view, /wrap="soft"/);
  // 22.11.2026: a Markdown file also has a read page; whichever of the field and the page is shown keeps its place by fraction (false).
  assert.match(view, /const shown = state\.phase === 'text' \? state\.revision : -1;/);
  assert.match(view, /useScrollPosition\(id, area, read \? -2 : shown, false\)/);
  assert.match(view, /useScrollPosition\(id, page, read \? shown : -2, false\)/);
  const css = readFileSync(path.join(UI, 'styles', 'file-tab.css'), 'utf8');
  assert.match(css, /\.file-field \{[^}]*white-space: pre-wrap; overflow-wrap: anywhere;/);
});
