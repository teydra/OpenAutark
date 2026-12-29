// Texts of the account row's two 17.11.2026 additions (Konrad task_bgykyzcx), pure so a unit test holds them: a plan's
// "When the plan is empty: use extra usage" switch (Account.extraUsage – the provider's Claude "usage credits" / ChatGPT "credits",
// billed by the provider; shared/model/charge.ts extraUsageOf says where there is none) and the offer for a plan login this PC
// found ("Found: Codex (…) – use in this company?", DetectionReport.found) – with its whole e-mail address (07.12.2026): the person
// says "Use" to that login, so they must see which one it is.
// Owns: these words and which row shows what. Never: I/O, a price or a balance (no provider offers one to read).

import { extraUsageOf } from '../../shared/model/charge.ts';
import { PROVIDER_NAMES, type Account, type DetectionReport, type FoundLogin } from '../../shared/model/providers.ts';

export interface ExtraUsageView {
  /** The switch's name beside it. */
  label: string;
  /** The line under it: the cost and where to enable it at the provider – or, where there is none, why not. */
  hint: string;
  /** False: the switch stays off and says why in `hint`. */
  possible: boolean;
}

const LABELS: Partial<Record<Account['provider'], string>> = {
  claude: 'When the plan runs out: continue with paid extra usage',
  codex: 'When the plan runs out: continue with ChatGPT credits',
};

/** What a plan login's extra-usage switch shows; undefined for a row without one (an API key, a local server). */
export function extraUsageView(account: Pick<Account, 'auth' | 'provider' | 'plan' | 'extraUsage'>): ExtraUsageView | undefined {
  if (account.auth !== 'cli') return undefined;
  const label = LABELS[account.provider] ?? 'When the plan runs out: continue with paid extra usage';
  const can = extraUsageOf(account);
  if (!can.ok) return { label, hint: can.why, possible: false };
  const on = account.extraUsage === true;
  if (account.provider === 'claude') {
    return { label, possible: true, hint: on
      ? 'On: costs money once the plan is used up, billed by Claude at API rates'
      : 'Billed by Claude at API rates; enable it at claude.ai › Settings › Usage too' };
  }
  return { label, possible: true, hint: on
    ? 'On: costs money once the plan is used up, billed by OpenAI from your ChatGPT credits'
    : 'Uses ChatGPT credits you buy under Codex Settings › Usage › Credits' };
}

type Cli = DetectionReport['clis'][number];

/** One offered plan login: the row's name and its one quiet line. */
export function foundText(found: FoundLogin, cli?: Pick<Cli, 'method'>, canShare = false, where = 'this PC'): { label: string; hint: string } {
  const name = PROVIDER_NAMES[found.provider] ?? found.provider;
  const account = found.email ?? (found.where === 'this-pc' ? cli?.method : undefined);
  const device = found.device ?? 'another PC';
  const source = found.where === 'other-device' ? `${found.cli ? 'CLI' : found.company ?? 'Autark'} on ${device}`
    : found.where === 'this-pc' ? `CLI on ${where}` : found.company ?? 'Autark on this PC';
  const now = found.providerSignIn
    ? ['My ID', device, 'Sign in here with the same account.' + (canShare ? ' To share it, choose “Everyone” under My plans.' : '')]
    : [source, ...(found.off ? [`Off: turn ${device} on to use it`] : [])];
  if (found.declined) now.push('Not used here');
  return {
    label: account ? name + ' · ' + account : name,
    hint: now.join(' · '),
  };
}
