// KI-Runde 81 (I, J): computer.wait stays in the window it was given, and a missed screen condition fails a batch.
// Owns: these assertions only. Never: PowerShell, a screen or a real pointer.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ComputerService } from '../../../src/runtime/computer/service.ts';
import { computerTools } from '../../../src/runtime/computer/tools.ts';
import type { HelperClient } from '../../../src/runtime/computer/helper.ts';
import type { HelperOp } from '../../../src/runtime/computer/protocol.ts';
import type { Host } from '../../../src/runtime/host.ts';
import { MemoryLogger } from '../fakes.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { agent } from '../chat/harness.ts';

const BOUNDED = { timeout: 15_000 };

function rig() {
  const ops: HelperOp[] = [];
  const helper: HelperClient = {
    async call<T>(op: HelperOp, args: Record<string, unknown> = {}): Promise<T> {
      ops.push(op);
      if (op === 'windows') return [11, 42].map((hwnd) => ({ hwnd, title: 'Report - Editor', process: 'Editor', pid: hwnd })) as T;
      if (op === 'find') {
        const nodes = args.name === 'Ready' ? [{ d: 0, p: -1, rid: '1.2', role: 'button', name: `Ready ${args.hwnd ?? 'front'}`, patterns: ['invoke'] }] : [];
        return { hwnd: args.hwnd ?? 11, nodes } as T;
      }
      return { done: true } as T;
    },
    running: () => true,
    async dispose() {},
  };
  const host = {
    kind: 'electron', encrypt: async () => new Uint8Array(), decrypt: async () => '', notify: async () => false,
    openExternal: async () => {}, openPath: async () => {}, onPower: () => () => {}, keepAwake: () => () => {},
    app: { version: '1.0.0', packaged: false, resourcesDir: '/r', dataDir: '/d', executable: 'node' },
    async idleSeconds() { return 60; },
  } as Host;
  const computer = new ComputerService({ host, supervisor: { spawn: () => { throw new Error('no processes in tests'); } }, resourcesDir: '/r', log: new MemoryLogger(), helper, platform: 'win32' });
  const ctx = { agent: agent('ag_david', 'David'), runId: 'run_1', mode: 'computer', signal: new AbortController().signal, status() {} } as unknown as ToolContext;
  const all = new Map(computerTools(computer).map((tool) => [tool.name, tool]));
  const run = async (name: string, args: Record<string, unknown>): Promise<ToolOutput> => (await all.get(name)!.run(args, ctx)) as ToolOutput;
  const textOf = (out: ToolOutput) => out.content.filter((part) => part.type === 'text').map((part) => (part as { text: string }).text).join('\n');
  return { run, textOf, ops };
}

test('computer.wait: a title match stays in the window the request names', BOUNDED, async () => {
  const r = rig();
  assert.match(r.textOf(await r.run('computer.wait', { title: 'Report', text: 'Ready', window: 42, ms: 1_000 })), /Ready 42/);
  assert.match(r.textOf(await r.run('computer.wait', { title: 'Report', text: 'Ready', ms: 1_000 })), /Ready 11/, 'without a window: the first match');
  const missed = await r.run('computer.wait', { title: 'Report', window: 99, ms: 300 });
  assert.equal(missed.isError, true, 'a title that only another window has does not come');
});

test('computer.batch: a missed screen condition stops the batch; a plain pause does not', BOUNDED, async () => {
  const r = rig();
  const steps = (wait: Record<string, unknown>) => ({ steps: [{ tool: 'wait', args: wait }, { tool: 'key', args: { keys: 'enter' } }] });
  const missed = await r.run('computer.batch', steps({ text: 'Done', ms: 100 }));
  assert.equal(missed.isError, true);
  assert.match(r.textOf(missed), /Ran 1 of 2 steps\. Stopped:[\s\S]*it did not come in time/);
  assert.ok(!r.ops.includes('key'), 'Enter was not pressed');
  const paused = await r.run('computer.batch', steps({ ms: 100 }));
  assert.equal(paused.isError, undefined);
  assert.match(r.textOf(paused), /^Ran 2 of 2 steps\./);
  assert.ok(r.ops.includes('key'));
});
