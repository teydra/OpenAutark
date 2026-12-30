// One connection (plan, API key, local server), compact (15.12.2026): its maker's mark (a key, a server: its sign), its name,
// plan tier and state chip, whose login it is,
// one hint line (provider, address, when a paused plan is back, models), a line only when something is wrong, a plan's
// windows one short line each with its reset clock, and one Details disclosure for its models and switches (paid extra
// usage – "Paid extra usage on" also shows closed). Where the company has other people a plan says who uses it, always in
// sight: "Only me" (Account.thisPcOnly: all of the person's own devices), "CEOs" or "Everyone" (CEO 23.12.2026, plan-users.ts). Then a plan login's "+ API key" or, at a key no person entered
// while paid use is off, "Let agents use it" (22.12.2026, charge.ts keyWaits), one action slot (Sign in /
// Replace key / Use reset / Plan credits), a signed-in plan without a banked reset says where to reset or that none is available
// (lib/limits.ts planReset), On/Off and the "…" menu (also the right-click menu). Another login of a plan
// is its tile in ModelSetup.tsx, not a menu item here. The ChatGPT Live voice switch lives in Settings › Models › Calling.
// Owns: the row. Never: shows tokens or invents limits (unknown = '–').

import '../../shared/api/methods-provider-history.ts'; // privacy.purgeProviderHistory (module augmentation)
import { HEARING_ONLY_PROVIDERS, PROVIDER_NAMES, type Account, type CliDownload, type ModelInfo, type PhoneCli, type ProviderId } from '../../shared/model/providers.ts';
import { quotaResetAt } from '../../shared/model/plan-quota.ts';
import { canReserve, reserveUntil } from '../../shared/model/plan-reserve.ts';
import { isPlanProvider, isUsableState, readsUsage } from '../../shared/model/plan-roles.ts';
import { creditsPossible, keyWaits } from '../../shared/model/charge.ts';
import { EngineIcon, Icon } from '../lib/icons.tsx';
import { openContextMenu } from '../lib/context-menu.tsx';
import { askText, confirm } from '../lib/dialog.tsx';
import { dailyLines, limitSlots, NO_RESET, nextCredit, otherWindows, planReset, resetButtonLabel, resetClock, resetConfirmText, resetExpiryText, resetOutcomeText } from '../lib/limits.ts';
import { colleagues } from '../lib/people.ts';
import { planInk } from '../lib/plan-ink.ts';
import type { MenuItem, MenuSection } from '../lib/popover.tsx';
import { rpc } from '../lib/rpc.ts';
import { models, settings, signInFailures } from '../lib/store.ts';
import { planFlow, rowRefusal } from '../onboarding/plan-status.ts';
import { shortModelName } from '../lib/model-fit.ts';
import { serviceOfAccount } from '../../shared/model/providers-connect.ts';
import { pushToast } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { extraUsageView } from './extra-usage.ts';
import { ActionButton, Row, Segmented, Toggle, useBusy } from './controls.tsx';
import { confirmRemove, inTerminal, replaceKey, recheckOnFocus, repairText, signOutText, startLogin } from './account-actions.ts';
import { cliInstalls, getCli, installingText } from './phone-clis.ts';
import { PlanReserve } from './PlanReserve.tsx';
import { planUsers, usersPatch } from './plan-users.ts';
import { ON_THIS_PC, signedOutHint, type PlanPlace } from './plan-place.ts';
import { billingHint, keyHint, needsSignIn, planLabel, planTitle, runningLabel, SIGN_IN, SIGN_OUT, stateLabel, unreachableHint } from './providers.ts';

const CREDITS_HINT = 'Prepaid credits, used after plans and before paid keys';

/** A plan's windows (5-hour limit, Weekly), one short line each with its reset clock ("5h 63% left · resets 21:40"); the full countdown and other windows in the tooltip. The bars in the plan's colour, as its badge in the rail (lib/plan-ink.ts). */
function LimitBars(props: { account: Account }) {
  const now = Date.now();
  const limits = props.account.limits;
  const title = [limits?.stale ? 'Last reading may be outdated' : undefined, ...otherWindows(limits, now)].filter(Boolean).join('\n') || undefined;
  const slots = limitSlots(limits, now);
  // 17.11.2026 (Mika): before a first reading an empty bar would read as used up – no bars, one quiet line
  if (slots.every((slot) => slot.left === undefined)) return <div class="account-limits" title={title}><div class="account-limit-pending">Limits show once they have been read.</div></div>;
  return (
    <div class={`account-limits ${planInk(props.account.provider)}${limits?.stale ? ' stale' : ''}`} title={title}>
      {/* 18.11.2026 (Mika, window check): a window with no reading while another has one (a plan without a 5-hour limit) shows nothing – '–' with an empty bar read as 0 % left */}
      {slots.filter((slot) => slot.left !== undefined).map((slot) => (
        <div key={slot.name} class="account-limit" data-window={slot.name} title={slot.line}>
          <span class="account-limit-line tabular">{slot.brief}</span>
          <span class="usage-bar"><span style={{ width: `${slot.left ?? 0}%` }} /></span>
        </div>
      ))}
    </div>
  );
}

/** Codex: "Use reset (N)" while a reset is banked; the person confirms, the provider answers. */
function ResetButton(props: { account: Account }) {
  const { account } = props;
  const [busy, run] = useBusy();
  const resets = account.limits?.resets;
  const use = async () => {
    const credit = nextCredit(resets, Date.now());
    if (!(await confirm({ title: `Use a reset for ${account.label}?`, body: resetConfirmText(resets, Date.now()), confirmLabel: 'Use reset' }))) return;
    const result = await run(() => rpc.call('accounts.useReset', { id: account.id, ...(credit ? { creditId: credit.id } : {}) }), 'Could not use the reset');
    if (!result) return;
    const text = resetOutcomeText(result.outcome);
    pushToast({ title: text.title, body: text.body, ...(text.ok ? {} : { tone: 'error' as const }) });
  };
  return (
    <Button variant="secondary" class="small account-reset" busy={busy} disabled={!account.enabled}
      title={account.enabled ? resetExpiryText(nextCredit(resets, Date.now())) : 'Turn this plan on to use it'} onClick={() => void use()}>{resetButtonLabel(resets)}</Button>
  );
}

/** The models a connection lists (the catalog's), by name. */
export function modelsOf(account: Pick<Account, 'id'>, list: readonly ModelInfo[]): ModelInfo[] {
  return list.filter((model) => model.accounts.includes(account.id)).sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
}

/** The hint line: what the account is and why it waits, with its provider's name where the label does not say it. */
function hintOf(account: Account, title: string, repair: string | undefined, count: number, where: string): string {
  const cli = account.auth === 'cli';
  const providerName = serviceOfAccount(account)?.name ?? PROVIDER_NAMES[account.provider] ?? account.provider;
  const now = Date.now();
  const reset = quotaResetAt(account.limits, now);
  return [
    title.toLocaleLowerCase().includes(providerName.toLocaleLowerCase()) ? undefined : providerName,
    repair, account.baseUrl && !cli ? account.baseUrl : undefined,
    account.auth === 'env' && !repair ? `Key from ${account.envVar}` : undefined, account.detected ? `found on ${where}` : undefined,
    account.state === 'cooling' && account.coolingUntil && account.coolingUntil > (reset ?? now) ? `Available again ${resetClock(account.coolingUntil, now)}` : undefined,
    count ? `${count} model${count === 1 ? '' : 's'}` : undefined,
  ].filter(Boolean).join(' · ');
}

/** Whether a plan of this provider can go to the company's other people, and there are some (devices/sync/plan-peers.ts personPlan). */
export const canShare = (provider: ProviderId): boolean => isPlanProvider(provider) && colleagues().length > 0;

/**
 * `siblings`: the same provider's accounts in the router's order (providers.ts groupAccounts; Move up / down swaps the
 * priority with the neighbour – it decides among plans whose week resets at the same time and among keys); `running`: the
 * turns this account carries now ("Running now · 2 turns"); `onAddKey`: a plan login's "+ API key" (ModelSetup opens its one form under the row);
 * `download`: on a phone, a plan whose program is not there yet – "Install" asks with the size and fetches it, then `onInstalled`.
 * `place`: whose plan or key this is (plan-place.ts); while that is away the row only says which one it is.
 */
export function AccountRow(props: { account: Account; place?: PlanPlace; siblings: readonly Account[]; running?: number; planNames?: boolean; onAddKey?: () => void; download?: CliDownload; onInstalled?: () => void }) {
  const { account, siblings, place = ON_THIS_PC } = props;
  const [busy, run] = useBusy();
  const notRunning = account.enabled && account.state === 'unreachable'; // 09.12.2026: its server does not answer – no model of it looks usable
  const listed = notRunning ? [] : modelsOf(account, models.value);
  const update = (patch: { enabled?: boolean; credits?: boolean; extraUsage?: boolean; reservePercent?: number; thisPcOnly?: boolean; ceos?: boolean }) => void run(() => rpc.call('accounts.update', { id: account.id, ...patch }));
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
  const remove = async () => {
    if (await confirmRemove(account)) await run(() => rpc.call('accounts.remove', { id: account.id, ...(account.auth === 'cli' ? { everywhere: true } : {}) }));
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
  const getting = props.download ? installingText(cliInstalls.value[account.provider]) : undefined;
  const install = (size: CliDownload) => void run(async () => { if (await getCli(account.provider as PhoneCli, size)) props.onInstalled?.(); }, 'Could not install it');
  const signIn = cli && SIGN_IN[account.provider] !== undefined;
  // 2.1.118: the other plans have bars once their CLI said something (one too old for it, or a plan without a share, never does)
  const plan = cli && (isPlanProvider(account.provider) || (readsUsage(account.provider) && limitSlots(account.limits, Date.now()).some((slot) => slot.left !== undefined)));
  const newKey = keyHint(account); // 24.4.82: its own line and button
  const repair = (account.state === 'needs_login' || account.state === 'key_refused') && !signIn && !newKey ? repairText(account) : undefined;
  const title = props.planNames && account.auth === 'cli' ? planTitle(account.provider, account.label) ?? account.label : account.label;
  const hint = hintOf(account, title, repair, listed.length, place.where);
  const signedIn = account.state !== 'needs_login'; // a signed-out plan row shows its sign-in line, nothing about quota or paid extra
  const extra = signedIn ? extraUsageView(account) : undefined; // a plan login: the switch for the provider's extra usage, or why it has none
  const reserve = signedIn && canReserve(account); // a share of its week kept for the person (29.12.2026)
  const credits = creditsPossible(account); // an Anthropic/OpenAI key: no sign-in, no reset in its slot
  const reset = cli && signedIn ? planReset(account.provider, account.limits) : undefined; // keys and local servers are no plan
  // the runtime takes a person's switching on as their yes to this key (rpc/handlers/providers.ts accounts.update)
  const waits = !newKey && settings.value?.routing.allowPaidFallback === false && keyWaits(account) && (HEARING_ONLY_PROVIDERS.includes(account.provider) || listed.some((model) => !model.functions?.length));
  const menu = (): MenuSection[] => {
    const order: MenuItem[] = [];
    if (siblings.length > 1) order.push({ label: 'Move up', disabled: index <= 0, onSelect: () => move(-1) }, { label: 'Move down', disabled: index >= siblings.length - 1, onSelect: () => move(1) });
    const actions: MenuItem[] = [{ label: 'Rename', onSelect: () => void rename() }];
    if (signIn) actions.push({ label: 'Sign in', onSelect: () => void startLogin(account.id) });
    if (cli && SIGN_OUT.has(account.provider)) actions.push({ label: 'Sign out', disabled: account.state === 'needs_login', onSelect: () => void signOut() });
    const danger: MenuItem[] = [];
    if (account.provider === 'claude' && account.home) danger.push({ label: 'Delete histories', danger: true, onSelect: () => void purge() });
    danger.push({ label: 'Remove', danger: true, onSelect: () => void remove() });
    return [{ items: order }, { items: actions }, { items: danger }];
  };
  const now = Date.now();
  const stateClass = !account.enabled ? (account.hold ? 'error' : 'disabled') : isUsableState(account) && (quotaResetAt(account.limits, now) ?? reserveUntil(account, now)) !== undefined ? 'cooling' : account.state;
  const running = runningLabel(props.running);
  const billing = billingHint(account);
  const refused = rowRefusal(account, signInFailures.value, planFlow.value.view); // the card says it once when it holds the same line
  const failing = notRunning ? unreachableHint(serviceOfAccount(account)?.name ?? PROVIDER_NAMES[account.provider] ?? account.label, place.where)
    : account.enabled && account.state === 'error' ? account.checkMessage : newKey; // why its check fails on this PC
  const tier = cli ? planLabel(account.plan) : undefined;
  const share = cli && canShare(account.provider) ? planUsers(account) : undefined;
  // A blank sign-in can still become any login. Off and back on changes needs_login to disabled, then unknown.
  const pending = share?.value === 'me' && !account.email?.trim() && account.state !== 'ok' && account.state !== 'cooling';
  const icon = cli ? <EngineIcon provider={account.provider} size={16} /> : <Icon name={account.auth === 'api_key' || account.auth === 'env' ? 'key' : 'plugs'} size={16} />;
  // its last state, limits and switches are that PC's: from here none of them can be read or changed now
  if (place.away) return <Row class={`account-row provider-${account.provider}`} label={<>{icon}<span>{title}</span>{tier && <span class="account-tier"> {tier}</span>}</>} hint={account.email && <div class="account-login">{account.email}</div>} />;
  return (
    <Row
      class={`account-row provider-${account.provider}${plan ? ' plan' : ''}${running ? ' running' : ''}`} menu={menu}
      label={<>{icon}<span>{title}</span>{tier && <span class="account-tier"> {tier}</span>} {running ? <span class="state-chip running">{running}</span> : <span class={`state-chip ${stateClass}`}>{stateLabel(account, now)}</span>}</>}
      hint={<>
        {account.email && <div class="account-login">{account.email}</div>}
        {signIn && account.enabled && account.state === 'needs_login' && account.email && !props.download && <div class="account-paid">{signedOutHint(place)}</div>}
        {hint && <div class="account-hint" title={hint}>{hint}</div>}
        {billing && <div class="account-billing-hint">{billing}</div>}
        {refused && <div class="account-billing-hint account-refused">{refused}</div>}
        {getting ? <div class="account-billing-hint">{getting}</div> : failing && <div class="account-billing-hint account-failing">{failing}</div>}
        {!plan && dailyLines(account.limits, now).map((line) => <div key={line} class={`account-credits-hint account-quota ${planInk(account.provider)}`}>{line}</div>)}
        {plan && signedIn && <LimitBars account={account} />}
        {extra?.possible && account.extraUsage === true && <div class="account-paid">Paid extra usage on</div>}
        {reserve && account.reservePercent ? <div class="account-paid">{account.reservePercent}% kept in reserve</div> : null}
        {reset?.kind === 'none' && <div class="account-reset-line">{NO_RESET}</div>}
        {reset?.kind === 'link' && <div class="account-reset-line"><a href={reset.url} target="_blank" rel="noreferrer">{reset.label}</a> · {reset.note}</div>}
        {share && (
          <div class="account-share" title={pending ? 'Sign in before sharing this plan.' : share.title}>
            <span>Who uses it</span>
            <Segmented label={`Who uses ${account.label}`} value={share.value} options={share.options} disabled={busy || pending} onChange={(who) => update(usersPatch(who))} />
          </div>
        )}
        {(listed.length > 0 || extra?.possible || reserve) && (
          <details class="account-details">
            <summary>Details</summary>
            {listed.length > 0 && <div class="account-models">{listed.map((model) => shortModelName(model.name) || model.model).join(' · ')}</div>}
            {reserve && <PlanReserve account={account} onSave={(reservePercent) => update({ reservePercent })} />}
            {extra?.possible && (
              <div class="account-extra">
                <label class="account-switch" title={extra.hint}>
                  <Toggle label={extra.label} checked={account.extraUsage === true} disabled={busy} onChange={(extraUsage) => update({ extraUsage })} />
                  <span>{extra.label}</span>
                </label>
                {account.extraUsage === true && <div class="account-extra-hint">{extra.hint}</div>}
              </div>
            )}
          </details>
        )}
      </>}
    >
      {props.onAddKey && <Button variant="ghost" class="small account-add-key" disabled={busy} onClick={props.onAddKey}>+ API key</Button>}
      {waits && <Button variant="secondary" class="small account-add-key account-key-yes" title="Agents may work on this key when no plan can. It is billed per use." disabled={busy} onClick={() => update({ enabled: true })}>Let agents use it</Button>}
      <span class="account-slot">
        {!account.enabled ? (reset?.kind === 'banked' ? <ResetButton account={account} /> : null) // shown switched off too, disabled
          : props.download ? <ActionButton class="account-install" label="Install" busy={busy || Boolean(getting)} onClick={() => install(props.download!)} />
          : signIn && needsSignIn(account)
          ? <ActionButton class="account-sign-in" label="Sign in" disabled={busy} onClick={() => void startLogin(account.id)} />
          : newKey ? <ActionButton class="account-replace-key" label="Replace key" disabled={busy} onClick={() => void replaceKey(account)} />
          : reset?.kind === 'banked' ? <ResetButton account={account} />
          : credits ? (
            <label class="account-credits" title={CREDITS_HINT}>
              <span>Plan credits</span>
              <Toggle label="Plan credits" checked={account.credits === true} disabled={busy} onChange={(credits) => update({ credits })} />
            </label>
          ) : null}
      </span>
      <label class="account-power" title={account.enabled ? 'On in this company' : 'Off in this company'}>
        <Toggle label={`Use ${account.label} in this company`} checked={account.enabled} disabled={busy} onChange={(enabled) => update({ enabled })} />
      </label>
      <button type="button" class="button ghost small account-more" aria-label={`More for ${account.label}`} aria-haspopup="menu" title="More"
        onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); openContextMenu(box.left, box.bottom, menu(), event.currentTarget); }}>…</button>
    </Row>
  );
}
