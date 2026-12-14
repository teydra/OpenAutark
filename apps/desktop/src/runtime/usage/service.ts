// The anonymous usage count (owner 25.11.2026: "wann Autark verwendet wird … pro Endgerät, vom Handy direkt, von jedem
// PC direkt … niemand soll IP-Adresse oder so … automatisch und so wenig wie möglich … vielleicht jede Stunde").
// When this PC is in use, it adds 1 to a counter of ours at Google Firestore – at most once per UTC hour, sent by this
// PC itself (never through another one). "In use" is the simplest thing that cannot be faked by a background loop: in
// this hour the person sent a line here (chat/service.ts send) or an agent's turn started here (agents/turn.ts). Nothing
// polls and nothing keeps a clock: the count is a consequence of that line or turn, and only the first one of an hour
// does anything.
// What goes out: the request of signal.ts – the platform word, the UTC day and hour in the document name, `n` +1 and, on
// the first count of a UTC day, `dev` +1 and `d<k>` +1, k = on how many of the last 7 UTC days this PC was used (1–7,
// owner 08.12.2026: how many stay, and how regularly). No device or install id, no version, no language, no company, no agent or chat
// data, no cookie, no header of ours (README › What Autark counts; signal.ts is the whole request). Google sees the
// connection's address as with any request; we store none.
// What is kept: one line, the last UTC hour counted and the earlier days of the last 7 that had a count
// ('2026-12-08T11 2026-12-07 2026-12-05'), in one small file beside the companies of this PC (so two companies on one PC
// are still one device). The days never leave the PC, and a day on which no count got through is not among them. One switch for
// all of the person's devices since 10.12.2026: settings.usage.count (Settings › General "Count my use anonymously", default on, false =
// off), which travels with the settings and which the Android app follows (ui/pwa/usage-sync.ts). A build that is not packaged
// (a developer's, a test, headless) never reaches Google: only a loopback receiver of a test is answered.
// AUTARK_NO_COUNT (any non-empty value, 10.12.2026) is a test override: it forces the count off whatever the setting says – nothing
// is read, sent or written.
// A failed count is dropped: no retry in the same hour, no queue, never awaited by the app, nothing logged.
// Owns: when a count is due, the state file and the request. Never: blocks a turn or a send, retries, or reads what it sends.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { RuntimeServices } from '../contracts.ts';
import { documentsUrl } from '../../shared/feedback.ts';
import { readReceiver } from '../feedback/receiver.ts';
import { request } from '../feedback/transport.ts';
import { commitBody, daysUsed, firstOfDay, hourKey, platformOf, readState, stateLine, type Counted } from './signal.ts';

/** The state file's name, beside this PC's companies (or in the data folder where there is no companies folder). */
export const USAGE_FILE = 'usage-count-hour.txt';

export class UsageCount {
  private readonly services: () => RuntimeServices;
  private readonly run: typeof fetch;
  private readonly platform: string;
  /** The hour this process already tried (counted or not): one try per hour, never a retry loop. */
  private tried: string | undefined;

  constructor(deps: { services: () => RuntimeServices; run?: typeof fetch; platform?: string }) {
    this.services = deps.services;
    this.run = deps.run ?? fetch;
    this.platform = deps.platform ?? process.platform;
  }

  /** Nothing to listen for (the setting is read at each count); kept so the caller's start/stop stays one shape. */
  start(): () => void {
    return () => undefined;
  }

  /** The person sent a line or an agent's turn started here: counts this hour once. Never throws, never waits. */
  touch(): void {
    try { this.count(); } catch { /* a count never disturbs the app */ }
  }

  private file(): string {
    const s = this.services();
    return path.join(s.host.app.companies?.dir ?? s.paths.data, USAGE_FILE);
  }

  private count(): void {
    if (process.env.AUTARK_NO_COUNT) return; // a test setup
    const s = this.services();
    if (s.settings.get().usage?.count === false) return; // the person's switch: off on any of their devices is off here
    const hour = hourKey(s.clock.now());
    if (hour === this.tried) return;
    const platform = platformOf(this.platform);
    const receiver = readReceiver(s);
    if (!platform || !receiver) return;
    if (!s.host.app.packaged && !receiver.endpoint) return; // a build from source never reaches Google
    this.tried = hour;
    let last: Counted | undefined;
    try { last = readState(readFileSync(this.file(), 'utf8')); } catch { last = undefined; }
    if (last?.hour === hour) return; // another company of this PC counted this hour
    const days = daysUsed(hour, last);
    const body = commitBody(receiver.project, hour, platform, firstOfDay(hour, last?.hour) ? days.length : undefined);
    const url = `${documentsUrl(receiver)}:commit?key=${encodeURIComponent(receiver.apiKey)}`;
    void request(this.run, url, { method: 'POST', headers: { 'content-type': 'application/json' }, body }, 0)
      .then((reply) => { if (reply.status === 200) this.remember(stateLine(hour, days)); })
      .catch(() => undefined);
  }

  private remember(line: string): void {
    try {
      const file = this.file();
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, line);
    } catch { /* then the next hour counts the day's `dev` and `d<k>` once more – a rounding, not a leak */ }
  }
}
