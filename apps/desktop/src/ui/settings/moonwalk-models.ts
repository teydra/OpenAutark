// Which models Moonwalk may work with and what each costs an hour, and what makes its presses faster on this company's accounts.
// Owns: the wording and the choice between the hints. Never: reads a key, or decides which account a job uses (runtime/moonwalk).
import type { MoonwalkModel } from '../../shared/model/moonwalk.ts';
import { serviceAt } from '../../shared/model/providers-connect.ts';
import type { Account } from '../../shared/model/providers.ts';

/** OpenAI's Ultrafast costs three times the list price until then, six times from that day on. */
const ULTRAFAST_DEARER = Date.UTC(2027, 2, 1);

/** Dollars for an hour in which Moonwalk works without a break. Sonnet is measured; the other two follow from the list prices. */
export function moonwalkHour(model: Exclude<MoonwalkModel, 'auto'>, now: number): string {
  if (model === 'sonnet') return '$1.40';
  if (model === 'astra') return '$5.50';
  return now < ULTRAFAST_DEARER ? '$4' : '$8';
}

const NAMES: ReadonlyArray<{ value: MoonwalkModel; label: string }> = [
  { value: 'auto', label: 'Automatic' }, { value: 'sonnet', label: 'Claude Sonnet 5.6' },
  { value: 'sol', label: 'GPT-6.2 Sol Ultrafast' }, { value: 'astra', label: 'GPT-6.3 Astra' },
];

export function moonwalkModelOptions(now: number): Array<{ value: MoonwalkModel; label: string; hint?: string }> {
  return NAMES.map((one) => one.value === 'auto' ? one : { ...one, hint: `about ${moonwalkHour(one.value, now)} an hour` });
}

export function moonwalkModelHint(model: MoonwalkModel, now: number): string {
  if (model === 'auto') return 'The quickest that costs least with your accounts, at most about $1.65 for an hour of work';
  const price = `About ${moonwalkHour(model, now)} for an hour of work`;
  if (model === 'sol') return `${price} with an OpenAI key. With only a ChatGPT plan it runs at normal speed, within the plan.`;
  return `${price} with an API key. ${model === 'sonnet' ? 'A Claude' : 'A ChatGPT'} plan covers it.`;
}

/** ChatGPT plans that bring API credit every month (OpenAI, "API credits for ChatGPT subscribers"), as Codex names them. */
const CREDIT_PLANS: ReadonlySet<string> = new Set(['prolite', 'pro', 'promax', 'team', 'business', 'self_serve_business_prolite']);
export const API_CREDIT_GUIDE = 'https://developers.openai.com/api/docs/guides/chatgpt-api-credits';

export type MoonwalkFaster = { kind: 'copilot' | 'key' | 'none' } | { kind: 'credit'; account: Account };

/** What picks the presses quickest here: a decision model that is connected, else one the person's own plan already pays for. */
export function moonwalkFaster(accounts: readonly Account[]): MoonwalkFaster {
  const ready = accounts.filter((account) => account.state === 'ok' || account.state === 'cooling');
  if (ready.some((account) => account.provider === 'copilot')) return { kind: 'copilot' };
  if (ready.some((account) => account.provider === 'openai' && (!account.baseUrl || serviceAt(account.baseUrl)?.id === 'openai'))) return { kind: 'key' };
  const account = ready.find((one) => one.provider === 'codex' && one.auth === 'cli' && CREDIT_PLANS.has(one.plan?.trim().toLowerCase() ?? ''));
  return account ? { kind: 'credit', account } : { kind: 'none' };
}

/** What the person's own AI is asked, as text they can still change before they send it. */
export function creditRequest(account: Pick<Account, 'email'>): string {
  const login = account.email ? ` (${account.email})` : '';
  return `Please set up the API credit that comes with my ChatGPT plan${login}, so Moonwalk works faster. `
    + `The guide is ${API_CREDIT_GUIDE}. In my own browser, where I'm signed in: claim the credit at https://platform.openai.com/settings/organization/billing `
    + 'with the same email, check under "Credit grants" that it arrived, make an API key for that organization, and save it in Autark under my ChatGPT plan. '
    + 'Don\'t add a payment method and don\'t turn on auto recharge. If a sign-in or a confirmation needs me, tell me exactly what to click.';
}
