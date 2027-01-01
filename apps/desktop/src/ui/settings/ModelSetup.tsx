// The model setup – the first run's AI card (`connections`) and Settings › Models show the same tree (15.12.2026), top to bottom:
// the plan logins this PC found that are no account here yet (Use – with other people in the company: for me / for everyone – / Not here – 17.11.2026:
// used and shared only after Use), a short list right above the tiles; one grid of nine tiles – the seven plan programs
// (PC_CLIS) plus API key and Local server – driven by one dispatcher (`add`); one status line for the plan flow with its
// sign-in link and Start again, and the one inline connection form (account-forms.tsx). Then "My plans": each plan login
// as an account row (AccountRow.tsx) with the API keys linked to it right under it (settings.json providers[key].planAccountId,
// display only) and its key form there, a found login the person said no to (it can still be used), an add-again /
// check-again line where the scan says so. Last the other keys and servers (Settings: account rows; first run:
// ConnectionRow.tsx with Enter again / Remove) and the provider key variables set on this PC (Use).
// 09.12.2026 (Sara's student run): on the first run a plan is named as the person knows it – "ChatGPT plan", not "Codex".
// On a phone (task 2.1.101, report.phone) only the programs that run there have a tile, and a plan login that came by sync
// gets its program from its row (`download`).
// 28.12.2026: away from the PC's own window the heads name whose plans these are (plan-place.ts); a PC that is away shows its
// last list with nothing to press, and a phone that also runs agents shows its own plan programs under "On this phone".
// 30.12.2026: several tiles can be pressed one after the other; the plans connect in that order (onboarding/plan-queue.ts).
// Owns: this layout, its PC scan (accounts.detect, again after a plan flow; use-server-look.ts looks for local servers meanwhile) and which form is open. Never: a flow's steps (plan-setup.ts).

import { useEffect, useState } from 'preact/hooks';
import { keyFitsPlan, PLAN_KEY_SERVICE } from '../../shared/model/providers-connect.ts';
import { envKeyProvider, isPhoneCli, PROVIDER_NAMES, type Account, type DetectionReport, type FoundLogin, type ProviderId } from '../../shared/model/providers.ts';
import { EngineIcon, Icon } from '../lib/icons.tsx';
import { usePhonePc } from '../lib/phone-pc.ts';
import { rpc } from '../lib/rpc.ts';
import { accounts, loadModels, settings } from '../lib/store.ts';
import { pushToast } from '../lib/toasts.ts';
import { Button, Spinner } from '../lib/ui.tsx';
import { PlanAgain, reopenPlan, signInPlan, usePlanRescan } from '../onboarding/plan-actions.tsx';
import { planFlow, planTileBusy, planTileTurn } from '../onboarding/plan-status.ts';
import { PLAN_PROVIDERS, type PlanProvider } from '../onboarding/plan-setup.ts';
import { SignInLink } from '../onboarding/sign-in-link.tsx';
import { useMyId } from '../shell/my-id/state.ts';
import { signInStarted } from './account-actions.ts';
import { ConnectionForm, type KeyPlan } from './account-forms.tsx';
import { AccountRow, canShare } from './AccountRow.tsx';
import { useAccountsRunning } from './accounts-running.ts';
import type { FormStart } from './connection-check.ts';
import { ConnectionRow } from './ConnectionRow.tsx';
import { ActionButton, Note, Row, useBusy } from './controls.tsx';
import type { FormKind } from './endpoint.ts';
import { foundText } from './extra-usage.ts';
import { awayAsk } from './away-sign-in.ts';
import { getCli, watchCliInstalls } from './phone-clis.ts';
import { PhoneProgramRows } from './PhoneProgramRows.tsx';
import { CLAUDE_HOOKS_NOTICE, detectedView, groupAccounts, needsSignIn, PC_CLIS, planTileConnected, planTitle, providerGroup, runningFirst, stateLabel } from './providers.ts';
import { usePlanPlace } from './use-plan-place.ts';
import { useServerLook } from './use-server-look.ts';

type Cli = DetectionReport['clis'][number];
type Tile = Cli['provider'] | FormKind;
/** The one open form: a key or server, a key under one plan login, or a failed connection entered again. */
type Editor = { kind: FormKind; plan?: KeyPlan; again?: FormStart };

const isPlan = (provider: string): provider is PlanProvider => (PLAN_PROVIDERS as readonly string[]).includes(provider);
const copilotMissing = (where: string) => `Install Copilot CLI on ${where}, then check again.`;

/**
 * A plan login on offer (accounts.detect → found): no account yet – nothing uses it and no PC of the company gets it –
 * until Use or sign-in. Not here keeps it out of this company. A declined one can still be used under My plans.
 */
function FoundRow(props: { found: FoundLogin; cli: Cli | undefined; where: string; add: (provider: 'claude' | 'codex') => void; onChanged: () => void }) {
  const { found } = props;
  const [pending, run] = useBusy();
  const { provider } = found;
  // My ID found the plan, but its login cannot come over. The provider may sign in a different account:
  // use the private tile flow and let the person share the actual account on its row afterwards.
  const signIn = found.providerSignIn && (provider === 'claude' || provider === 'codex') ? () => props.add(provider) : undefined;
  if (found.providerSignIn && !signIn) return null;
  const busy = pending || Boolean(signIn && (planTileBusy(planFlow.value, provider) || planTileTurn(planFlow.value, provider) === 'next'));
  const choice = canShare(provider);
  const text = foundText(found, props.cli, choice, props.where);
  const name = PROVIDER_NAMES[provider] ?? provider;
  const use = (everyone = false) => void run(async () => {
    await rpc.call('accounts.useFound', { key: found.key, ...(everyone ? { everyone } : {}) });
    accounts.value = await rpc.call('accounts.list');
    props.onChanged();
  });
  const decline = () => void run(async () => {
    await rpc.call('accounts.declineFound', { key: found.key });
    props.onChanged();
  });
  return (
    <Row class={`found-row has-mark${found.declined ? ' declined' : ''}`} hint={text.hint}
      label={<><span class={`found-mark provider-${found.provider}`} aria-hidden="true" data-mark={name.slice(0, 2)} /><span>{text.label}</span></>}>
      <span class="found-actions">
        {signIn
          ? <ActionButton variant={found.declined ? 'secondary' : 'primary'} label={choice ? 'Sign in for me' : 'Sign in'} busy={busy} onClick={signIn} />
          : <ActionButton variant={found.declined ? 'secondary' : 'primary'} label={choice ? 'Use for me' : 'Use'} busy={busy} disabled={found.off} onClick={() => use()} />}
        {!signIn && choice && <ActionButton label="Use for everyone" disabled={busy || found.off} onClick={() => use(true)} />}
        {!found.declined && <ActionButton label="Not here" disabled={busy} onClick={decline} />}
      </span>
    </Row>
  );
}

/** A PC in the person's devices that they said is not theirs (remote/plan-offers.ts): it sees none of their plans until they take it back. */
function NotMyPcRow(props: { device: string; name: string; onChanged: () => void }) {
  const { device, name } = props;
  const [busy, run] = useBusy();
  const mine = () => void run(async () => {
    await rpc.call('accounts.planPc', { device, mine: true });
    props.onChanged();
  });
  return (
    <Row class="found-row" label={`${name} is not your PC`} hint="It does not see the plans you signed in to here">
      <ActionButton label="It's mine" busy={busy} onClick={mine} />
    </Row>
  );
}
/** A provider key variable set on this PC (PR5): Use reads it while the app runs; its value never travels or is stored. */
function EnvKeyRow(props: { name: string }) {
  const { name } = props;
  const [busy, run] = useBusy();
  const provider = envKeyProvider(name);
  if (!provider || provider === 'ollama' || accounts.value.some((account) => account.auth === 'env' && account.envVar === name)) return null;
  const typed = accounts.value.some((account) => account.provider === provider && account.auth !== 'env');
  const use = () => void run(async () => {
    await rpc.call('accounts.add', { provider, envVar: name });
    pushToast({ title: `${PROVIDER_NAMES[provider] ?? provider} connected`, body: `Autark reads the key from ${name} while it runs and never stores it.` });
  });
  return (
    <Row label={PROVIDER_NAMES[provider] ?? provider} hint={`Key in ${name}${typed ? ' · already connected with another key' : ''}`} reserve>
      <span class="account-slot"><ActionButton label="Use" busy={busy} onClick={use} /></span>
    </Row>
  );
}

export function ModelSetup(props: { connections?: boolean }) {
  const [report, setReport] = useState<DetectionReport | null>(null);
  const [scanned, setScanned] = useState(false);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [note, setNote] = useState<string | null>(null);
  /** The other programs being added now: each on its own, side by side. */
  const [pending, setPending] = useState<ReadonlySet<Tile>>(new Set());
  const [, run] = useBusy();
  const place = usePlanPlace(report ? report.phone === true : undefined);
  const phone = usePhonePc();
  const missing = copilotMissing(place.where);
  const scan = async (force = false) => {
    try {
      setReport(await rpc.call('accounts.detect', force ? { force: true } : undefined));
      accounts.value = await rpc.call('accounts.list'); // the local servers the scan adopted and the user's plans a new company starts with (another plan login is only offered: `found`)
      void loadModels(force);
    } catch { /* the rows still show; the tiles say what is missing */ } finally { setScanned(true); }
  };
  // A dismissal or deliberate re-enable on another PC also refreshes an already-open Models view; so does an account that
  // came or went (07.12.2026: a removed login then stands there as "Not used here").
  const declined = JSON.stringify(settings.value?.preferences.declinedLogins ?? []);
  const ids = accounts.value.map((account) => account.id).sort().join();
  // A My ID peer can come or go without changing this company's accounts. Ignore lastSeen and other
  // unrelated news: a normal scan asks for offers again without forcing a fresh CLI check.
  const peers = JSON.stringify((useMyId()?.devices ?? []).filter((device) => !device.here && device.left === undefined)
    .map(({ key, name, online }) => [key, name, online]));
  // the same page can reach another runtime a moment later (the PC, then this phone's own), and a PC that was away comes back
  useEffect(() => { if (!place.away) void scan(); }, [declined, ids, peers, place.away, place.where]);
  useEffect(watchCliInstalls, []); // an install that already runs on the phone shows on its row
  usePlanRescan(() => void scan(true), () => report);
  // a local server started while this page is open; a phone runs none
  useServerLook(report !== null && !report.phone && !place.away, place.where, report, async (next) => {
    setReport(next);
    accounts.value = await rpc.call('accounts.list');
    void loadModels(true);
  });
  const running = useAccountsRunning();
  const cliOf = (provider: string) => report?.clis.find((entry) => entry.provider === provider);
  const tileName = (provider: Cli['provider']) => (props.connections ? planTitle(provider) : undefined) ?? PROVIDER_NAMES[provider] ?? provider;

  /**
   * The plan program's own sign-in (install, another profile – the runtime decides); `detected`: the login it found and the person removed.
   * On a phone a missing program is asked for with its size and fetched first (accounts.add never fetches one there).
   */
  const addCli = (provider: Cli['provider'], detected = false) => {
    setPending((now) => new Set([...now, provider]));
    const { path, download } = cliOf(provider) ?? {};
    void run(async () => {
      if (download && !path && isPhoneCli(provider)) {
        try { if (!(await getCli(provider, download, setNote))) return; } finally { setNote(null); }
      }
      const added = await rpc.call('accounts.add', { provider, ...(detected ? { detected: true } : {}), ...awayAsk() });
      if (needsSignIn(added)) signInStarted(added.id, added.provider, added);
      else pushToast({ title: `${PROVIDER_NAMES[provider] ?? provider}: ${stateLabel(added)}` });
      await scan(true);
    }).finally(() => setPending((now) => new Set([...now].filter((one) => one !== provider))));
  };
  /** The one dispatcher behind the nine tiles. */
  const add = (tile: Tile) => {
    setNote(null);
    if (tile === 'api' || tile === 'local') { setEditor(editor?.kind === tile && !editor.plan && !editor.again ? null : { kind: tile }); return; }
    if (isPlan(tile)) { signInPlan(tile); return; }
    if (tile === 'copilot' && report && !report.phone && !cliOf(tile)?.path) { setNote(missing); return; } // no installer: Autark cannot install it
    addCli(tile);
  };

  const flow = planFlow.value;
  const all = accounts.value;
  const programs = report?.phone ? PC_CLIS.filter(isPhoneCli) : PC_CLIS;
  const plans = PC_CLIS.map((provider) => ({ provider, list: groupAccounts(all.filter((account) => account.provider === provider && account.auth === 'cli'))[0]?.accounts ?? [] }));
  const shown = new Map(plans.flatMap(({ list }) => list.map((account) => [account.id, account] as const)));
  const keys = all.filter((account) => account.auth !== 'cli' && providerGroup(account.provider) !== 'plans');
  // a key stands under its plan only by exact id, when that login shows here and the key fits it; else on its own
  const parentOf = (key: Account) => {
    const parent = shown.get(settings.value?.providers?.[key.id]?.planAccountId ?? '');
    return parent && keyFitsPlan(parent.provider, key) ? parent : undefined;
  };
  const local = (group: { provider: ProviderId }) => Number(providerGroup(group.provider) === 'local');
  const keyGroups = groupAccounts(keys).sort((a, b) => local(a) - local(b)); // keys first, then servers
  const keyRow = (key: Account) => props.connections
    ? <ConnectionRow key={key.id} account={key} onAgain={(again) => setEditor({ kind: again.kind, again })} />
    : <AccountRow key={key.id} account={key} place={place} running={running[key.id]} siblings={keyGroups.find((group) => group.accounts.includes(key))?.accounts ?? [key]} />;
  const server = report?.localServers.find((found) => !all.some((account) => account.baseUrl === found.baseUrl));
  const form = (where: string | undefined) => editor && editor.plan?.accountId === where && (
    <ConnectionForm key={`${editor.kind} ${editor.plan?.accountId ?? ''} ${editor.again?.service ?? ''}`} kind={editor.kind} onDone={() => setEditor(null)}
      {...(editor.plan ? { plan: editor.plan } : editor.again ? { again: editor.again } : editor.kind === 'local' && server ? { found: server } : {})} />
  );
  const tiles: Tile[] = [...programs, 'api', 'local'];
  const status = flow.view?.text ?? note ?? (props.connections && !flow.running && !place.away ? 'You can pick more than one.' : '');

  const found = report?.found ?? [];
  const foundRow = (entry: FoundLogin) => <FoundRow key={entry.key} found={entry} cli={cliOf(entry.provider)} where={place.where} add={add} onChanged={() => void scan()} />;
  // My plans: each plan login with its linked keys, a found login the person said no to (it can still be used later),
  // and the scan's exceptions – a login the person removed (Add again) or a sign-in it could not tell (Check again)
  // 8-L7: the plans that run now stand first – their provider before the others, the running login first within it
  const byUse = runningFirst(plans.map((plan) => ({ ...plan, id: plan.provider })), Object.fromEntries(plans.map((plan) => [plan.provider, plan.list.reduce((sum, account) => sum + (running[account.id] ?? 0), 0)])));
  const myPlans = byUse.flatMap(({ provider, list }) => {
    const cli = cliOf(provider);
    const rows = runningFirst(list, running).flatMap((account) => [
      <AccountRow key={account.id} account={account} place={place} siblings={list} running={running[account.id]} planNames={props.connections}
        {...(cli?.download && !cli.path ? { download: cli.download, onInstalled: () => void scan(true) } : {})}
        onAddKey={() => setEditor({ kind: 'api', plan: { accountId: account.id, login: account.email ?? account.label, ...(PLAN_KEY_SERVICE[provider] ? { service: PLAN_KEY_SERVICE[provider] } : {}) } })} />,
      ...keys.filter((key) => parentOf(key)?.id === account.id).map((key) => <div key={`linked ${key.id}`} class="account-linked">{keyRow(key)}</div>),
      form(account.id),
    ]);
    const offered = found.some((entry) => entry.provider === provider);
    const view = !place.away && !list.length && !offered && scanned && cli ? detectedView(cli) : undefined;
    const detected = view ? (
      <Row key={`detected ${provider}`} class="detected-row" label={view.name} hint={view.hint}>
        <ActionButton label={view.action === 'add-again' ? 'Add again' : 'Check again'} busy={pending.has(provider)}
          onClick={() => view.action === 'add-again' ? addCli(provider, true) : void scan(true)} />
      </Row>
    ) : null;
    return [...rows, detected].filter(Boolean);
  });
  if (!place.away) {
    myPlans.push(...found.filter((entry) => entry.declined).map(foundRow));
    myPlans.push(...(report?.notMine ?? []).map((pc) => <NotMyPcRow key={`not mine ${pc.device}`} {...pc} onChanged={() => void scan()} />));
  }

  const ownKeys = keyGroups.flatMap((group) => runningFirst(group.accounts, running).filter((key) => !parentOf(key)));

  return (
    <>
      {/* Found here or on another PC: plan logins not used here yet, a short list right above the tiles */}
      <div class="model-setup-found">
        {!place.away && found.filter((entry) => !entry.declined).map(foundRow)}
      </div>
      {/* only for somebody who has hooks: not the first thing a new person reads (the first run is `connections`) */}
      {!props.connections && <div id="claude-hooks-notice"><Note>{CLAUDE_HOOKS_NOTICE}</Note></div>}
      <div class="model-setup-tiles" role="group" aria-label="Connect a provider">
        {tiles.map((tile) => {
          const isForm = tile === 'api' || tile === 'local';
          const name = tile === 'api' ? 'API key' : tile === 'local' ? 'Local server' : tileName(tile);
          const working = planTileBusy(flow, tile) || pending.has(tile);
          const turn = planTileTurn(flow, tile);
          const pressed = isForm && editor?.kind === tile && !editor.plan;
          const connected = !isForm && !place.away && planTileConnected(tile, all);
          return (
            <button key={tile} type="button" class={`model-setup-tile tile-${tile}`} aria-busy={working} aria-pressed={isForm ? pressed : undefined}
              aria-describedby={tile === 'claude' && !props.connections ? 'claude-hooks-notice' : undefined} disabled={working || turn === 'next' || place.away} onClick={() => add(tile)}>
              {isForm ? <Icon name={tile === 'api' ? 'key' : 'plugs'} size={20} /> : <EngineIcon provider={tile} size={20} />}
              <span class="model-setup-tile-name">{name}</span>
              {/* always there, its line reserved: a tile that starts working or connects does not grow (nothing below moves) */}
              <span class="model-setup-tile-state">{working ? <Spinner inline size={12} label="Working" /> : turn === 'next' ? 'Next' : turn === 'now' ? 'Start now' : connected ? 'Connected' : ''}</span>
            </button>
          );
        })}
      </div>
      <div class="model-setup-flow">
        <p class={`model-setup-status${flow.view?.tone ? ` ${flow.view.tone}` : ''}`} role="status" title={status}>{status}</p>
        {note === missing && <Button variant="secondary" class="small" onClick={() => { setNote(null); void scan(true); }}>Check again</Button>}
        <SignInLink url={flow.view?.url} onOpen={reopenPlan} />
      </div>
      <PlanAgain />
      {form(undefined)}
      {phone?.here && phone.phase === 'on' && place.there === 'there' && (
        <div class="model-setup-plans" role="group" aria-label="On this phone"><h3 class="model-setup-head">On this phone</h3><PhoneProgramRows state={phone} /></div>
      )}
      {place.note && <p class="model-setup-away" role="status">{place.note}</p>}
      {!place.none && (
        <>
          {myPlans.length > 0 && <div class="model-setup-plans" role="group" aria-label={place.plans}><h3 class="model-setup-head">{place.plans}</h3>{myPlans}</div>}
          {place.keys && !props.connections && ownKeys.length > 0 && <h3 class="model-setup-head">{place.keys}</h3>}
          {ownKeys.map(keyRow)}
          {!place.away && report?.envKeys.map((name) => <EnvKeyRow key={name} name={name} />)}
        </>
      )}
    </>
  );
}
