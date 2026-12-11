// One table for the CLI engines' own tools (security/native-needs.ts): Claude Code's tools, ACP's kinds and Codex's
// approval requests map to the switch they pass, the files they name and how a web step finds its site; an unknown
// one is commands (Claude Code's with its files); a step that only thinks asks nothing.
// Owns: these assertions only. Never: a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nativeNeed } from '../../../src/runtime/security/native-needs.ts';
import { nativeStep } from '../../../src/runtime/engines/claude/permissions.ts';
import { acpStep } from '../../../src/runtime/engines/acp/permissions.ts';

test('the shared table: reads, writes, commands and web for every engine', () => {
  assert.deepEqual(nativeNeed('claude', 'Grep'), { capability: 'read', files: true });
  assert.deepEqual(nativeNeed('claude', 'NotebookEdit'), { capability: 'write', files: true });
  assert.deepEqual(nativeNeed('claude', 'Bash'), { capability: 'commands' });
  assert.deepEqual(nativeNeed('claude', 'WebSearch'), { capability: 'web', web: 'search' });
  assert.deepEqual(nativeNeed('claude', 'WebFetch'), { capability: 'web', web: 'url' });
  assert.deepEqual(nativeNeed('claude', 'TodoWrite'), { capability: 'commands', files: true }, 'unknown: commands with its files');
  assert.deepEqual(nativeNeed('acp', 'search'), { capability: 'read', files: true });
  assert.deepEqual(nativeNeed('acp', 'move'), { capability: 'write', files: true });
  assert.equal(nativeNeed('acp', 'think'), null, 'thinking asks nothing');
  assert.deepEqual(nativeNeed('acp', 'switch_mode'), { capability: 'commands' });
  assert.deepEqual(nativeNeed('codex', 'fileChange'), { capability: 'write', files: true });
  assert.deepEqual(nativeNeed('codex', 'network'), { capability: 'web' });
});

test('the adapters read it: a Claude Code step and an ACP step', () => {
  assert.deepEqual(nativeStep('Read', { file_path: 'C:\\a.txt' }), { capability: 'read', paths: ['C:\\a.txt'], summary: 'Read C:\\a.txt' });
  assert.deepEqual(nativeStep('Bash', { command: 'npm i', path: 'C:\\w' }), { capability: 'commands', paths: [], summary: 'Run: npm i', ask: { detail: 'npm i' } });
  assert.deepEqual(nativeStep('WebFetch', { url: 'https://www.Example.com/x' }), { capability: 'web', paths: [], summary: 'Open https://www.Example.com/x', site: 'example.com' });
  assert.deepEqual(nativeStep('Task', { path: 'C:\\w' }), { capability: 'commands', paths: ['C:\\w'], summary: 'Use Task' });
  assert.equal(acpStep({ kind: 'think' }), undefined);
  assert.equal(acpStep({ kind: 'execute', rawInput: { command: 'ls' } })?.capability, 'commands');
  assert.equal(acpStep({ kind: 'fetch', rawInput: { url: 'https://docs.x.io/a' } })?.site, 'docs.x.io');
});
