// The calls between the companies of one PC (root/companies.ts) without the network: the real handlers answer.

import path from 'node:path';
import type { callCompany } from '../../../src/runtime/root/companies.ts';
import { createHandlerTable } from '../../../src/runtime/rpc/handlers/index.ts';
import type { HandlerContext } from '../../../src/runtime/rpc/table.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { Company } from './app.ts';

export function between() {
  const table = createHandlerTable();
  const running = new Map<string, Company>();
  const calls: string[] = [];
  const call: typeof callCompany = async (dir, method, params) => {
    const there = running.get(path.resolve(dir));
    if (!there) throw new WorkforceError('unavailable', 'It does not run.', { details: { reachable: false } });
    calls.push(method);
    const ctx = { scope: { kind: 'owner' }, services: there.s, extras: {} } as unknown as HandlerContext;
    return JSON.parse(JSON.stringify(await table.get(method)!.handler(JSON.parse(JSON.stringify(params)) as never, ctx))) as unknown;
  };
  return {
    call, calls,
    runs: (app: Company): Company => { running.set(path.resolve(app.dir), app); return app; },
    ends: (app: Company): void => { running.delete(path.resolve(app.dir)); app.wiring.stop(); },
  };
}
