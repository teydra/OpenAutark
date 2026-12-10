// The model setup – the first run's AI card and Settings › Models show the same: the plans on this PC (Claude Code,
// Codex and Google Antigravity always, Kimi Code / Gemini CLI / Copilot CLI when found) with their state – a connected one as its account
// row (AccountRow.tsx, with its models); a plan login this PC found (or another company on it made) that is no account here
// as a "Found: … – use in this company?" row with Use / Not here (17.11.2026: used and shared only after Use) –, `children` (Settings: the other connections), the provider key variables set on
// this PC not in use yet (Use), one fixed row of five buttons –
// Claude plan, Codex plan, Google plan (plan-actions.tsx: add an account and sign in, install if needed), API key and Local server (both open
// the one connection form inline under it, account-forms.tsx) – with the sign-in link cell and one status line for the
// plan flow, and the sheet of a sign-in started from the phone (SignInSheet.tsx). Settings shows the use rows under it
// (ModelUses.tsx).
// 07.12.2026: a login's e-mail address shows whole, on a found row, in its "Use" question and on the account row.
// #28 (Autark-Plus): Settings (`everyPlan`) lists Grok Build and Kimi Code also while they are missing; with no button
// below, their row installs the CLI and starts its sign-in (accounts.add). The first run's card lists them only when found.
// 08.12.2026: the first run's card (`connections`) lists what was added with a key or a server address too, each with
// its state or why it does not answer (ConnectionRow.tsx); Settings shows those as its own rows (`children`).
// 09.12.2026 (Sara's student run): on the first run's card (`connections`) a plan row is titled as its button – "ChatGPT plan", not
// "Codex" – with the program's name as the grey hint (providers.ts planTitle); Settings keeps the program's name.
// 10.12.2026 (Sara's older-user run): the first run lists each plan once. A plan row there has its own Sign in (the plan
// button's flow) and the buttons below are API key and Local server only. Settings keeps the plan buttons: there they add
// another account to a plan that already has one.
// Owns: this layout and its PC scan (accounts.detect, again after a plan flow). Never: a flow's steps (plan-setup.ts).

import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { envKeyProvider, PROVIDER_NAMES, type DetectionReport, type FoundLogin } from '../../shared/model/providers.ts';
import { choose } from '../lib/dialog.tsx';
import { rpc } from '../lib/rpc.ts';
import { accounts, loadModels, settings } from '../lib/store.ts';
import { pushToast } from '../lib/toasts.ts';
import { Button } from '../lib/ui.tsx';
import { PlanAgain, PlanButtons, PlanSignIn, reopenPlan, signInPlan, usePlanRescan } from '../onboarding/plan-actions.tsx';
import { planFlow } from '../onboarding/plan-status.ts';
import { PLAN_PROVIDERS, type PlanProvider } from '../onboarding/plan-setup.ts';
import { SignInLink } from '../onboarding/sign-in-link.tsx';
import { signInStarted } from './account-actions.ts';
import { ConnectionForm } from './account-forms.tsx';
import { AccountRow } from './AccountRow.tsx';
import { useAccountsRunning } from './accounts-running.ts';
import type { FormStart } from './connection-check.ts';
import { ConnectionRow } from './ConnectionRow.tsx';
import { ActionButton, Row, useBusy } from './controls.tsx';
import { SignInSheet } from './SignInSheet.tsx';
import { cliRowView, groupAccounts, needsSignIn, PC_CLIS, planTitle, providerGroup, stateLabel } from './providers.ts';
import { foundText } from './extra-usage.ts';

type Cli = DetectionReport['clis'][number];

/** The plans with a button; the others are listed only when found (Settings: those of ROW_INSTALLS always). */
const WITH_BUTTON: ReadonlySet<string> = new Set<string>(PLAN_PROVIDERS);

/** The plans without a button that Autark installs from their row, and what a person needs to have for them. */
const ROW_INSTALLS: ReadonlyMap<string, string> = new Map([['grok-cli', 'for SuperGrok or X Premium+'], ['kimi-cli', 'for a Kimi membership']]);

/**
 * A plan CLI without a connected account: its state and its one action. On the first run's card (`planNames`) a plan has
 * this row only, so its Sign in is here (install if needed, then sign in) and a missing program is not called
 * "Not installed"; Settings has the plan buttons below for that.
 */
function CliRow(props: { cli: Cli; scanned: boolean; onChanged: () => void; planNames?: boolean }) {
  const [busy, run] = useBusy();
  const view = cliRowView(props.cli, accounts.value);
  const provider = props.cli.provider;
  const covered = WITH_BUTTON.has(provider) && view.action === 'install';
  const title = props.planNames ? planTitle(provider) : undefined;
  const plan = title ? provider as PlanProvider : undefined;
  const { running, view: flow } = planFlow.value;
  const signing = plan !== undefined && running === plan;
  const own = !plan || view.action === 'add-again' || view.action === 'check'; // else the plan row's action is PlanSignIn
  const action = props.scanned && !covered && own ? view.action : undefined;
  const add = (detected: boolean) => void run(async () => {
    const added = await rpc.call('accounts.add', { provider, ...(detected ? { detected: true } : {}) });
    if (needsSignIn(added)) signInStarted(added.id, added.provider, added);
    else pushToast({ title: `${view.name}: ${stateLabel(added)}` });
  });
  const need = action === 'install' ? ROW_INSTALLS.get(provider) : undefined;
  const extra = need ? (busy ? 'installing…' : need) : undefined;
  const engine = title ? PROVIDER_NAMES[provider] : undefined; // 09.12.2026: the row says "ChatGPT plan"; the program (Codex) is the grey hint
  const state = signing ? (flow?.step === 'install' ? 'installing…' : 'signing in…')
    : plan && !props.cli.path ? undefined : extra ? `${view.hint} · ${extra}` : view.hint;
  const hint = !props.scanned ? 'Looking…' : [engine, state].filter(Boolean).join(' · ');
  return (
    <Row class="cli-row" label={title ?? view.name} hint={hint} reserve>
      <span class={plan ? 'found-actions' : 'account-slot'}>
        {need && <ActionButton label="Install" busy={busy} onClick={() => add(false)} />}
        {(action === 'sign-in' || action === 'add') && <ActionButton label="Sign in" busy={busy} onClick={() => action === 'sign-in' && WITH_BUTTON.has(provider) ? signInPlan(provider as PlanProvider) : add(false)} />}
        {action === 'add-again' && <ActionButton label="Add again" busy={busy} onClick={() => add(true)} />}
        {action === 'check' && <ActionButton label="Check again" busy={busy} onClick={props.onChanged} />}
        {plan && <PlanSignIn provider={plan} disabled={!props.scanned && !signing} />}
      </span>
    </Row>
  );
}

/**
 * A plan login on offer (accounts.detect → found): no account yet – nothing uses it and no PC of the company gets it –
 * until Use; Not here keeps it out of this company (it stays on the PC). A declined one of another company can still be used.
 */
function FoundRow(props: { found: FoundLogin; cli: Cli | undefined; onChanged: () => void; signIn?: PlanProvider }) {
  const { found } = props;
  const [busy, run] = useBusy();
  const text = foundText(found, props.cli);
  const name = PROVIDER_NAMES[found.provider] ?? found.provider;
  const from = found.where === 'this-pc' ? 'It is signed in on this PC.'
    : found.declined ? 'The sign‑in is on this PC.' : 'Another company on this PC made this sign‑in.';
  // 17.11.2026 (Konrad #109): "Use" asks where the login goes; only "On all PCs of this company" syncs it.
  // 0.3.20 (Konrad #830, 24.11.2026): they are the person's own PCs \u2013 "On all PCs of this company" is the preselected answer.
  const use = async () => {
    const where = await choose({
      title: `Use ${name} in this company?`,
      body: `${found.email ? `Login: ${found.email}. ` : ''}${from} Where should it be used?`,
      choices: [
        { value: 'company', label: 'On all PCs of this company', hint: 'The account and its sign\u2011in go to every PC of this company' },
        { value: 'pc', label: 'Only on this PC', hint: 'The company\'s other PCs get neither the account nor the sign\u2011in' },
      ],
      value: 'company', confirmLabel: 'Use',
    });
    if (where === null) return;
    await run(async () => {
      const added = await rpc.call('accounts.useFound', { key: found.key, thisPcOnly: where === 'pc' });
      accounts.value = await rpc.call('accounts.list');
      props.onChanged();
      pushToast({ title: `${name}: ${stateLabel(added)}`, body: where === 'pc' ? 'Used on this PC only.' : 'Used on all PCs of this company.' });
    });
  };
  const decline = () => void run(async () => {
    await rpc.call('accounts.declineFound', { key: found.key });
    props.onChanged();
    pushToast({ title: `${name} not used here`, body: 'Still signed in on this PC.' });
  });
  return (
    <Row class={`found-row${found.declined ? ' declined' : ''}`} label={text.label} hint={text.hint}>
      <span class="found-actions">
        <ActionButton variant={found.declined ? 'secondary' : 'primary'} label="Use" busy={busy} onClick={() => void use()} />
        {!found.declined && <ActionButton label="Not here" disabled={busy} onClick={decline} />}
        {props.signIn && <PlanSignIn provider={props.signIn} />}
      </span>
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

export function ModelSetup(props: { children?: ComponentChildren; everyPlan?: boolean; connections?: boolean }) {
  const [report, setReport] = useState<DetectionReport | null>(null);
  const [scanned, setScanned] = useState(false);
  const [form, setForm] = useState<'api' | 'local' | null>(null);
  const [again, setAgain] = useState<FormStart | null>(null);
  const scan = async (force = false) => {
    try {
      setReport(await rpc.call('accounts.detect', force ? { force: true } : undefined));
      accounts.value = await rpc.call('accounts.list'); // the local servers the scan adopted (a plan login is only offered: `found`)
      void loadModels(force);
    } catch { /* the rows still show; the buttons say what is missing */ } finally { setScanned(true); }
  };
  // A dismissal or deliberate re-enable on another PC also refreshes an already-open Models view; so does an account that
  // came or went (07.12.2026: a removed login then stands there as "Not used here").
  const declined = JSON.stringify(settings.value?.preferences.declinedLogins ?? []);
  const rows = accounts.value.map((account) => account.id).sort().join();
  useEffect(() => { void scan(); }, [declined, rows]);
  usePlanRescan(() => void scan(true), () => report);
  const toggle = (next: 'api' | 'local') => { setAgain(null); setForm(form === next ? null : next); };
  const enterAgain = (start: FormStart) => { setAgain(start); setForm(start.kind); };
  const view = planFlow.value.view;
  const server = report?.localServers.find((found) => !accounts.value.some((account) => account.baseUrl === found.baseUrl));
  const running = useAccountsRunning();
  return (
    <>
      {PC_CLIS.flatMap((provider) => {
        const list = groupAccounts(accounts.value.filter((account) => account.provider === provider && account.auth === 'cli'))[0]?.accounts ?? [];
        const cli = report?.clis.find((entry) => entry.provider === provider);
        const found = (report?.found ?? []).filter((entry) => entry.provider === provider);
        // The first run with every offer declined: the plan still needs its Sign in (another login), on the first of those rows.
        const signIn = props.connections && !list.length && WITH_BUTTON.has(provider) && found.every((entry) => entry.declined) ? provider as PlanProvider : undefined;
        const offers = found.map((entry, index) => <FoundRow key={entry.key} found={entry} cli={cli} signIn={index === 0 ? signIn : undefined} onChanged={() => void scan()} />);
        if (list.length) return [...list.map((account) => <AccountRow key={account.id} account={account} siblings={list} running={running[account.id]} planNames={props.connections} />), ...offers];
        if (offers.length) return offers; // the offer says what the plan row would: signed in on this PC, not used here yet
        return WITH_BUTTON.has(provider) || cli?.path || (props.everyPlan && ROW_INSTALLS.has(provider)) ?[<CliRow key={provider} cli={cli ?? { provider }} scanned={scanned} onChanged={() => void scan(true)} planNames={props.connections} />] : [];
      })}
      {props.children}
      {props.connections && accounts.value.filter((account) => account.auth !== 'cli' && providerGroup(account.provider) !== 'plans')
        .map((account) => <ConnectionRow key={account.id} account={account} onAgain={enterAgain} />)}
      {report?.envKeys.map((name) => <EnvKeyRow key={name} name={name} />)}
      <div class="model-setup-buttons">
        {!props.connections && <PlanButtons report={() => report} />}
        <Button variant="secondary" class="small" aria-pressed={form === 'api'} onClick={() => toggle('api')}>API key</Button>
        <Button variant="secondary" class="small" aria-pressed={form === 'local'} onClick={() => toggle('local')}>Local server</Button>
        <SignInLink url={view?.url} onOpen={reopenPlan} />
      </div>
      <p class={`model-setup-status${view?.tone ? ` ${view.tone}` : ''}`} role="status" title={view?.text}>{view?.text ?? ''}</p>
      <PlanAgain />
      {form && <ConnectionForm key={`${form} ${again?.service ?? ''}`} kind={form} onDone={() => { setAgain(null); setForm(null); }}
        {...(again ? { again } : form === 'local' && server ? { found: server } : {})} />}
      <SignInSheet />
    </>
  );
}
