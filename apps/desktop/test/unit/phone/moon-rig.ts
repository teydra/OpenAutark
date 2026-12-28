// One Moonwalk job on a pretend phone with scripted answers: the screens, the driver, the model line and the company its tests share.
// Never: a real phone, model or account.
import assert from 'node:assert/strict';
import type { moonTool } from '../../../src/runtime/phone/moon-tool.ts';
import type { PhoneMoonWork } from '../../../src/runtime/phone/moon-work.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { toolCtx } from '../browser/b055-fakes.ts';
import { entered } from '../models/harness.ts';
import { answered, company, provider, type Sent } from '../moonwalk/ask-company.ts';
import type { PretendPhone, Row } from './pretend-phone.ts';

export const HOME: Row[] = [{ cls: 'FrameLayout' }, { in: 0, cls: 'TextView', text: 'Mail', clickable: true, bounds: [0, 1500, 200, 1700] }];
export const INBOX: Row[] = [
  { cls: 'FrameLayout' },
  { in: 0, cls: 'LinearLayout', clickable: true, bounds: [0, 100, 1000, 300] },
  { in: 1, cls: 'TextView', text: 'Anna Berger', bounds: [0, 100, 500, 200] },
  { in: 1, cls: 'TextView', text: 'Lunch at noon?', bounds: [0, 200, 500, 300] },
  { in: 0, cls: 'Button', text: 'New mail', clickable: true, bounds: [600, 1800, 1000, 1900] },
];
export const DRAFT: Row[] = [
  { cls: 'FrameLayout' },
  { in: 0, cls: 'EditText', edit: true, hint: 'To', bounds: [0, 100, 1000, 200] },
  { in: 0, cls: 'EditText', edit: true, hint: 'Message', bounds: [0, 200, 1000, 1200] },
  { in: 0, cls: 'ImageButton', clickable: true, desc: 'Send', bounds: [900, 0, 1000, 100] },
];

/** The newest number of the thing with this name in what the model was sent. */
export function numberOf(sent: Sent, name: string): string {
  const all = [...JSON.stringify(sent.body.messages).matchAll(new RegExp(`\\[(?:\\w+ )?(\\d{3})[^\\]]*${name}`, 'g'))];
  assert.ok(all.length, `${name} is not on the screen the model was sent`);
  return all.at(-1)![1]!;
}

/** The worker's answers one after the other; every check calls the press harmless unless `check` says otherwise. */
export function models(worker: Array<string | ((sent: Sent) => string)>, check: (sent: Sent) => string = () => 'harmless') {
  let at = 0;
  const work: Sent[] = [];
  const mock = provider((sent) => {
    if (!JSON.stringify(sent.body.system ?? '').includes('You work one Android phone')) return answered(check(sent));
    work.push(sent);
    const line = worker[Math.min(at, worker.length - 1)]!;
    at += 1;
    return answered(typeof line === 'string' ? line : line(sent));
  });
  return { ...mock, work };
}

/** A driver over the pretend phone; `apps`: what opening each app shows. */
export function driverOf(phone: PretendPhone, apps: Record<string, () => void> = {}) {
  const opened: unknown[] = [];
  return {
    opened,
    moon: async (_serial: string | undefined, args: Record<string, unknown>) => phone.step(args),
    open: async (_serial: string | undefined, target: { app?: string }) => {
      opened.push(target);
      const show = apps[target.app ?? ''];
      if (!show) throw new WorkforceError('not_found', `no app is called ${target.app}`);
      show();
    },
    appFor: async (_serial: string | undefined, target?: { app?: string }) =>
      (target?.app === 'Mail' ? { pkg: 'com.mail', label: 'Mail' } : target?.app ? { pkg: `name:${target.app}` } : { pkg: phone.now.pkg, label: phone.now.title }),
  };
}

export type Driver = PhoneMoonWork['phone'] & Parameters<typeof moonTool>[0];
export const asDriver = (value: unknown): Driver => value as Driver;

export async function services(more: Record<string, unknown> = {}) {
  const t = toolCtx();
  const h = await company([entered('acc_key', 'anthropic')]);
  const spend: number[] = [];
  Object.assign(h.services, {
    secrets: { redact: (s: string) => s.replaceAll('test-marker', '[masked]') },
    spend: { record: ({ amount }: { amount: number }) => spend.push(amount) }, ...more,
  });
  return { ctx: { ...t.ctx, services: h.services } as ToolContext, all: h.services, spend, events: h.events };
}

/** The services of a company that asks the person before phone steps. */
export const asking = { security: { check: () => 'ask' } };
