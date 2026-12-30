// The program a person asks for, opened while they still speak: "Open Spotify and pl..." (30.12.2026). It only opens or brings to the
// front, which nobody has to take back; everything else waits for the whole sentence. The job that starts then begins in it.
// Owns: per runtime the names of this PC's programs, the one question on its way, and what was opened last. Never: opens anything
// while a job of theirs runs, says what counts as sure (moonwalk/app-said.ts), or finds the window that comes up (moon-side.ts).

import { HUMAN_ID } from '../../shared/ids.ts';
import { bookTurnCost, priceAttempt } from '../agents/turn-cost.ts';
import { moonLiveOf } from '../browser/moon-live.ts';
import type { RuntimeServices } from '../contracts.ts';
import type { FetchFn } from '../engines/http/common.ts';
import { combineCosts } from '../models/pricing.ts';
import { appBody, appSaid, askable, namedApps } from '../moonwalk/app-said.ts';
import { decide, quickAccount } from '../moonwalk/ask-quick.ts';
import { moonSafe } from '../moonwalk/work.ts';
import { personCaller } from './moon-early.ts';
import { computerFor } from './moon-place.ts';
import type { PcAhead } from './moon-side.ts';
import { windowNamed } from './moon-windows.ts';
import type { ComputerService } from './service.ts';

export type AheadComputer = Pick<ComputerService, 'canControl' | 'windows' | 'focusWindow' | 'launch' | 'programNames'>;

const REF = 'moonwalk:ahead';
/** What was installed since then is opened when the sentence is over, as before. */
const NAMES_MS = 10 * 60_000;
/** So long after they last asked for it a program is where their job begins. */
const KEEP_MS = 10_000;
const OPEN_MS = 15_000;

interface Opened extends PcAhead { at: number }
interface Ahead { names: string[]; read: number; reading: boolean; asking: boolean; heard: string; next?: string; last?: Opened; round: number }
const all = new WeakMap<RuntimeServices, Ahead>();

function aheadOf(s: RuntimeServices): Ahead {
  const have = all.get(s);
  if (have) return have;
  const fresh: Ahead = { names: [], read: -Infinity, reading: false, asking: false, heard: '', round: 0 };
  all.set(s, fresh);
  return fresh;
}

/** The person opened the moon: the names are read, so that they are there with the first words. */
export function listPrograms(s: RuntimeServices, computer: AheadComputer | undefined = computerFor(s)): void {
  const ahead = aheadOf(s);
  if (!computer?.canControl() || ahead.reading || performance.now() - ahead.read < NAMES_MS || !quickAccount(s)) return;
  ahead.reading = true;
  void computer.programNames(AbortSignal.timeout(OPEN_MS)).then((names) => {
    if (names.length) { ahead.names = askable(names); ahead.read = performance.now(); }
  }).catch(() => {}).finally(() => { ahead.reading = false; });
}

/** What they said so far. One question at a time: words that come meanwhile wait, and only the newest of them are asked about. */
export function hearAhead(s: RuntimeServices, words: string, given: { computer?: AheadComputer; fetch?: FetchFn } = {}): void {
  const ahead = aheadOf(s);
  const computer = given.computer ?? computerFor(s);
  if (!computer?.canControl() || words === ahead.heard || moonLiveOf(s).mine()) return;
  ahead.heard = words;
  if (ahead.asking) { ahead.next = words; return; }
  const named = namedApps(ahead.names, words);
  const account = named.length ? quickAccount(s) : undefined;
  if (!account || moonSafe(s, words) !== words) return;
  ahead.asking = true;
  const { round } = ahead;
  const from = performance.now();
  void decide(s, account, appBody(words, named, 'pc'), AbortSignal.timeout(OPEN_MS), {
    fetch: given.fetch,
    onUsage: (used) => bookTurnCost(s, HUMAN_ID, REF, combineCosts([priceAttempt(s, used, used.usage, REF)])),
  }).then(async (answer) => {
    const said = appSaid(answer, named);
    if (!said || round !== ahead.round || moonLiveOf(s).mine()) return; // the job began without it, or the moon is closed
    await openAhead(s, ahead, computer, said.app, { asked: Math.round(performance.now() - from), sure: said.sure });
  }).catch(() => {}).finally(() => { // the job opens it itself then
    ahead.asking = false;
    const { next } = ahead;
    ahead.next = undefined;
    if (next === undefined) return;
    ahead.heard = '';
    hearAhead(s, next, given);
  });
}

async function openAhead(s: RuntimeServices, ahead: Ahead, computer: AheadComputer, name: string, told: Record<string, unknown>): Promise<void> {
  if (ahead.last?.name === name && fresh(ahead.last)) { ahead.last.at = performance.now(); return; }
  const signal = AbortSignal.timeout(OPEN_MS);
  const { round } = ahead;
  const windows = await computer.windows(signal);
  if (round !== ahead.round) return;
  const there = windowNamed(windows, name);
  const opened = !there ? computer.launch(name, signal)
    : there.foreground ? Promise.resolve(true) : computer.focusWindow(there.hwnd, signal, personCaller()).then(() => true);
  const last: Opened = { name, windows, at: performance.now(), opened: opened.catch(() => false) };
  ahead.last = last;
  s.log.info('moonwalk opens ahead', { ...told, how: !there ? 'started' : there.foreground ? 'in front' : 'brought to the front' });
  // Its hands are the person's, or it is not there: the job sees for itself.
  void last.opened.then((done) => { if (!done && ahead.last === last) ahead.last = undefined; });
}

const fresh = (last: Opened): boolean => performance.now() - last.at < KEEP_MS;

/** What is still being asked opens nothing any more: the job began, or they put the moon away. */
export function dropAhead(s: RuntimeServices): void {
  const ahead = aheadOf(s);
  ahead.round += 1;
  ahead.last = ahead.next = undefined;
  ahead.heard = '';
}

/** What was opened, for the job that starts now. */
export function takeAhead(s: RuntimeServices): PcAhead | undefined {
  const ahead = aheadOf(s);
  const { last } = ahead;
  dropAhead(s);
  if (!last || !fresh(last)) return undefined;
  s.log.info('moonwalk begins where it was opened ahead', { ahead: Math.round(performance.now() - last.at) });
  return last;
}
