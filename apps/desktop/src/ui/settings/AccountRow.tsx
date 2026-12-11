// One connection (plan, API key, local server): its name and state chip, whose login it is (its whole address on a line
// of its own), one hint line (provider, plan, address, key source, when a paused plan is back, how many models it lists), the two limit bars of a Codex or Claude
// Code plan, its models when shown, one fixed action slot (Sign in while it needs it, else Codex "Use reset (N)", else
// B-083's "Plan credits" switch on a key that can hold a plan's monthly API credits – shared/model/charge.ts
// creditsPossible –, its hint as a wrapped line under the hint line, there in both states and readable on the phone, else
// empty) and a right-click menu: Rename (B-078), Show models, Sign in / Sign out, Move up / down
// among accounts of one provider, Add another account (a plan with its own sign-in profile), Enable / Disable, Claude
// Code's Delete histories, Remove.
// 17.11.2026 (Konrad task_bgykyzcx): the row carries its On/Off switch (the right-click menu's Disable / Enable stays) and a
// visible "Remove from this company" (3.1.96: with a visible "Sign out" before it while the login is signed in), and a plan login the switch "When the plan runs out: continue with paid extra usage" (Account.extraUsage;
// settings/extra-usage.ts says the cost; where a plan has none there is no switch, only a quiet line saying so), and a plan login the
// switch "On all PCs of this company" (Account.thisPcOnly: off = the account and its sign-in stay on this PC).
// B-072: no plan roles or rotation switch here – every signed-in plan takes turns, the one whose week resets first runs
// first (09.11.2026, accounts/candidates.ts); the order decides the rest. 06.12.2026: the rows stand in that order
// (shared/model/account-order.ts) and a running account says "Running now · N turns" in place of its state chip; a
// switched-off one says "Switched off" (never a quota) and its On/Off switch is the one way back (3.1.234: a "Switch on"
// button beside it was a second control for the same thing), its action slot empty; one the provider refused says
// why ("Off: payment problem", "Off: no licence") with a line of what the provider said (providers.ts billingHint).
// 07.12.2026 (calls rebuilt P4b): a Codex plan login the switch "Live voice with my ChatGPT plan" (Account.planVoice, on
// by default since 09.12.2026, the person can turn it off; words in shared/model/plan-voice.ts) with its line that it is unofficial. It shows on the
// first run's AI card too (Stanislaus 07.12.2026: switchable at setup and when a plan is added later) – the one switch.
// 07.12.2026: the address is no longer masked – with two plans of a provider the mask did not say which login a row is, so a
// person took the wrong one; this is their own settings page. Sign out asks first: it signs the login out for the whole PC.
// #504: direct Anthropic credits require their owner's explicit confirmation in Settings.
// AF-024 (Autark-Plus): why an agent's own sign-in was refused (until it works), and a used-up daily quota with its reset.
// Owns: the row. Never: shows tokens or invents limits (unknown = '–').

import '../../shared/api/methods-provider-history.ts'; // privacy.purgeProviderHistory (module augmentation)
import { useState } from 'preact/hooks';
import { PROVIDER_NAMES, type Account, type ModelInfo } from '../../shared/model/providers.ts';
import { quotaResetAt } from '../../shared/model/plan-quota.ts';
import { isPlanProvider, isUsableState } from '../../shared/model/plan-roles.ts';
import { creditsPossible } from '../../shared/model/charge.ts';
import { canPlanVoice, PLAN_VOICE_HINT, PLAN_VOICE_LABEL, planVoiceOffLine, planVoiceSwitchName } from '../../shared/model/plan-voice.ts';
import { isDashScopeBaseUrl } from '../../shared/model/dashscope-host.ts';
import { askText, confirm } from '../lib/dialog.tsx';
import { dailyLines, limitSlots, nextCredit, otherWindows, resetButtonLabel, resetClock, resetConfirmText, resetCount, resetExpiryText, resetOutcomeText } from '../lib/limits.ts';
import type { MenuItem, MenuSection } from '../lib/popover.tsx';
import { rpc } from '../lib/rpc.ts';
import { models, signInFailures } from '../lib/store.ts';
import { planFlow, rowRefusal } from '../onboarding/plan-status.ts';
import { shortModelName } from '../chat/live-text.ts';
import { serviceOfAccount } from '../../shared/model/providers-connect.ts';
import { pushToast } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { extraUsageView } from './extra-usage.ts';
import { ApiCredits } from './ApiCredits.tsx';
import { act, ActionButton, Row, Toggle, useBusy } from './controls.tsx';
import { confirmRemove, inTerminal, replaceKey, recheckOnFocus, repairText, signInStarted, signOutText, startLogin } from './account-actions.ts';
import { billingHint, keyHint, needsSignIn, planLabel, planTitle, runningLabel, SIGN_IN, SIGN_OUT, stateLabel, unreachableHint } from './providers.ts';

/** The plans accounts.add gives another sign-in profile (cli-homes.ts); the login found on this PC is one of them too. Antigravity and Copilot CLI have one per PC. */
const OWN_HOMES: ReadonlySet<string> = new Set(['codex', 'claude', 'gemini-cli', 'kimi-cli', 'grok-cli']);
/** B-083: the "Plan credits" switch's hint – routing spends them like a plan and before any paying key (accounts/candidates.ts,
 *  routing/pool.ts), not before a plan with quota left. */
const CREDITS_HINT = 'Prepaid credits from a plan – used like a plan, before paying keys; they expire monthly';
/** 3.4.47: the switch under Plan credits – the key's organisation cannot pay more than the credits it holds. */
export const PREPAID_LABEL = 'Credit-only approval', PREPAID_HINT = 'This is your confirmation, not a spending limit enforced by Anthropic';
/** 24.11.2026: a compatible key's plan credits are a subscription such as Alibaba's Qwen Token Plan, which runs here only as an agent tool – shown only for a DashScope address (dashscope-host.ts). */
const COMPATIBLE_CREDITS_NOTE = 'Alibaba Qwen Token Plan covers agent tools such as Autark; direct API calls are excluded from its Personal plan';

/** The two fixed bars of a plan (5-hour limit, Weekly); other windows in the tooltip. */
function LimitBars(props: { account: Account }) {
  const now = Date.now();
  const limits = props.account.limits;
  const title = [limits?.stale ? 'Last reading may be outdated' : undefined, ...otherWindows(limits, now)].filter(Boolean).join('\n') || undefined;
  const slots = limitSlots(limits, now);
  // 17.11.2026 (Mika): before a first reading an empty bar would read as used up – no bars, one quiet line
  if (slots.every((slot) => slot.left === undefined)) return <div class="account-limits" title={title}><div class="account-limit-pending">Limits show once they have been read.</div></div>;
  return (
    <div class="account-limits" title={title}>
      {/* 18.11.2026 (Mika, window check): a window with no reading while another has one (a plan without a 5-hour limit) shows nothing – '–' with an empty bar read as 0 % left */}
      {slots.filter((slot) => slot.left !== undefined).map((slot) => (
        <div key={slot.name} class="account-limit" data-window={slot.name}>
          <span class="account-limit-line tabular">{slot.line}</span>
          <span class="usage-bar"><span style={{ width: `${slot.left ?? 0}%` }} /></span>
        </div>
      ))}
    </div>
  );
}

/** Codex: "Use reset (N)" while a reset is banked; the person confirms, the provider answers. */
function ResetButton(props: { account: Account }) {
  const { account } = props;
  const [busy, setBusy] = useState(false);
  const resets = account.limits?.resets;
  const use = async () => {
    const credit = nextCredit(resets, Date.now());
    if (!(await confirm({ title: `Use a reset for ${account.label}?`, body: resetConfirmText(resets, Date.now()), confirmLabel: 'Use reset' }))) return;
    setBusy(true);
    try {
      const result = await act(() => rpc.call('accounts.useReset', { id: account.id, ...(credit ? { creditId: credit.id } : {}) }), 'Could not use the reset');
      if (result) {
        const text = resetOutcomeText(result.outcome);
        pushToast({ title: text.title, body: text.body, ...(text.ok ? {} : { tone: 'error' as const }) });
      }
    } finally { setBusy(false); }
  };
  return (
    <Button variant="secondary" class="small account-reset" busy={busy} disabled={!account.enabled}
      title={resetExpiryText(nextCredit(resets, Date.now()))} onClick={() => void use()}>{resetButtonLabel(resets)}</Button>
  );
}

/** The models a connection lists (the catalog's), by name. */
export function modelsOf(account: Pick<Account, 'id'>, list: readonly ModelInfo[]): ModelInfo[] {
  return list.filter((model) => model.accounts.includes(account.id)).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}

/** The hint line: what the account is and why it waits, with its provider's name where the label does not say it. */
function hintOf(account: Account, title: string, repair: string | undefined, count: number): string {
  const cli = account.auth === 'cli';
  const providerName = serviceOfAccount(account)?.name ?? PROVIDER_NAMES[account.provider] ?? account.provider;
  const now = Date.now();
  const reset = quotaResetAt(account.limits, now);
  return [
    title.toLocaleLowerCase().includes(providerName.toLocaleLowerCase()) ? undefined : providerName,
    repair, planLabel(account.plan), account.baseUrl && !cli ? account.baseUrl : undefined,
    account.auth === 'env' && !repair ? `Key from ${account.envVar}` : undefined, account.detected ? 'found on this PC' : undefined,
    account.state === 'cooling' && account.coolingUntil && account.coolingUntil > (reset ?? now) ? `Available again ${resetClock(account.coolingUntil, now)}` : undefined,
    count ? `${count} model${count === 1 ? '' : 's'}` : undefined,
  ].filter(Boolean).join(' · ');
}

/**
 * `siblings`: the same provider's accounts in the router's order (providers.ts groupAccounts; Move up / down swaps the
 * priority with the neighbour – it decides among plans whose week resets at the same time and among keys); `running`: the
 * turns this account carries now ("Running now · 2 turns").
 */
export function AccountRow(props: { account: Account; siblings: readonly Account[]; running?: number; planNames?: boolean }) {
  const { account, siblings } = props;
  const [busy, run] = useBusy();
  const [showModels, setShowModels] = useState(false);
  const notRunning = account.enabled && account.state === 'unreachable'; // 09.12.2026: its server does not answer – no model of it looks usable
  const listed = notRunning ? [] : modelsOf(account, models.value);
  const update = (patch: { enabled?: boolean; credits?: boolean; extraUsage?: boolean; thisPcOnly?: boolean; planVoice?: boolean }) => void run(() => rpc.call('accounts.update', { id: account.id, ...patch }));
  const index = siblings.indexOf(account);
  // swap priorities with the neighbour so the order is explicit and stable
  const move = (dir: -1 | 1) => {
    const other = siblings[index + dir];
    if (!other) return;
    void run(async () => {
      await rpc.call('accounts.update', { id: account.id, priority: other.priority === account.priority ? other.priority + dir : other.priority });
      await rpc.call('accounts.update', { id: other.id, priority: account.priority });
    });
  };
  // 17.11.2026 (Konrad #109): a plan login on all PCs of the company, or only on this PC (the other PCs then drop it – asked first)
  const share = async (all: boolean) => {
    if (!all && !(await confirm({ title: `Keep ${account.label} on this PC only?`, body: 'The company\'s other PCs drop this account and its sign\u2011in. Work there continues on their other accounts, if they have any.', confirmLabel: 'Only on this PC' }))) return;
    update({ thisPcOnly: !all });
  };
  const remove = async () => {
    if (await confirmRemove(account)) await run(() => rpc.call('accounts.remove', { id: account.id }));
  };
  // B-078: the name the rail and this card show; empty gives the provider's name back (the rail then names the plan by its e-mail)
  const rename = async () => {
    const next = await askText({ title: 'Rename', label: 'Name', value: account.label, confirmLabel: 'Rename' });
    if (next === null) return;
    const label = next.trim() || PROVIDER_NAMES[account.provider] || account.provider;
    if (label !== account.label) await run(() => rpc.call('accounts.update', { id: account.id, label }));
  };
  const signOut = async () => {
    if (!(await confirm({ title: `Sign out of ${account.label}?`, body: signOutText(account), confirmLabel: 'Sign out', danger: true }))) return;
    await run(async () => {
      await rpc.call('accounts.logout', { id: account.id });
      if (!inTerminal(account.provider)) return;
      pushToast({ title: 'Sign-out started', body: 'Finish it in the terminal window that opened, then come back here.' });
      recheckOnFocus(account.id, 'out');
    });
  };
  // one more plan of this provider, with its own sign-in profile; Move up / down sets which runs first
  const addAnother = () => void run(async () => {
    const added = await rpc.call('accounts.add', { provider: account.provider });
    if (needsSignIn(added)) signInStarted(added.id, added.provider, added);
  });
  const purge = async () => {
    const ok = await confirm({
      title: `Delete Claude Code histories of ${account.label}?`,
      body: 'Claude Code deletes every stored session of this account. Chats on this account start fresh sessions with their recent messages. This cannot be undone.',
      confirmLabel: 'Delete histories', danger: true,
    });
    if (!ok) return;
    const result = await run(() => rpc.call('privacy.purgeProviderHistory', { accountId: account.id, confirm: true }));
    if (result) pushToast({ title: result.purged ? 'Claude Code histories deleted' : (result.message ?? 'Nothing to delete') });
  };
  const cli = account.auth === 'cli';
  const signIn = cli && SIGN_IN[account.provider] !== undefined;
  const plan = cli && isPlanProvider(account.provider);
  // 3.1.96 (Sara): Sign out stands in view beside Remove – Remove never signs out, and a menu-only Sign out was not found
  const canSignOut = cli && SIGN_OUT.has(account.provider) && account.state !== 'needs_login';
  const voiceOff = planVoiceOffLine(account);
  const newKey = keyHint(account); // 24.4.82: its own line and button
  const repair = (account.state === 'needs_login' || account.state === 'key_refused') && !signIn && !newKey ? repairText(account) : undefined;
  const title = props.planNames && account.auth === 'cli' ? planTitle(account.provider, account.label) ?? account.label : account.label;
  const hint = hintOf(account, title, repair, listed.length);
  const signedIn = account.state !== 'needs_login'; // a signed-out plan row shows its sign-in line, nothing about quota or paid extra
  const extra = signedIn ? extraUsageView(account) : undefined; // a plan login: the switch for the provider's extra usage, or why it has none
  const credits = creditsPossible(account); // an Anthropic/OpenAI key: no sign-in, no reset in its slot
  const menu = (): MenuSection[] => {
    const order: MenuItem[] = [];
    if (siblings.length > 1) order.push({ label: 'Move up', disabled: index <= 0, onSelect: () => move(-1) }, { label: 'Move down', disabled: index >= siblings.length - 1, onSelect: () => move(1) });
    const actions: MenuItem[] = [
      { label: 'Rename', onSelect: () => void rename() },
      { label: showModels ? 'Hide models' : 'Show models', disabled: !listed.length, onSelect: () => setShowModels(!showModels) },
    ];
    if (cli && OWN_HOMES.has(account.provider)) actions.push({ label: 'Add another account', onSelect: addAnother });
    if (signIn) actions.push({ label: 'Sign in', onSelect: () => void startLogin(account.id) });
    if (cli && SIGN_OUT.has(account.provider)) actions.push({ label: 'Sign out', disabled: account.state === 'needs_login', onSelect: () => void signOut() });
    actions.push({ label: account.enabled ? 'Disable' : 'Enable', onSelect: () => update({ enabled: !account.enabled }) });
    const danger: MenuItem[] = [];
    if (account.provider === 'claude' && account.home) danger.push({ label: 'Delete histories', danger: true, onSelect: () => void purge() });
    danger.push({ label: 'Remove', danger: true, onSelect: () => void remove() });
    return [{ items: order }, { items: actions }, { items: danger }];
  };
  const now = Date.now();
  const stateClass = account.prepaidCreditHeld ? 'error' : !account.enabled ? (account.hold ? 'error' : 'disabled') : isUsableState(account) && quotaResetAt(account.limits, now) !== undefined ? 'cooling' : account.state;
  const running = runningLabel(props.running);
  const billing = billingHint(account);
  const refused = rowRefusal(account, signInFailures.value, planFlow.value.view); // the card says it once when it holds the same line
  const failing = notRunning ? unreachableHint(serviceOfAccount(account)?.name ?? PROVIDER_NAMES[account.provider] ?? account.label)
    : account.enabled && account.state === 'error' ? account.checkMessage : newKey; // why its check fails on this PC
  return (
    <Row
      class={`account-row provider-${account.provider}${plan ? ' plan' : ''}${running ? ' running' : ''}`} menu={menu}
      label={<><span>{title}</span> {running ? <span class="state-chip running">{running}</span> : <span class={`state-chip ${stateClass}`}>{account.prepaidCreditHeld ? 'Credits paused' : stateLabel(account, now)}</span>}</>}
      hint={<>
        {account.email && <div class="account-login">Login: {account.email}</div>}
        <div class="account-hint" title={hint}>{hint}</div>
        {billing && <div class="account-billing-hint">{billing}</div>}
        {refused && <div class="account-billing-hint account-refused">{refused}</div>}
        {failing && <div class="account-billing-hint account-failing">{failing}</div>}
        {!plan && dailyLines(account.limits, now).map((line) => <div key={line} class="account-credits-hint account-quota">{line}</div>)}
        {credits && account.prepaidOnly !== true && <div class="account-credits-hint">{CREDITS_HINT}</div>}
        {account.provider === 'anthropic' && account.auth === 'api_key' && account.credits === true &&
          (!account.baseUrl || account.baseUrl === 'https://api.anthropic.com/v1') && (
          <div class="account-prepaid">
            {account.prepaidCreditHeld ? <div class="account-billing-hint account-failing">Paused: Anthropic reported no credits left.</div> :
              account.prepaidOnly ? <div class="account-share-hint">Credit-only approved on this PC.</div> : null}
            <ActionButton disabled={busy} label={account.prepaidCreditHeld ? 'Confirm new balance' : account.prepaidOnly ? 'Remove approval' : 'Confirm credit-only use'} onClick={() => void run(async () => {
              if (account.prepaidOnly && !account.prepaidCreditHeld) {
                await rpc.call('accounts.creditApproval', { id: account.id, action: 'revoke' });
                return;
              }
              const { confirmation } = await rpc.call('accounts.creditApproval', { id: account.id, action: 'prepare' });
              if (confirmation && await confirm({
                title: `Confirm Anthropic credits for ${account.label}`,
                body: 'In Anthropic Console, check that this exact API key belongs to the verified organization, has credits available, and has no payment method or automatic reload.',
                note: PREPAID_HINT,
                confirmLabel: 'I verified this key and balance',
                careful: true,
              })) await rpc.call('accounts.creditApproval', { id: account.id, action: 'confirm', confirmation });
            })} />
          </div>
        )}
        {credits && account.provider === 'compatible' && isDashScopeBaseUrl(account.baseUrl) && <div class="account-credits-hint">{COMPATIBLE_CREDITS_NOTE}</div>}
        {plan && signedIn && <LimitBars account={account} />}
        {showModels && listed.length > 0 && <div class="account-models">{listed.map((model) => shortModelName(model.name) || model.model).join(' · ')}</div>}
        {extra && (
          <div class="account-extra" data-possible={extra.possible}>
            {extra.possible && (
              <label class="account-extra-switch">
                <Toggle label={extra.label} checked={account.extraUsage === true} disabled={busy} onChange={(extraUsage) => update({ extraUsage })} />
                <span>{extra.label}</span>
              </label>
            )}
            <div class="account-extra-hint">{extra.hint}</div>
          </div>
        )}
        <ApiCredits account={account} />
        {cli && (
          <div class="account-share">
            <label class="account-share-switch">
              <Toggle label={`${account.label} on all PCs of this company`} checked={account.thisPcOnly !== true} disabled={busy} onChange={(all) => void share(all)} />
              <span>On all PCs of this company</span>
            </label>
            <div class="account-share-hint">{account.thisPcOnly === true ? 'Only this PC uses it' : 'The account and its sign-in go to every PC of this company'}</div>
          </div>
        )}
        {canPlanVoice(account) && (
          <div class="account-voice">
            <label class="account-share-switch">
              <Toggle label={planVoiceSwitchName(account)} checked={account.planVoice === true} disabled={busy} onChange={(planVoice) => update({ planVoice })} />
              <span>{PLAN_VOICE_LABEL}</span>
            </label>
            {voiceOff && <div class="account-share-hint account-voice-off" role="note">{voiceOff}</div>}
            <div class="account-share-hint">{PLAN_VOICE_HINT}</div>
          </div>
        )}
        <div class="account-foot">
          {canSignOut && <Button variant="ghost" class="small account-sign-out" disabled={busy} onClick={() => void signOut()}>Sign out</Button>}
          <Button variant="ghost" class="small account-remove" onClick={() => void remove()}>Remove from this company</Button>
        </div>
      </>}
    >
      <span class="account-slot">
        {!account.enabled ? null
          : signIn && needsSignIn(account)
          ? <ActionButton class="account-sign-in" label="Sign in" disabled={busy} onClick={() => void startLogin(account.id)} />
          : newKey ? <ActionButton class="account-replace-key" label="Replace key" disabled={busy} onClick={() => void replaceKey(account)} />
          : signIn && account.provider === 'codex' && (resetCount(account.limits?.resets) ?? 0) > 0 ? <ResetButton account={account} />
          : credits ? (
            <label class="account-credits">
              <span>Plan credits</span>
              <Toggle label="Plan credits" checked={account.credits === true} disabled={busy} onChange={(credits) => update({ credits })} />
            </label>
          ) : null}
      </span>
      <label class="account-power" title={account.enabled ? 'On: this company uses this account. Other companies on this PC have their own switch.' : 'Off: this company does not use this account until you switch it on. Other companies on this PC have their own switch.'}>
        <span>{account.enabled ? 'On' : 'Off'}</span>
        <Toggle label={`Use ${account.label} in this company`} checked={account.enabled} disabled={busy} onChange={(enabled) => update({ enabled })} />
      </label>
    </Row>
  );
}
