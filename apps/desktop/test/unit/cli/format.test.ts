// The wf terminal client: its argument parser, how a chat is found by name, and control characters that never reach the
// terminal.
// Owns: these assertions only. Never: connects to a runtime.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkOptions, integer, parseArgs, timeoutMs } from '../../../src/runtime/wf-cli/args.ts';
import { CliError } from '../../../src/runtime/wf-cli/errors.ts';
import {
  formatMessage, namesOf, terminalJson, terminalText,
} from '../../../src/runtime/wf-cli/format.ts';
import { pickChat } from '../../../src/runtime/wf-cli/resolve.ts';
import { AT, agent, agentMember, chat, humanMember, message } from './fixtures.ts';

const manager = agent({ id: 'ag_manager0001', name: 'Manager', role: 'Manager' });
const editor = agent({ id: 'ag_editor00001', name: 'Video Editor', role: 'Editor', managerId: manager.id });
const name = namesOf([manager, editor]);

test('arguments: options anywhere, --name=value, -- ends options, - is an argument, unknown options refused', () => {
  const parsed = parseArgs(['--data', 'C:\\p', 'send', 'Launch', '--important', 'hello', '--', '--not-an-option', '-']);
  assert.equal(parsed.command, 'send');
  assert.deepEqual(parsed.args, ['Launch', 'hello', '--not-an-option', '-']);
  assert.equal(parsed.options.get('data'), 'C:\\p');
  assert.equal(parsed.options.get('important'), true);
  assert.deepEqual(parseArgs(['read', 'x', '--limit=5', '-1', '- item']).args, ['x', '-1', '- item']);
  assert.throws(() => parseArgs(['chats', '--colour']), (error: CliError) => error.kind === 'bad_request' && /--colour/.test(error.message));
  assert.throws(() => parseArgs(['chats', '-x']), /Unknown option -x/);
  assert.throws(() => parseArgs(['read', 'x', '--limit']), /--limit needs a value/);
  assert.throws(() => parseArgs(['read', 'x', '--limit', '--json']), /--limit needs a value/);
  assert.throws(() => parseArgs(['chats', '--all=yes']), /takes no value/);
  assert.equal(parseArgs(['-h']).options.get('help'), true);
  assert.throws(() => checkOptions(parseArgs(['chats', '--limit', '3']), ['all']), /wf chats does not take --limit/);
  checkOptions(parseArgs(['chats', '--all', '--json', '--data', 'x']), ['all']);
  assert.equal(integer(parseArgs(['read', 'x', '--limit', '7']), 'limit', 1, 200), 7);
  for (const bad of ['0', '201', '2.5', 'abc', '']) assert.throws(() => integer(parseArgs(['read', 'x', `--limit=${bad}`]), 'limit', 1, 200), /whole number from 1 to 200/);
  assert.equal(timeoutMs(parseArgs(['watch', 'x', '--timeout', '1.5'])), 1500);
  for (const bad of ['0', '-1', 'soon', '90000']) assert.throws(() => timeoutMs(parseArgs(['watch', 'x', `--timeout=${bad}`])), /--timeout/);
});

test('chat resolution: id, exact name, prefix, part of the name; main-list chats first; several matches are refused', () => {
  const launch = chat({ id: 'ch_launch0001', title: 'Launch', titleNamed: true });
  const launchRoom = chat({ id: 'ch_launchroom1', title: 'Launch', titleNamed: true, settings: { hiddenFromList: true } });
  const direct = chat({ id: 'ch_direct0001', members: [humanMember('ch_direct0001'), agentMember('ch_direct0001', editor.id)] });
  const budget = chat({ id: 'ch_budget0001', title: 'Budget 2027', titleNamed: true });
  const budgetOld = chat({ id: 'ch_budget0002', title: 'Budget 2026', titleNamed: true });
  const all = [launchRoom, launch, direct, budget, budgetOld];
  assert.equal(pickChat(all, 'ch_launchroom1', name).id, 'ch_launchroom1', 'an id always wins');
  assert.equal(pickChat(all, 'launch', name).id, 'ch_launch0001', 'exact folded name; the main list before team rooms');
  assert.equal(pickChat(all, 'video', name).id, 'ch_direct0001', 'prefix of the derived name');
  assert.equal(pickChat(all, '2027', name).id, 'ch_budget0001', 'part of the name');
  assert.throws(() => pickChat(all, 'budget', name), (error: CliError) => error.kind === 'bad_request' && /Budget 2027 \(ch_budget0001\), Budget 2026 \(ch_budget0002\)/.test(error.message));
  assert.throws(() => pickChat(all, 'nothing like it', name), (error: CliError) => error.kind === 'not_found' && /wf chats --all/.test(error.message));
  assert.throws(() => pickChat(all, '   ', name), (error: CliError) => error.kind === 'not_found');
});

test('terminal safety: control characters become U+FFFD, CR a line break; JSON escapes DEL/C1 losslessly', () => {
  assert.equal(terminalText('ok\u001b]52;c;cm0g\u0007\u001b[2K\rSent\u0008\u007f\u009b2J\tend\r\nnext'), 'ok\uFFFD]52;c;cm0g\uFFFD\uFFFD[2K\nSent\uFFFD\uFFFD\uFFFD2J\tend\nnext');
  assert.equal(terminalText('Plain text · äöü 🙂\n  indented'), 'Plain text · äöü 🙂\n  indented', 'ordinary text is untouched');
  const json = terminalJson(JSON.stringify({ body: 'a\u001b[8m\u009b\u007fz' }));
  assert.equal(json, String.raw`{"body":"a\u001b[8m\u009b\u007fz"}`);
  assert.equal(JSON.parse(json).body, 'a\u001b[8m\u009b\u007fz');
  assert.deepEqual(formatMessage(message({ id: 'm7', seq: 7, body: 'first\rSent to Launch.' }), name, AT), ['14:02  You: first', '       Sent to Launch.'], 'a lone CR starts an indented line');
});
