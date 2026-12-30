// The connection's one quiet state: "Office-PC not reachable · reconnecting by itself · as of 14:02", shown only after the
// link was down DOWN_GRACE_MS (COLD_GRACE_MS at a phone's cold start) and gone the moment it is open again. Until data was
// shown once, the lists say unloadedText. The page reconnects by itself (lib/rpc.ts), so the line asks for nothing. In an open
// chat it is the chat header's sub line, elsewhere a quiet line of the status line. On a phone whose app starts a PC's Autark over
// its own link both carry Start (23.12.2026, settings/device-start.ts): the PC may be on with only this company closed; why a start
// brought nothing is always the status line's, whole – a phone's chat header has room for one word. Else only
// what needs the person has an action: a PC that does
// not know (4404) or no longer accepts (4401) this phone offers Pair again; a removed phone (4403) gets the pairing screen
// (App.tsx). A PC or app below the interface floor (lib/pc-floor.ts) says which one to update. Failed actions meanwhile make
// no toasts of their own; what did not go out is said once when the link is back (unsentToast).
// Owns: the state's text, tone and actions (awayText, headerAway, startOffered, connectionLine, unloadedText, pure), the facts it reads
// (connectionFacts), which PC a Start here means (awayPc) and the down timer (watchConnection). Never: renders (StatusLine.tsx via notices.ts connectionNotice,
// ChatHeader.tsx via connectionAway), reconnects or pairs itself.

import { computed, effect, signal } from '@preact/signals';
import { LOST_TEXT, rpc } from '../lib/rpc.ts';
import type { ConnectionStatus } from '../lib/rpc.ts';
import type { Refusal } from '../lib/refusal.ts';
import { logTime, time } from '../lib/format.ts';
import type { Device } from '../../shared/model/devices.ts';
import { relayLimitText } from '../../shared/model/relay.ts';
import { storeFilled, storeRead } from '../lib/local-store.ts';
import { platform } from '../lib/platform.ts';
import { shownConversationId, cachedAt, loadError, loaded, systemInfo, updateState } from '../lib/store.ts';
import { pushToast, unsent } from '../lib/toasts.ts';
import { isPhoneApp, pairAgain } from '../pwa/native.ts';
import { phoneCompanies, phoneStatus, type PhoneFloor } from '../pwa/phone-companies.ts';
import { START, forgetFailure, startPc, startView } from '../settings/device-start.ts';
import { keptDevices, ownWay, unreachableView, watchKept } from '../settings/device-wake.ts';
import type { Notice, NoticeAction } from './notices.ts';

/** How long the connection is down before the state shows (Konrad 24.11.2026: a drop under 5 s shows nothing at all). */
export const DOWN_GRACE_MS = 5_000;
/**
 * The same at a cold start, before the connection was ever open in this page life (Juri's iPhone run 27.11.2026: the
 * app's own interface came up without the PC and nothing said so – it looked like an empty company). There is no quick
 * resume to hide yet, so the line comes after this much instead.
 */
export const COLD_GRACE_MS = 2_000;
/** The line's place in the status line: above everything else (NOTICE_PRIORITY.connection). */
export const CONNECTION_PRIORITY = 100;

export interface ConnectionFacts {
  status: ConnectionStatus;
  loaded: boolean;
  loadError: string | null;
  refused: Refusal | null;
  /** Not open for longer than DOWN_GRACE_MS (watchConnection). */
  down: boolean;
  /** When the connection went away (null while open). */
  downSince: number | null;
  /** When the shown data was saved, while it is this device's copy. */
  cachedAt: number | null;
  /** The PC's name as the phone knows it ('' when it knows none). */
  pc: string;
  /** The name of the PC that answered with a version older than this interface works with (lib/rpc.ts), or null. */
  outdated: string | null;
  desktop: boolean;
  /** Inside either phone app (Pair again). */
  phoneApp: boolean;
  /** A chat is open: its header's sub line shows the away state, not the status line. */
  chatOpen: boolean;
  /** Text of a lost connection (rpc LOST_TEXT): never a line of its own. */
  lostText: string;
  now: number;
  /**
   * Konrad #1425: the meeting server's daily limit holds for this phone until then at the latest (ms, next 00:00 UTC; the
   * Android app's status) – the away line names it instead of
   * "reconnecting by itself". Absent or null: none.
   */
  limit?: number | null;
  /** Floor hint 0.3.29: why a PC gave the Android app no channel (its 'status' floor), or absent/null. */
  floor?: PhoneFloor | null;
  /** A direct connection needs a device or meeting server update. The company stays paired. */
  connectionHint?: string | null;
  /** The desktop installs a .deb: its engine is stopped on purpose while the window stays, and the update entry says so. */
  installing?: boolean;
  /** Autark on that PC can be started from this phone: a start under way, or why the last one brought nothing. Absent or null: it cannot. */
  start?: { busy: boolean; error?: string } | null;
}

/** The floor hint's words: this app or that PC is too old for the other. */
export function floorText(floor: PhoneFloor): string {
  return floor.side === 'app' ? `This app is older than ${floor.pc}${floor.app ? ` (Autark ${floor.app})` : ''} – update it` : `Update Autark on ${floor.pc} – it is older than this app`;
}

export interface ConnectionActions { pairAgain(): unknown; start?(): unknown; /** Lets go of why the last start brought nothing. */ letGo?(): void }

/** The start the away line offers, or null: only a phone's, while its PC is simply away – never where an update, a refusal or the meeting server's limit is the reason. */
export function startOffered(facts: ConnectionFacts): { busy: boolean; error?: string } | null {
  if (facts.desktop || facts.status === 'open' || !facts.down || facts.refused || facts.outdated || facts.floor || facts.connectionHint) return null;
  return facts.limit && facts.limit > facts.now ? null : facts.start ?? null;
}

/** The away state's words, or null while the connection is open or within the grace. */
export function awayText(facts: ConnectionFacts): string | null {
  if (!facts.desktop && !facts.refused && facts.status !== 'open' && facts.connectionHint) return facts.connectionHint;
  // a PC too old for this interface (lib/pc-floor.ts) is a fact, not a blip: said at once, and nothing else
  if (!facts.desktop && facts.outdated && facts.status !== 'open') return `Update Autark on ${facts.outdated}`;
  if (!facts.desktop && facts.floor && facts.status !== 'open') return floorText(facts.floor);
  if (facts.status === 'open' || !facts.down || facts.installing) return null;
  if (!facts.desktop && (facts.refused === 4401 || facts.refused === 4404)) return null; // it needs the person: connectionLine says it
  if (facts.desktop) return facts.loaded ? 'Autark’s engine is not answering · reconnecting by itself' : 'Autark’s engine is starting…';
  const start = startOffered(facts);
  if (start?.busy) return `Starting Autark on ${facts.pc || 'your PC'}…`;
  if (start?.error) return start.error;
  const asOf = facts.cachedAt ?? (facts.loaded ? facts.downSince : null);
  const why = facts.limit && facts.limit > facts.now ? relayLimitText(facts.limit, time) : 'reconnecting by itself';
  return `${facts.pc || 'Your PC'} not reachable · ${why}${asOf ? ` · as of ${logTime(asOf, facts.now)}` : ''}`;
}

/** awayText for an open chat's header: the calm words also after a start that brought nothing (connectionLine says why). */
export function headerAway(facts: ConnectionFacts): string | null {
  if (!facts.desktop && !facts.refused && facts.connectionHint) return null; // status line has room for the whole instruction
  return awayText(facts.start?.error ? { ...facts, start: { busy: false } } : facts);
}

/** The status line's line, or null while all is well, within the grace, or while an open chat's header says it. */
export function connectionLine(facts: ConnectionFacts, act: ConnectionActions): Notice | null {
  const line = (tone: Notice['tone'], text: string, actions: NoticeAction[]): Notice => ({ id: 'connection', tone, text, detail: text, actions, priority: CONNECTION_PRIORITY });
  if (!facts.desktop && (facts.refused === 4401 || facts.refused === 4404)) {
    const pc = facts.pc || 'Your PC';
    const text = facts.refused === 4404 ? `${pc} doesn't know this phone yet` : `${pc} no longer accepts this phone`;
    return line('warn', text, facts.phoneApp ? [{ label: 'Pair again', run: act.pairAgain }] : []);
  }
  if (facts.status === 'open') {
    return facts.loadError && facts.loadError !== facts.lostText ? line('error', facts.loadError, []) : null;
  }
  if (!facts.desktop && !facts.refused && facts.connectionHint) return line('info', facts.connectionHint, []);
  const away = awayText(facts);
  // the connection away: one quiet line (info, never red or amber – Konrad 24.11.2026), the same for every failed action
  const start = startOffered(facts);
  if (!away || (facts.chatOpen && !start?.error)) return null;
  const note = line('info', away, act.start && start && !start.busy ? [{ label: START, run: act.start }] : []);
  return facts.chatOpen && act.letGo ? { ...note, onDismiss: act.letGo } : note; // over a chat it can go: the header stays
}

/** When the connection went away (null while open) and whether that is longer than DOWN_GRACE_MS. */
export const downSince = signal<number | null>(null);
export const down = signal(false);

/** The PC's name as this page knows it: the Android app's link, its current company's PC, the PC's own system info. */
function pcName(): string {
  const name = phoneStatus.value?.pc ?? phoneCompanies.value.find((company) => company.current)?.pc ?? systemInfo.value?.deviceName ?? '';
  return name.trim().slice(0, 40);
}

/** This phone's kept list (settings/device-wake.ts), read when the connection has been away for its grace. */
const keptList = signal<readonly Device[] | undefined>(undefined);

/** The PC the away line speaks of: by the name the phone knows, else the one that answered last. */
export function awayPc(list: readonly Device[] | undefined, pc: string): Device | undefined {
  const pcs = (list ?? []).filter((device) => device.kind === 'pc');
  const named = pc ? pcs.filter((device) => device.name.trim().slice(0, 40) === pc) : [];
  const found = named.find((device) => device.self) ?? named[0] ?? pcs.find((device) => device.self);
  return found && unreachableView([found])[0];
}

const startable = computed(() => (platform === 'desktop' || !ownWay() ? undefined : awayPc(keptList.value, pcName())));
function startFacts(): ConnectionFacts['start'] {
  const view = startable.value && startView(startable.value);
  return view?.button ? { busy: view.busy, ...(view.error ? { error: view.error } : {}) } : null;
}

/** What the line needs beyond the status line's own state, read from the signals (reactive inside a provider). */
export function connectionFacts(state: Pick<ConnectionFacts, 'status' | 'loaded' | 'loadError'>): ConnectionFacts {
  const desktop = platform === 'desktop';
  const now = Date.now();
  const update = updateState.value;
  return {
    installing: desktop && update?.status === 'installing' && !!update.needsPassword,
    limit: desktop ? null : phoneStatus.value?.limit ?? null,
    floor: desktop ? null : phoneStatus.value?.floor ?? null,
    connectionHint: desktop ? null : phoneStatus.value?.connectionHint ?? null,
    start: startFacts(),
    ...state, refused: desktop ? null : rpc.refused.value, down: down.value, downSince: downSince.value, cachedAt: cachedAt.value,
    pc: desktop ? '' : pcName(), outdated: desktop ? null : rpc.outdated.value, desktop, phoneApp: isPhoneApp(), chatOpen: shownConversationId.value !== null, lostText: LOST_TEXT, now,
  };
}

export const CONNECTION_ACTIONS: ConnectionActions = {
  pairAgain,
  start: () => { if (startable.peek()) void startPc(startable.peek()!); },
  letGo: () => { if (startable.peek()) forgetFailure(startable.peek()!.id); },
};

const factsNow = () => connectionFacts({ status: rpc.status.value, loaded: loaded.value, loadError: loadError.value });
/** The away state for an open chat's header sub line (chat/ChatHeader.tsx), or null; and what of a start stands beside it (after a failed one its button is the status line's). */
export const connectionAway = computed(() => headerAway(factsNow()));
export const connectionStart = computed<'offered' | 'busy' | null>(() => {
  const start = startOffered(factsNow());
  return start && !start.error ? (start.busy ? 'busy' : 'offered') : null;
});
/** That button's whole name for a screen reader: in the narrow header only the word stands there. */
export const connectionStartLabel = computed(() => `${START} Autark on ${pcName() || 'your PC'}`);

/**
 * What a list says instead of its empty words ("Nothing for you here", "No agents yet") while no data was ever shown –
 * neither a live load nor this device's copy (pwa/device-copy.ts): an empty list then would claim an empty company.
 * '' while it simply loads: the lists show the loader (shell/NotLoaded.tsx). Null once data is shown. A phone app's lists come
 * from its own store, so there it also takes that store's first whole pull.
 */
export function unloadedText(facts: Pick<ConnectionFacts, 'loaded' | 'status' | 'down' | 'pc' | 'desktop'>): string | null {
  if (facts.loaded) return null;
  if (facts.desktop || facts.status === 'open' || !facts.down) return '';
  return `Waiting for ${facts.pc || 'your PC'}…`;
}

/** unloadedText for the lists while they are empty (NotLoaded.tsx), or null once data is shown; no words while a phone still reads its own store. */
export const notLoaded = computed(() => (!storeRead.value ? '' : loaded.value && storeFilled.value ? null : unloadedText(connectionFacts({ status: rpc.status.value, loaded: false, loadError: loadError.value }))));

/** The one quiet toast for what did not go out while the connection was away (lib/toasts.ts unsent), or null. */
export function unsentToast(titles: readonly string[]): { title: string; body: string; tone: 'info' } | null {
  if (!titles.length) return null;
  return { title: titles.length === 1 ? 'Not sent while the connection was away' : `${titles.length} things not sent while the connection was away`, body: titles.join(' · '), tone: 'info' };
}

/** The grace before the away state shows: COLD_GRACE_MS until the connection was open once, then DOWN_GRACE_MS. */
export function graceMs(openedBefore: boolean): number {
  return openedBefore ? DOWN_GRACE_MS : COLD_GRACE_MS;
}

/**
 * Follows the connection's status: the first moment it is not open (the retries' connecting/closed flips keep it), and
 * one timeout to graceMs after it – never polling. While it is open, what did not go out meanwhile (unsent) is said
 * once in one quiet toast. Returns the stop.
 */
export function watchConnection(status: { value: ConnectionStatus }, now: () => number = Date.now): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let opened = false; // open once since the watch began (the page's start): a later drop gets the longer grace
  const stop = effect(() => {
    if (status.value === 'open') {
      opened = true;
      if (timer) { clearTimeout(timer); timer = null; }
      downSince.value = null;
      down.value = false;
      const toast = unsentToast(unsent.value);
      if (toast) { unsent.value = []; pushToast(toast); }
      const back = startable.peek();
      if (back) forgetFailure(back.id); // said of an outage that is over
      return;
    }
    if (downSince.peek() !== null) return;
    downSince.value = now();
    timer = setTimeout(() => {
      timer = null;
      down.value = true;
      if (platform !== 'desktop') void keptDevices().then((list) => { keptList.value = list; });
    }, graceMs(opened || platform === 'desktop')); // the desktop window's engine start keeps its 5 s
  });
  const unkeep = platform === 'desktop' ? undefined : watchKept();
  return () => { stop(); unkeep?.(); if (timer) clearTimeout(timer); timer = null; };
}
