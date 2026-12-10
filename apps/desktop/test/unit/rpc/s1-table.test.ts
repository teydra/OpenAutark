// Handler table completeness (R3-S1): every method in src/shared/api/methods.ts (or in a shared
// file augmenting its Methods) is registered exactly once by the handler modules,
// and the S1 modules cover their method groups.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import { HandlerTable, scopeDenial } from '../../../src/runtime/rpc/table.ts';
import { register as portability } from '../../../src/runtime/rpc/handlers/portability.ts';
import { register as taskCenter } from '../../../src/runtime/rpc/handlers/task-center.ts';
import { register as agentCore } from '../../../src/runtime/rpc/handlers/agent-core.ts';
import { register as providers } from '../../../src/runtime/rpc/handlers/providers.ts';
import { register as chatFiles } from '../../../src/runtime/rpc/handlers/chat-files.ts';
import { register as filesPath } from '../../../src/runtime/rpc/handlers/files-path.ts';
import { register as texts } from '../../../src/runtime/rpc/handlers/texts.ts';
import { register as orgVoice } from '../../../src/runtime/rpc/handlers/org-voice.ts';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { s1Table } from './s1-helpers.ts';

const METHODS_FILE = path.resolve(import.meta.dirname, '../../../src/shared/api/methods.ts');
const S1_GROUPS = ['system', 'events', 'settings', 'ui', 'spaces', 'agents', 'runs', 'chats', 'messages', 'blocks', 'tasks', 'todos', 'schedules', 'knowledge', 'skills', 'modes', 'files'];

const SHARED_DIR = path.resolve(import.meta.dirname, '../../../src/shared');
/** A module augmentation of Methods in another shared file (methods.ts is at its size limit – O5). */
// an augmentation names the contract file from anywhere in src/shared, or as './methods.ts' from inside shared/api
const AUGMENTATION = /^declare module '(?:[^']*api\/|\.\/)methods\.ts' \{([\s\S]*?)^\}/m;

/** Method names of methods.ts and of every shared file that augments its Methods. */
function contractMethods(): string[] {
  const sources = [readFileSync(METHODS_FILE, 'utf8')];
  for (const name of readdirSync(SHARED_DIR, { recursive: true, encoding: 'utf8' })) {
    if (!name.endsWith('.ts')) continue;
    const block = AUGMENTATION.exec(readFileSync(path.join(SHARED_DIR, name), 'utf8'));
    if (block) sources.push(block[1]);
  }
  return sources.flatMap((source) => [...source.matchAll(/^\s+'([a-z][A-Za-z]*\.[A-Za-z]+)':\s*\{/gm)].map((match) => match[1])).sort();
}

/** Methods of the S1 groups that live in other modules (agents.export and system.backup/restore: portability.ts). */
function portabilityMethods(): Set<string> {
  const table = new HandlerTable();
  portability(table);
  taskCenter(table); // tasks.addLine
  agentCore(table); // agents.core/saveMainSkill/setHome/openHome live with the agent core folders
  providers(table);
  chatFiles(table); // chats.direct/export live with the default 1:1 and the chat folders
  filesPath(table); // files.readPath/writePath/listPath live with the pane's file tab
  texts(table); // agents.prompt/setText live with the AI texts (KI-Texte 02.12.2026)
  orgVoice(table); // agents.voices/voiceSample live with an agent's own voice (3.4.24)
  return new Set(table.methods());
}

test('S1 modules register every method of their groups', () => {
  const r4 = portabilityMethods();
  const mine = contractMethods().filter((method) => S1_GROUPS.includes(method.split('.')[0]) && !r4.has(method));
  assert.deepEqual(s1Table().methods(), mine);
});

test('createHandlerTable registers the whole contract exactly once', () => {
  const table = createHandlerTable(); // throws on duplicates
  assert.deepEqual(table.methods(), contractMethods());
});

test('every paired device calls every method; the secure ones only over a secure transport (Einfach-Runde 2)', () => {
  const table = createHandlerTable();
  const device = (secure: boolean): ClientScope => ({ kind: 'device', deviceId: 'dev_x', secure });
  const denial = (method: string, scope: ClientScope) => scopeDenial(table.get(method)!.rule, scope);
  for (const method of ['todos.list', 'tasks.addLine', 'chats.list', 'messages.send', 'tasks.list', 'agents.update', 'settings.update', 'schedules.update', 'runs.cancel']) {
    assert.equal(denial(method, device(false)), undefined, method + ' over plain LAN http');
  }
  for (const method of ['secrets.list', 'accounts.list', 'files.readPath', 'chats.delete', 'files.open', 'system.resources', 'skills.delete']) {
    assert.equal(denial(method, device(false)), 'insecure', method + ' over plain LAN http');
    assert.equal(denial(method, device(true)), undefined, method + ' over a secure transport');
  }
});
