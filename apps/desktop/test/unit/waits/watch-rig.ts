// A company whose agent watches things for its tasks: the wait engine (wake-rig.ts) with eyes the test holds in its hand, tasks.save
// as the agent calls it, and what the agent was told. Also a task as a version before 2.1.140 left it, with what it had seen in kv.
// Owns: that setup for the tests of runtime/waits/on. Never: a network, a real phone, an engine or a model.

import assert from 'node:assert/strict';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import { validate } from '../../../src/runtime/tools/validate.ts';
import { noticesOf, type PhoneNotice } from '../../../src/runtime/phone/notifications.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { EyeOptions } from '../../../src/runtime/waits/on/eye.ts';
import { waits, type Wait } from '../../../src/runtime/waits/record.ts';
import { siteListed } from '../../../src/shared/model/security-settings.ts';
import type { WatchSource } from '../../../src/shared/model/tasks.ts';
import { todayIn } from '../tools/today.ts';
import { wakeRig } from './wake-rig.ts';

export const S9 = 'dev_s9000000001';
export const MINUTE = 60_000;
export const QUARTER = 15 * MINUTE;

export const textOf = (result: ToolOutput): string => String((result.content[0] as { text: string }).text);
export const out = (result: ToolOutput) => result.structured as { taskId: string; watches: string; url?: string; checks?: string };

export function watchRig(t: Parameters<typeof wakeRig>[0], eyes: EyeOptions = {}) {
  const r = wakeRig(t, { eyes });
  const time = r.s.clock as unknown as { now(): number; advance(ms: number): void };
  /** tasks.add, or tasks.update of `id`, as the agent's call. One tick later each time, so each watch has a moment of its own. */
  const save = async (when: unknown, id?: string, title = 'Tell me.'): Promise<ToolOutput> => {
    time.advance(1);
    const { tool, args } = todayIn(taskTools, id ? 'tasks.update' : 'tasks.add', id ? { id, when } : { title, when });
    const wrong = validate(args, tool.inputSchema);
    if (wrong.length) return { isError: true, content: [{ type: 'text', text: JSON.stringify(wrong) }] };
    return tool.run(args as never, { ...r.ctx(), services: r.s } as unknown as ToolContext);
  };
  const set = async (when: unknown, id?: string, title?: string): Promise<string> => {
    const result = await save(when, id, title);
    assert.ok(!result.isError, textOf(result));
    return id ?? out(result).taskId;
  };
  const row = (id: string): Wait | undefined => waits(r.s.db).find((wait) => wait.taskId === id);
  /** What is told and not yet read, of one task or of all. */
  const told = (id?: string): string => r.s.wakes.list('ag_ava').filter((wake) => id === undefined || wake.taskId === id).map((wake) => wake.note ?? '').join('\n\n');
  const kv = () => new KvRepo(r.s.db);
  /** A task whose watch was set before the engine kept it; `seen`: its kv rows, by the watch's key. */
  const before = (on: WatchSource, seen: (key: string) => Record<string, unknown> = () => ({})): string => {
    time.advance(1);
    const since = time.now();
    const { id } = r.s.tasks.create({ title: 'Tell me.', assigneeKind: 'agent', assigneeId: 'ag_ava', createdBy: 'ag_ava', watch: { since, on } });
    for (const [key, value] of Object.entries(seen(`${id}:${since}`))) kv().set('watch', key, value, since);
    return id;
  };
  return { ...r, get waits() { return r.waits; }, get clock() { return r.clock; }, time, save, set, row, told, kv, before };
}

export type WatchRig = ReturnType<typeof watchRig>;

/** How often `part` stands in `text`. */
export const times = (text: string, part: string): number => text.split(part).length - 1;

/** An Autark-app phone whose notifications the test fills in. */
export function withPhone(r: WatchRig) {
  const phone = { use: 'on' as 'on' | 'off', fail: false, asked: [] as number[], here: [S9], buffer: [] as PhoneNotice[], hold: undefined as Promise<void> | undefined };
  Object.assign(r.s, { phones: {
    useOf: () => phone.use,
    here: () => ({ app: phone.here, adb: [] }),
    notices: async (_id: string, since: number) => {
      phone.asked.push(since);
      await phone.hold;
      if (phone.fail) throw new Error('phone offline');
      return { serial: S9, notices: phone.buffer.filter((notice) => notice.at > since) };
    },
  } });
  const receive = (key: string, at: number, extra: Record<string, unknown> = {}) => {
    phone.buffer = noticesOf(S9, { notices: [...phone.buffer, { key, at, app: 'com.whatsapp', label: 'WhatsApp', title: 'Anna', text: 'Dinner at 8?', actions: [{ label: 'Reply', takesText: true }, { label: 'Mark as read' }], ...extra }] }).notices;
  };
  return Object.assign(phone, { receive });
}

/** Secure mode with the web on chosen sites: only `sites` are open to read on the web, only `folders` to read on disk. */
export function secure(r: WatchRig, open: { sites?: Set<string>; folders?: Set<string>; phone?: boolean }) {
  Object.assign(r.s, { security: {
    current: () => ({ mode: 'secure', web: 'chosen' }),
    check: (need: { capability: string; site?: string; path?: string }) => {
      if (need.capability === 'web') return need.site && [...open.sites ?? []].some((site) => siteListed([site], need.site!)) ? 'open' : 'ask';
      if (need.capability === 'read') return need.path && open.folders?.has(need.path) ? 'open' : 'ask';
      if (need.capability === 'phone') return open.phone ? 'open' : 'ask';
      return 'open';
    },
  } });
  return open;
}
