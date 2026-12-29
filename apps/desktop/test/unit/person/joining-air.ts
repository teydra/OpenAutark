// The public relays inside the test process, for whole devices (homes.ts): time is real, no line leaves this PC. With them two
// devices pair without the meeting server, as the app does it (runtime/devices/typed.ts).

import type { TestContext } from 'node:test';
import type { Finding } from '../../../src/runtime/devices/finding.ts';
import { Pairing } from '../../../src/runtime/devices/typed.ts';
import type { MyIdDeps } from '../../../src/runtime/person/service.ts';
import type { Qr } from '../../../src/shared/link/find/links.ts';
import { readQr } from '../../../src/shared/link/find/links.ts';
import { Finder } from '../../../src/shared/link/find/finder.ts';
import { LINGER } from '../../../src/shared/link/typed/rules.ts';
import { Net, type FakeTime } from '../link/find-net.ts';
import { until, type Home } from './homes.ts';

/** As in the app, a line stands on after a pairing: LINGER on one side, five minutes on the other. Neither may keep a finished test file open. */
const timers: MyIdDeps['timers'] = {
  set: (run, ms) => { const timer = setTimeout(run, ms); return ms < LINGER ? timer : timer.unref(); },
  clear: (timer) => clearTimeout(timer as NodeJS.Timeout),
};

export class Air {
  readonly net = new Net(6);
  readonly #t: TestContext;
  constructor(t: TestContext) {
    this.#t = t;
    const time = this.net.time as FakeTime & { timers: unknown };
    Object.defineProperty(time, 'at', { get: () => Date.now() });
    Object.defineProperty(time, 'timers', { value: timers });
  }
  /** What a device needs to pair over these relays; `far: false`: it has only its own network. */
  on(device: string, { far = true } = {}): Pick<MyIdDeps, 'pairing'> {
    const finder = far ? new Finder(this.net.world(device), this.net.hosts) : undefined;
    const finding: Finding | undefined = finder && { way: (spec) => finder.way(spec), seconds: () => finder.seconds() ?? Math.floor(Date.now() / 1000), onChange: () => () => {} };
    const pairing = new Pairing({ ...(finding ? { finding } : {}), timers, now: Date.now });
    this.#t.after(() => { pairing.stop(); finder?.stop(); });
    return { pairing };
  }
}

/** What the open QR view of that device says, as the new one reads it. */
export async function codeOf(one: Home, { near = false } = {}): Promise<Qr> {
  return until('its code', async () => {
    const text = await one.service.codes.code();
    const qr = text === undefined ? undefined : readQr(text);
    return qr && (!near || qr.at.length) ? qr : undefined;
  });
}
