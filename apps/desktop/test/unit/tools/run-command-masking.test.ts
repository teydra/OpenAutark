// 0.3.19, the masked engine shell (tools/builtin/command.ts runCommand – what shell.exec runs for Claude's and Codex's
// agent threads now that their native shells are off): each pipe is masked whole – catalog values (secrets.redact) and
// key shapes (maskKeyShapes) – before the streams are joined or capped; a timeout review sees counts, never output; an
// overflow, abort, pipe error or failing redactor withholds the output; a spawn error carries no raw text. Ported from the
// reviewed draft's fixture tests (fixture-tests/run-command.test.mjs), unchanged in substance.
// Owns: these assertions only. Never: a real key – the values below are synthetic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { finalizeOutput, redactOutput, uncutProof } from '../../../src/runtime/tools/outputs.ts';
import { cachedResult, journalResult } from '../../../src/runtime/tools/journal.ts';
import { ledgerSetup } from '../context/ledger-fixture.ts';
import { runCommand } from '../../../src/runtime/tools/builtin/command.ts';
import { Redactor } from '../../../src/runtime/secrets/redact.ts';
import type { ShellSpawn } from '../../../src/runtime/tools/builtin/files.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import type { ToolTimeoutDecision } from '../../../src/runtime/tools/timeout.ts';

const catalog = 'synthetic-catalog-fixture-9ACD7';
const stripe = 'sk_live_' + 'd3adb33f'.repeat(6);

type Child = EventEmitter & { stdout: EventEmitter; stderr: EventEmitter };
type Review = (input: { output: string; newOutputChars?: number }) => ToolTimeoutDecision | Promise<ToolTimeoutDecision>;

function fixture(action: (child: Child, control: AbortController) => void, review?: Review, redactFailure = false, value = catalog) {
  const controller = new AbortController();
  const redactor = new Redactor();
  redactor.set('fixture', value);
  const ctx = {
    signal: controller.signal, agent: { id: 'fixture-agent' }, status() {},
    services: {
      runs: { item() {} }, subconscious: { toolTimeout: review },
      secrets: {
        list: () => [{ id: 'fixture' }], use: async () => value,
        redact: (text: string) => { if (redactFailure) throw new Error('redactor unavailable'); return redactor.redact(text); },
      },
    },
  } as unknown as ToolContext;
  const shell: ShellSpawn = (_command, options) => {
    assert.equal(options.env?.FIXTURE, value, 'the handle resolves into the env only');
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
    queueMicrotask(() => action(child, controller));
    return child as unknown as ReturnType<ShellSpawn>;
  };
  return runCommand(shell, ctx, { command: 'fixture', cwd: '.', timeoutSeconds: 1, env: { FIXTURE: 'secret://fixture' } });
}
const out = (child: Child, name: 'stdout' | 'stderr', value: string | Buffer) => child[name].emit('data', Buffer.isBuffer(value) ? value : Buffer.from(value));
const text = (result: Awaited<ReturnType<typeof runCommand>>) => result.content[0].type === 'text' ? result.content[0].text : '';

test('complete streams are masked before interleaving or the visible cap, even on a nonzero exit', async () => {
  const r = await fixture((c) => {
    const bytes = Buffer.from('Vörne ' + catalog);
    out(c, 'stdout', bytes.subarray(0, 2));
    out(c, 'stdout', bytes.subarray(2, -8));
    out(c, 'stderr', 'ERR ' + stripe);
    out(c, 'stdout', bytes.subarray(-8));
    out(c, 'stdout', ' ende');
    c.emit('close', 5);
  });
  assert.equal(r.isError, true);
  assert.match(text(r), /^exit 5\nVörne secret:\/\/fixture ende\nERR ‹secret:stripe-[^›]+›$/);
});

test('a catalog value crossing the visible cap is masked before the cap', async () => {
  const r = await fixture((c) => {
    out(c, 'stdout', 'x'.repeat(65524) + ' ' + catalog.slice(0, 16));
    out(c, 'stdout', catalog.slice(16));
    c.emit('close', 0);
  });
  assert.ok(!text(r).includes('synthetic-catalog'), 'no raw prefix');
  assert.match(text(r), /\[output capped\] …\nx+ secret:\/\/fixture$/);
});

test('a timeout review sees counts, never incomplete output', async () => {
  let seen: { output: string; newOutputChars?: number } | undefined;
  const r = await fixture((c) => out(c, 'stdout', stripe.slice(0, -12)), (input) => { seen = input; return { action: 'abort', reason: 'Fixture stop.' }; });
  assert.equal(seen?.output, '');
  assert.ok((seen?.newOutputChars ?? 0) > 0);
  assert.match(text(r), /exit timeout\n\[command output withheld\]/);
});

test('cancellation and a failing redactor expose no partial output', async () => {
  for (const kind of ['abort', 'maskFailure']) {
    const r = await fixture((c, control) => {
      out(c, 'stdout', 'safe text ' + stripe.slice(0, -12));
      if (kind === 'abort') control.abort();
      c.emit('close', 0);
    }, undefined, kind === 'maskFailure');
    assert.match(text(r), /\[command output withheld\]/, kind);
    assert.ok(!text(r).includes('safe text'), kind);
    assert.equal(uncutProof(r).via, 'lost', kind);
  }
});

test('a spawn error carries no raw value in its text', async () => {
  const r = await fixture((c) => c.emit('error', new Error(stripe)));
  assert.equal(r.isError, true);
  assert.equal(text(r), 'Could not run the command.');
  assert.equal(uncutProof(r).via, 'lost');
});

// 0.3.19 (Noah's review 24.11.2026): an output over budget keeps each pipe's start and end, masked – no longer all withheld.
test('an overflow keeps start and end of each pipe, masked; the visible text stays capped', async () => {
  const r = await fixture((c) => {
    out(c, 'stdout', 'safe text ' + stripe + '\n' + 'A'.repeat(600 * 1024));
    out(c, 'stderr', 'B'.repeat(600 * 1024) + '\nERR ' + catalog);
    c.emit('close', 1);
  });
  const shown = text(r);
  assert.equal(r.isError, true);
  assert.match(shown, /^exit 1\nsafe text ‹secret:stripe-[^›]+›\nA+/, 'the start, masked');
  assert.match(shown, /B+\nERR secret:\/\/fixture$/, 'the end with the error, masked');
  assert.match(shown, /\[output capped\]/);
  assert.ok(!shown.includes(catalog) && !shown.includes(stripe.slice(8, 24)), 'no raw value');
  assert.ok(shown.length < 70 * 1024);
});

test('a pipe error aborts the process and suppresses both streams', async () => {
  const r = await fixture((c) => {
    out(c, 'stdout', 'prefix');
    c.stderr.emit('error', new Error(stripe));
    out(c, 'stdout', 'late');
    c.emit('close', 0);
  });
  assert.equal(r.isError, true);
  assert.equal(text(r), 'exit killed\n[command output withheld]');
});

test('capture loss survives both redaction paths and a successful display blob; a whole masked command still restores', async t => {
  for (const mode of ['pipe', 'joined', 'withheld', 'whole', 'literal'] as const) {
    const h = ledgerSetup();
    t.after(() => { h.cleanup(); h.db.close(); });
    const output = await fixture(child => {
      if (mode === 'pipe') {
        out(child, 'stderr', 'head' + 'x'.repeat(530_000));
        out(child, 'stderr', 'y'.repeat(180_000) + 'tail');
      } else if (mode === 'joined') {
        out(child, 'stdout', 'a'.repeat(32_768));
        out(child, 'stderr', 'b'.repeat(32_768)); // newline alone pushes it over
      } else if (mode === 'withheld') out(child, 'stdout', 'short 123');
      else out(child, 'stdout', mode === 'whole' ? 'x'.repeat(30_000) + ' ' + catalog : '[output capped]');
      child.emit('close', 1);
    }, undefined, false, mode === 'withheld' ? '123' : catalog);
    const display = text(output);
    if (mode === 'pipe') {
      assert.match(display, /head.*\n.*middle left out.*\n.*tail$/);
      assert.doesNotMatch(display, /output capped/);
    }
    if (mode === 'joined') assert.match(display, /output capped/);
    if (mode === 'withheld') assert.match(display, /Output withheld/);
    if (mode === 'whole') assert.match(display, /secret:\/\/fixture$/);
    const whole = mode === 'whole' || mode === 'literal';
    const guest = redactOutput(output, h.services.secrets);
    assert.equal(uncutProof(guest).via, whole ? 'text' : 'lost');
    const run = h.turn(), name = 'shell.exec', callId = 'fixture', key = run + ':' + callId;
    h.journal.item(run, { kind: 'tool_call', name, idemKey: key, data: { callId, args: {} }, effectStatus: 'none' });
    const final = await finalizeOutput(JSON.parse(JSON.stringify(guest)), h.services, name);
    assert.equal(final.proof.via, whole ? mode === 'whole' ? 'parts' : 'text' : 'lost', mode);
    if (display.length > 24_000) assert.equal(final.blobIds.length, 1, 'stored display does not imply a whole original');
    journalResult(h.services, run, name, callId, key, final.output, final.blobIds, final.proof);
    await h.journal.settled();
    const local = cachedResult(h.services, key, run, () => true);
    assert.ok(local && local !== 'fresh' && local.content.length);
    if (!whole) assert.equal(cachedResult(h.services, key, run, () => true, true), 'fresh');
    const original = h.ledger.original(h.tom.id, 'main', 't1');
    if (whole) assert.equal(original?.text, display);
    else {
      assert.equal(original?.pruned, true, 'member preview only');
      assert.equal(original?.args, undefined);
      h.db.run('UPDATE runs SET conversation_id = NULL');
      assert.equal(h.ledger.original(h.tom.id, 'main', 't1'), undefined);
    }
  }
});
