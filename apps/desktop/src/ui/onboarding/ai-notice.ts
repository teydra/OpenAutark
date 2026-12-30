// The Tasks page's "no AI" notice after the first run. On the Tasks page and in chats a quota outage takes its place: one line
// with the next reset and a route to the existing account picker, never a dismissal or automatic adoption.
// 08.12.2026 "Working forever": while work waits at the runtime's account gate, there and in chats, the line says
// so with [Set up a model] ([Allow] when only the paid-use lock keeps it) – the runtime's own answer (the `open` list of
// agent.activity, agents/dispatch-gate.ts), ahead of every guess from the account and model lists, which still name a model
// whose server is gone. Those checks (quota, paid login, nothing connected) are setup guidance while nothing is held.
// Owner 19.11.2026 (security modes; before: B-085's careful-access line): the Secure-mode notice beside it – after the
// first run, while the company is in Secure mode (settings.json `security`) and this connection may write settings, a
// quiet info line "Secure mode: the app asks you before the team goes beyond what you opened." with [Security settings]
// (Settings › Security, where a mode change needs the double confirm – never a one-click switch from here). Lowest priority.
// 09.12.2026 (Sara's student run): never over an open chat – there it covered the Manager's first lines; the work-held line
// there waits for work (a star task no longer holds one before the first job, runtime/onboarding/first-answer.ts).
// Owns: these notices (aiNotice and secureNotice are pure) and their registration (shell/StatusLine.tsx
// registerShellNotices calls registerAiNotice once per app start). No account notice before the snapshots or
// during setup, or where the connection cannot read the accounts.

import { effect, signal } from '@preact/signals';
import type { HeldWork } from '../../shared/api/events.ts';
import { MEDIA_ONLY_PROVIDERS, type Account, type ModelInfo } from '../../shared/model/providers.ts';
import { isUsableState } from '../../shared/model/plan-roles.ts';
import { extraUsageAllowed, quotaResetAt } from '../../shared/model/plan-quota.ts';
import { reserveUntil } from '../../shared/model/plan-reserve.ts';
import { resetClock } from '../lib/limits.ts';
import { securityOf, type Settings } from '../../shared/model/system.ts';
import { SECURE_NOTICE } from '../../shared/text/permission-words.ts';
import { navigate } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { accounts, loaded, models, route, settings, updateSettings } from '../lib/store.ts';
import { openWork } from '../lib/working.ts';
import { notRunningText } from '../settings/providers.ts';
import { NOTICE_PRIORITY, registerNotice, type Notice } from '../shell/notices.ts';
import { asksPaidUse, noUsableModel } from './first-run-model.ts';

export const AI_NOTICE_ID = 'no-ai';
export const AI_NOTICE_TEXT = "No AI is connected yet – your team can't start.";
/** 08.12.2026: the only AI is a CLI login billed per use while paid use is off (runtime accounts/paid-lock.ts). */
export const PAID_NOTICE_TEXT = "Your AI login is billed per use, and paid use is off – your team can't start.";
const HELD_TEXT = 'Work is waiting: no AI model can run it.';
/** 09.12.2026: a model is set up and only pauses after an error (slow PC, busy server): no setup button, it goes on by itself. */
const HELD_BUSY_TEXT = 'The model is slow or busy – work starts again by itself.';
/** 10.12.2026 (task 24.4.82): the provider refused the key – no retry helps, so none is promised. */
export const keyRefusedText = (name: string) => `The API key of ${name} was refused – your work waits for a new one.`;
const HELD_PAID_TEXT = 'Work is waiting: only paid use could run it, and paid use is off.';
export const SECURE_NOTICE_ID = 'secure-mode';
/** Below every other line: a standing state, never pushing a to-do or a status out of the three shown. */
export const SECURE_NOTICE_PRIORITY = 10;

export interface AiNoticeInput {
  onboarding: Settings['onboarding'] | undefined;
  /** The route is the Tasks page. */
  tasks: boolean;
  /** An open chat, where a quota hold otherwise only appears on each agent. */
  chat?: boolean;
  /** The snapshots are loaded (before that the account list is empty, not "nothing connected"). */
  loaded: boolean;
  /** This connection may read the accounts (the owner's window). */
  readable: boolean;
  models: readonly ModelInfo[];
  accounts: readonly Account[];
  /** settings.json `routing` – whether paid use is allowed. */
  routing?: Settings['routing'];
  /** Work that waits because no account can run it now (the runtime's word). */
  held?: HeldWork;
}

/** The band line while no model can answer after the first run, or null. */
export function aiNotice(input: AiNoticeInput, connect: () => void, now = Date.now(), allowPaid: () => unknown = () => undefined, replace: (accountId: string) => unknown = () => connect()): Notice | null {
  if ((!input.tasks && !input.chat) || !input.loaded || !input.readable || input.onboarding?.step !== 'done') return null;
  if (input.held) {
    const { why, until, paid, busy, notRunning, keyRefused } = input.held;
    if (notRunning) return { id: AI_NOTICE_ID, tone: 'warn', priority: NOTICE_PRIORITY.setup, text: `${notRunningText(notRunning)} – your work goes on by itself.`, detail: why }; // 09.12.2026: the same words as Settings; nothing to set up, it goes on once the server answers
    if (keyRefused?.auth === 'env') return { id: AI_NOTICE_ID, tone: 'warn', priority: NOTICE_PRIORITY.setup, text: `The API key of ${keyRefused.name} was refused. Update its environment variable in your configuration.`, detail: why };
    if (keyRefused) return { id: AI_NOTICE_ID, tone: 'warn', priority: NOTICE_PRIORITY.setup, text: keyRefusedText(keyRefused.name), detail: why, ...(keyRefused.auth === 'api_key' ? { actions: [{ label: 'Replace key', run: () => replace(keyRefused.accountId) }] } : {}) };
    if (busy) return { id: AI_NOTICE_ID, tone: 'warn', priority: NOTICE_PRIORITY.setup, text: `${HELD_BUSY_TEXT}${until !== undefined && until > now ? ` Next try ${resetClock(until, now)}.` : ''}`, detail: why };
    const next = until !== undefined && until > now ? ` Next try ${resetClock(until, now)}.` : paid ? '' : ' It starts by itself when one can.';
    return {
      id: AI_NOTICE_ID, tone: 'warn', priority: NOTICE_PRIORITY.setup,
      text: `${paid ? HELD_PAID_TEXT : HELD_TEXT}${next}`,
      detail: why,
      actions: [paid ? { label: 'Allow', run: allowPaid } : { label: 'Set up a model', run: connect }],
    };
  }
  const reset = firstQuotaReset(input.accounts, now);
  if (reset !== undefined) return {
    id: AI_NOTICE_ID, tone: 'warn', priority: NOTICE_PRIORITY.setup,
    text: `Model accounts ${input.accounts.some((one) => isUsableState(one) && reserveUntil(one, now) !== undefined) ? 'at their limit or reserve' : 'used up'} until ${resetClock(reset, now)}`,
    actions: [{ label: 'Use another account', run: connect }],
  };
  if (input.tasks && input.routing && asksPaidUse(input.accounts, { routing: input.routing })) return {
    id: AI_NOTICE_ID, tone: 'warn', priority: NOTICE_PRIORITY.setup,
    text: PAID_NOTICE_TEXT,
    actions: [{ label: 'Allow', run: allowPaid }],
  };
  if (!input.tasks || !noUsableModel(input.models, input.accounts)) return null;
  return {
    id: AI_NOTICE_ID, tone: 'warn', priority: NOTICE_PRIORITY.setup,
    text: AI_NOTICE_TEXT,
    actions: [{ label: 'Connect', run: connect }],
  };
}

/** All signed-in work accounts must have a known account-wide hold. Missing readings do not prove an outage. */
function firstQuotaReset(accounts: readonly Account[], now: number): number | undefined {
  let first: number | undefined;
  for (const account of accounts) {
    if (!isUsableState(account) || account.provider === 'decision-api' || MEDIA_ONLY_PROVIDERS.includes(account.provider)) continue;
    const reset = Math.max(extraUsageAllowed(account) ? 0 : quotaResetAt(account.limits, now) ?? 0, reserveUntil(account, now) ?? 0) || undefined;
    if (reset === undefined) return undefined;
    first = Math.min(first ?? Infinity, reset);
  }
  return first;
}

export interface SecureNoticeInput {
  settings: (Pick<Settings, 'onboarding' | 'security'>) | null | undefined;
  loaded: boolean;
  /** This connection may write the settings. */
  writable: boolean;
  /** The route is an open chat: the line lies over the chat's top, where the Manager's greeting starts (09.12.2026, Sara's s3-17/s3-19). */
  chat?: boolean;
}

/** The quiet line while the company is in Secure mode after the first run, or null. */
export function secureNotice(input: SecureNoticeInput, open: () => unknown): Notice | null {
  const s = input.settings;
  if (!s || !input.loaded || !input.writable || s.onboarding.step !== 'done' || securityOf(s).mode !== 'secure' || input.chat) return null;
  return {
    id: SECURE_NOTICE_ID, tone: 'info', priority: SECURE_NOTICE_PRIORITY,
    // 3.4.26: in the person's language, like the asks it announces
    text: SECURE_NOTICE.text,
    actions: [{ label: SECURE_NOTICE.action, run: open }],
  };
}

/** Registers both providers (once per app start); returns the function that removes them. */
export function registerAiNotice(newKey: (account: Account) => unknown): () => void {
  const quotaTick = signal(0);
  const offs = [
    effect(() => {
      // Keep the status honest even when no account event arrives exactly as the window ends.
      quotaTick.value;
      const now = Date.now();
      const reset = firstQuotaReset(accounts.value, now);
      if (reset === undefined) return;
      const timer = setTimeout(() => { quotaTick.value++; }, Math.min(2_147_483_647, reset - now));
      return () => clearTimeout(timer);
    }),
    registerNotice(() => {
      quotaTick.value;
      return aiNotice({
        onboarding: settings.value?.onboarding,
        tasks: route.value.view === 'tasks',
        chat: route.value.view === 'chat',
        loaded: loaded.value,
        readable: can('accounts.list'),
        models: models.value,
        accounts: accounts.value,
        routing: settings.value?.routing,
        held: openWork.value.find((entry) => entry.held)?.held,
      }, () => navigate({ view: 'settings', section: 'models' }), Date.now(),
      () => updateSettings({ routing: { allowPaidFallback: true } }),
      (id) => {
        const account = accounts.value.find((entry) => entry.id === id);
        if (account) newKey(account);
      });
    }),
    registerNotice(() => secureNotice({ settings: settings.value, loaded: loaded.value, writable: can('settings.update'), chat: route.value.view === 'chat' },
      () => navigate({ view: 'settings', section: 'security' }))),
  ];
  return () => { for (const off of offs) off(); };
}
