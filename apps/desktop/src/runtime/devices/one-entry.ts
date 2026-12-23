// One device is one entry (2.1.163, 22.12.2026), the wiring: the device marks (marks.ts) with this company's lists, its
// removals and the account's other companies on this PC. A phone that says its mark on its own link says it for every
// company of the account here: a sibling company that lists the same key, or a key the phone had here before, hears it over
// loopback (remote/profile-phone.ts tellSiblings) and ends a row nothing ever linked from. That is a proof by keys – a row
// that only looks alike stays, and a person can take it out.
// Owns: this wiring. Never: which rows end (twins.ts) or who may end them (marks.ts, company/rules.ts).

import type { AppInfo } from '../../shared/api/host-bridge.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { Company } from '../company/index.ts';
import { isBack } from '../company/rules.ts';
import { tellSiblings, type SiblingCalls } from '../remote/profile-phone.ts';
import { DeviceMarks } from './marks.ts';
import type { DeviceMesh } from './mesh.ts';
import { ownMark } from './own-mark.ts';
import { endEverywhere } from './removals.ts';
import type { DeviceRecord, DevicesRepo } from './repo.ts';

export interface OneEntryInput {
  s: Pick<RuntimeServices, 'db' | 'clock' | 'log' | 'bus' | 'org' | 'host'> & { numbers?: RuntimeServices['numbers'] };
  selfKey: string;
  mesh: DeviceMesh;
  company: Pick<Company, 'selfKey' | 'remove' | 'keys' | 'state'>;
  repo: DevicesRepo;
  /** Ends a device's row on this PC: its access, its push address, its link. */
  end(record: DeviceRecord): void;
  /** Tests: how a sibling company is reached, and this PC's own mark. */
  siblings?: SiblingCalls;
  own?(): Promise<string | undefined>;
}

export interface OneEntry {
  marks: DeviceMarks;
  /** Ends these rows for the whole company (removals.ts). */
  end(ids: readonly string[]): void;
  /** What the Accept of a phone did: the rows it replaced are the same phone's from now on. */
  paired<T extends { old?: string[] }>(key: string, done: T): T;
  /** A linked phone said its mark on its channel. */
  said(deviceId: string, mark: string): void;
  stop(): void;
}

/** This PC's own mark; none for a test profile, and none for the PC inside a phone – it goes with its phone. */
function own(app: AppInfo, noScreen: boolean | undefined): Promise<string | undefined> {
  return noScreen || process.env.WORKFORCE_TEST_DATA || process.env.WORKFORCE_FAKE_ENGINE === '1' ? Promise.resolve(undefined) : ownMark(app);
}

export function oneEntry(input: OneEntryInput): OneEntry {
  const { s, repo, mesh, company } = input;
  const end = (ids: readonly string[]) => endEverywhere(ids, { company, repo, numbers: () => s.numbers, end: input.end, log: s.log });

  /** The agents of a PC's row that ends are at home on the row that stays – else they would run wherever they are seen next. */
  const agentsFollow = (from: string, to: string): boolean => {
    try {
      for (const agent of s.org.list()) {
        const lives = agent.deviceId === from;
        const homes = agent.homes?.includes(from) ? [...new Set(agent.homes.map((id) => (id === from ? to : id)))] : undefined;
        if (lives || homes) s.org.update(agent.id, { ...(lives ? { deviceId: to } : {}), ...(homes ? { homes } : {}) });
      }
      return true;
    } catch (error) {
      s.log.warn('a PC that is listed twice keeps both entries: its agents could not follow', { error: String((error as Error)?.message ?? error) });
      return false;
    }
  };

  const marks = new DeviceMarks({
    db: s.db, clock: s.clock, log: s.log, bus: s.bus, numbers: () => s.numbers, repo, selfKey: input.selfKey, keys: company.keys, mesh,
    end, agentsFollow, own: input.own ?? (() => own(s.host.app, s.host.noScreen)),
    takenOut: (key) => {
      const removal = company.state.removals().find((one) => one.key === key);
      return removal && s.numbers && !isBack(s.numbers, key, removal.at) ? removal.at : undefined;
    },
    remove: (key, at) => company.remove(key, at),
  });
  marks.start();

  /** What each sibling company heard since this start: `folder|key` → the mark and the earlier keys. One that did not run hears it at the next link. */
  const heard = new Map<string, string>();
  const said = (deviceId: string, mark: string) => {
    const phone = repo.get(deviceId);
    if (!phone?.publicKey || phone.revokedAt) return;
    marks.says(phone.publicKey, mark);
    const { publicKey, name } = phone;
    const was = marks.earlier(publicKey);
    const text = [mark, ...was].join('|');
    void tellSiblings({ app: s.host.app, numbers: s.numbers, ...input.siblings }, { name, publicKey }, { mark, was }, (folder) => heard.get(`${folder}|${publicKey}`) !== text)
      .then((folders) => { for (const folder of folders) heard.set(`${folder}|${publicKey}`, text); })
      .catch(() => undefined); // no account here, or it is not this PC's own phone
  };

  return {
    marks, end, said,
    paired: (key, done) => { marks.replaced(done.old ?? [], key); return done; },
    stop: () => marks.stop(),
  };
}
