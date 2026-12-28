// A request to join tells the person on every device that shows it (11.1.30), not only on the PC that holds it: this PC's
// own request rings as it is shown (remote/service.ts notify), one of another PC as its row arrives here (remote/shown.ts,
// 'remote.updated'). Each PC tells its own windows and the phones on it, so a phone hears the PC it is on.
// One request rings once here: its id is remembered past its end, so a changed list, a second send or a link that comes
// back is silent. The notice stands under the request's own tag as long as the request can be answered and is taken back
// when the row leaves: answered here, on another device, or ended. A row that leaves because the link to its PC went is no
// answer: that notice stays until the answer is heard here, at most until the request's time is over. The windows and the
// phones close it by themselves then, the PC's own knows no end: it is taken back from here.
// Browser phones: the PC that holds the request pushes to those of its person's other PCs too (devices/sync/notify.ts), so
// a PC that got the row pushes only where that one does not reach.
// Owns: when a shown request rings here and when its notice goes. Never: decides who sees a request (company/rules.ts
// mayShow, asked before a row is sent) or who may answer it, answers one, or logs a name or a code.

import '../contracts/numbers.ts'; // services.numbers (module augmentation)
import type { NoticeWay, RuntimeServices } from '../contracts.ts';
import type { RemoteIncoming } from '../../shared/model/remote.ts';
import { isCeo } from '../company/rules.ts';
import { clearNotice } from '../pwa/read-clear.ts';
import type { Timers } from '../flow/timers.ts';
import { REQUEST_TTL_MS } from '../remote/request-limits.ts';
import { errorText } from './basics.ts';
import { connectNotice } from './connect-signals.ts';

type Services = Pick<RuntimeServices, 'bus' | 'clock' | 'db' | 'host' | 'log' | 'notifications'> & Partial<Pick<RuntimeServices, 'numbers'>>;

export interface JoinNoticeDeps {
  /** Is the PC with this row id linked now? */
  online(deviceId: string): boolean;
  /** Does the device with this row id belong to this PC's own person (devices/phones/whose.ts)? */
  mine(deviceId: string): boolean;
  timers: Timers;
}

export interface JoinNotices {
  /** A request is shown here: rings once, however often it is told. */
  tell(view: RemoteIncoming): void;
  stop(): void;
}

/** One request that rang here: `ends` as its newest row says, `until` the latest end any row named (so long it is remembered, and a push may stand),
 * `holder` the PC it is at (absent: this one), `here` its row stands, `pushed` a web push went, `over` its row went with the link and the notice goes at its end. */
interface Told { ends: number; until: number; holder?: string; here: boolean; pushed: boolean; over?: ReturnType<Timers['set']> }

/** The tag of a request's notice; the Android app closes it by the same words ('task:' and the id, PhoneRoutes.tag). */
export const joinTag = (requestId: string): string => `task:${requestId}`;

export function startJoinNotices(s: Services, deps: JoinNoticeDeps): JoinNotices {
  const told = new Map<string, Told>();

  const pushOf = (holder: string | undefined): NoticeWay['push'] => {
    if (holder === undefined) return 'all';
    const self = s.numbers?.self();
    return deps.mine(holder) && self && isCeo(s.numbers?.user(self.user)) ? 'none' : 'own';
  };

  const tell = (view: RemoteIncoming): void => {
    const left = view.expiresAt - s.clock.now();
    if (told.has(view.id) || left <= 0) return;
    const holder = view.via?.deviceId;
    const push = pushOf(holder);
    told.set(view.id, { ends: view.expiresAt, until: view.expiresAt, here: true, pushed: push !== 'none', ...(holder ? { holder } : {}) });
    s.notifications.notify({ ...connectNotice(view), tag: joinTag(view.id), closeAfterMs: left }, { now: true, push });
  };

  const stay = (was: Told): void => { if (was.over !== undefined) deps.timers.clear(was.over); was.over = undefined; };

  const takeBack = (id: string, was: Told): void => {
    const tag = joinTag(id);
    s.bus.emit('notify', { kind: 'info', title: '', body: '', toast: false, clear: true, taskId: id, tag });
    void s.host.unnotify?.(tag).catch(() => {});
    if (was.pushed && was.until > s.clock.now()) { // past its end a pushed notice closes by itself
      void clearNotice(s, tag).catch((error: unknown) => s.log.debug('join notice not closed', { error: errorText(error) }));
    }
  };

  const off = s.bus.on('remote.updated', ({ incoming }) => {
    const now = s.clock.now();
    for (const row of incoming) {
      const was = told.get(row.id);
      if (was) { stay(was); Object.assign(was, { here: true, ends: row.expiresAt, until: Math.max(was.until, row.expiresAt) }); }
      else if (row.via) tell(row); // this PC's own is told as it is shown
    }
    const rows = new Set(incoming.map((row) => row.id));
    for (const [id, was] of told) {
      if (rows.has(id)) continue;
      const due = was.ends <= now;
      if (was.here) {
        was.here = false;
        if (due || was.holder === undefined || deps.online(was.holder)) takeBack(id, was);
        else was.over = deps.timers.set(() => { was.over = undefined; takeBack(id, was); }, was.ends - now);
      } else if (due && was.over !== undefined) { // the PC slept: the time is over before its timer rang
        stay(was);
        takeBack(id, was);
      }
      if (now > was.until + REQUEST_TTL_MS) told.delete(id);
    }
  });

  return { tell, stop: () => { off(); for (const was of told.values()) stay(was); } };
}
