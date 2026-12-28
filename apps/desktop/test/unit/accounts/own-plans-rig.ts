// A person's PCs that share nothing but the line of their My ID, for own-plans.test.ts and own-logins.test.ts.
// Owns: that line and these PCs. Never: a real CLI, account, login or network; every login here is invented.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readNote, sharedLogins } from '../../../src/runtime/accounts/cli-homes.ts';
import type { Handler } from '../../../src/runtime/person/own-devices.ts';
import { AT_WORK } from '../../../src/runtime/person/talk.ts';
import { otherPcs } from '../../../src/runtime/remote/other-pcs.ts';
import { OwnLogins } from '../../../src/runtime/remote/own-logins.ts';
import { personOffers, type OwnPlansDeps } from '../../../src/runtime/remote/own-plans.ts';
import { Net, quietWatch } from '../devices/sync-net.ts';
import { plansPc } from './plans-rig.ts';

export type T = { after(fn: () => void): void };

/** The line between the person's devices: who is on, who was taken out, and what went over it in either direction. */
export class Line {
  readonly sent: Array<{ from: string; to: string; kind: string; body: string }> = [];
  readonly replies: string[] = [];
  unreadable?: string;
  /** Logins on their way wait for this. */
  slow?: Promise<void>;
  /** The device whose removal is in question. */
  inQuestion?: string;
  /** The plan that cannot be dealt with, by its name on the line. */
  failing?: string;
  private readonly running = new Map<string, number>();
  private readonly ends = new Map<string, { name: string; on: boolean; out: boolean; deaf?: boolean; kinds: Map<string, Handler>; changed: Set<() => unknown> }>();

  /** Only one company on the PC holds the lines. Its siblings can still ask over them. */
  own(key: string, name: string, holds: boolean): OwnPlansDeps['own'] {
    if (holds) this.ends.set(key, { name, on: true, out: false, kinds: new Map(), changed: new Set() });
    const here = this.ends.get(key)!;
    const others = () => [...this.ends].filter(([other, end]) => !here.out && other !== key && !end.out);
    const trusts = (other: string) => other !== this.unreadable && others().some(([one]) => one === other);
    return {
      devices: () => others().map(([other, end]) => ({ key: other, name: end.name, ...(holds ? { online: here.on && end.on } : {}) })),
      trusts,
      sure: (other) => trusts(other) && other !== this.inQuestion,
      ask: async (to, kind, body) => {
        const end = this.ends.get(to);
        if (!end || end.out || !end.on || here.out || !here.on) return { no: 'away' };
        const text = JSON.stringify(body);
        this.sent.push({ from: key, to, kind, body: text });
        if (end.deaf) return { no: 'silent' };
        if (this.failing && text.includes(this.failing)) return { no: 'failed' };
        const way = `${key} ${to}`;
        const running = this.running.get(way) ?? 0;
        if (running >= AT_WORK) return { no: 'busy' };
        const handler = end.kinds.get(kind);
        if (!handler) return { no: 'unknown' };
        this.running.set(way, running + 1);
        try {
          await Promise.resolve();
          const reply = JSON.stringify(await handler({ from: key, body: JSON.parse(text), ask: true }) ?? null);
          this.replies.push(reply);
          if (kind === 'plan.login') await this.slow;
          return { body: JSON.parse(reply) };
        } catch { return { no: 'failed' }; } finally { this.running.set(way, this.running.get(way)! - 1); }
      },
      on: (kind, handler) => { if (holds) here.kinds.set(kind, handler); return () => { if (holds) here.kinds.delete(kind); }; },
      changed: (handler) => { if (holds) here.changed.add(handler); return () => { if (holds) here.changed.delete(handler); }; },
    };
  }

  set(key: string, change: { on?: boolean; out?: boolean }): void {
    Object.assign(this.ends.get(key)!, change);
    for (const { changed } of this.ends.values()) for (const handler of changed) handler();
  }

  deaf(key: string, deaf: boolean): void { this.ends.get(key)!.deaf = deaf; }
  told(from: string): number { return this.sent.filter((one) => one.from === from && one.kind === 'plan.removed').length; }

  checkMetadata(): void {
    for (const end of this.ends.values()) assert.deepEqual([...end.kinds.keys()].sort(), ['plan.offers', 'plan.removed']);
    for (const { kind } of this.sent) assert.ok(kind === 'plan.offers' || kind === 'plan.removed', kind);
    for (const text of [...this.sent.map(({ body }) => body), ...this.replies]) {
      assert.doesNotMatch(text, /fixture-session|accessToken|refreshToken|credentials\.json|plan-offers-|"(?:home|path|token)"/i);
    }
  }
}

export function herPc(t: T, line: Line, id: string, name: string, options: { studio?: boolean; settings?: boolean; net?: Net; logins?: boolean } = {}) {
  const close: Array<() => void> = [];
  t.after(() => { for (const stop of close) stop(); }); // before its database closes
  const pc = plansPc(t, options.net ?? new Net(), id, options);
  const here = { ...pc.offerDeps.here(), env: {}, homeDir: pc.homeDir };
  let due: (() => void) | undefined;
  const watchers = new Map<string, () => void>();
  const join = (holds: boolean) => {
    const mine = line.own(id, name, holds);
    const offered = () => personOffers(here, pc.logins, pc.service.removedPlans(), (provider) => pc.service.defaultRemoved(provider));
    const { own, pcs } = otherPcs(pc.offerDeps, {
      own: mine, offered,
      ...(options.logins ? { logins: new OwnLogins({
        own: mine, offered, here: () => here, folder: pc.logins, accounts: pc.service, removed: () => pc.service.removedPlans(), now: () => pc.accounts.clock.now(),
        files: { platform: 'win32', env: {}, homeDir: pc.homeDir, watch: (dir, listener) => { watchers.set(dir, () => (listener as (event: string, name: string) => void)('rename', '.credentials.json')); return quietWatch(); } },
      }) } : {}),
      timers: { set: (fn) => { if (holds) due = fn; return fn; }, clear: () => { if (holds) due = undefined; } },
    });
    pc.service.setOtherPcs(pcs);
    close.push(() => own.close());
    if (holds) line.set(id, {}); // both ends hear of the new device once it can answer
  };
  join(true);
  return Object.assign(pc, {
    /** The login in the one home here that holds a plan which came over the line, and the CLI renewing it there. */
    came: () => {
      const [home, ...more] = sharedLogins(pc.logins).filter((one) => readNote(one.home).line);
      assert.ok(home && !more.length, 'one home here holds the plan');
      const file = path.join(home.home, '.credentials.json');
      return { ...home, text: readFileSync(file, 'utf8'), renew: (text: string) => { writeFileSync(file, text); watchers.get(home.home)?.(); } };
    },
    sibling: () => join(false),
    look: () => { assert.ok(due, 'the line holder is not checking for removals'); due(); },
    looks: () => due !== undefined,
  });
}

export function pair(t: T, studio = false, logins = false) {
  const line = new Line();
  const office = herPc(t, line, 'office', 'Office PC', { studio, logins });
  const laptop = herPc(t, line, 'laptop', 'Laptop', { logins });
  return { line, office, laptop };
}
