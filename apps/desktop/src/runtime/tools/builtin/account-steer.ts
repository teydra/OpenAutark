// accounts.update (06.12.2026, owner: "It would be cool if the AI could set which account is used"): an agent sees the
// model accounts in the order routing takes them (shared/model/account-order.ts – the same order Settings › Models
// shows), with what runs on each now, and pauses, resumes or prefers one (AccountService.update: priority, enabled).
// Priority decides among plans whose week resets at the same time and among keys; the plan whose week resets first
// always goes first (its quota would be lost), so the answer shows the order after the change.
// Category 'account', gate 'accounts' like accounts.sign_in. 06.12.2026: a plan switched off for a payment problem says so.
// 10.12.2026 (feedback 14D14A2D: a customer's plan on a PC with two companies): the switch is this company's own – each company
// on a PC has its own account rows (its own database); only the plan's login folder is shared. Pausing here leaves every other
// company's switch for the same login as it is, so a login meant for one company is switched off in the others. Tool text and
// answer say so, since an agent read it as global.
// Owns: the order text and the patch it sends. Never: reads or changes credentials, sign-ins, extra usage or credits.

import type { Account } from '../../../shared/model/providers.ts';
import { accountOrder, blockedUntil, headroom, weeklyReset } from '../../../shared/model/account-order.ts';
import { hasPools, POOLS } from '../../../shared/model/plan-quota.ts';
import { RESERVE_MARGIN, RESERVE_MAX, reserveOf } from '../../../shared/model/plan-reserve.ts';
import type { ToolContext, ToolDef } from '../types.ts';
import { failure, text } from '../types.ts';
import { defineTool } from './util.ts';
import { cleanLabel } from '../../context/setup-facts.ts';
import { billingHoldText, holdOf } from '../../accounts/plan-hold.ts';

type SteerArgs = { account?: string; priority?: number; enabled?: boolean; reservePercent?: number };

const label = (account: Account) => cleanLabel(account.label, account.email);

/** "in 40 min", "in 7 h", "in 3 days". */
export function inWords(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `in ${hours} h` : `in ${Math.round(hours / 24)} days`;
}

/** One line per provider, its accounts in the router's order: id, state, what is left, when the week resets, what runs now. */
export function orderText(accounts: readonly Account[], running: Record<string, number>, now: number): string {
  const providers = [...new Set(accounts.map((account) => account.provider))];
  return providers.map((provider) => {
    const rows = accountOrder(accounts.filter((account) => account.provider === provider), now).map((account, index) => {
      const share = (model?: string): string | undefined => {
        const left = headroom(account, now, model);
        return left === undefined ? undefined : `${Math.round(left)} % left`;
      };
      const shares = hasPools(account.limits) ? POOLS.map(([name, model]) => `${name} ${share(model) ?? 'unknown'}`) : [share()];
      const reset = weeklyReset(account, now);
      const blocked = blockedUntil(account, now);
      const parts = [
        !account.enabled ? (account.hold ? billingHoldText(account, now) : 'switched off') : blocked !== undefined ? `${holdOf(account, now)?.reserve ? 'at its reserve' : 'waits'}, free again ${inWords(blocked - now)}` : account.state === 'error' && account.checkMessage ? `error: ${account.checkMessage}` : account.state,
        ...shares,
        reserveOf(account) === undefined ? undefined : `keeps ${account.reservePercent} % for the person (agents stop at ${reserveOf(account)} % left)`, // 29.12.2026
        Number.isFinite(reset) ? `week resets ${inWords(reset - now)}` : undefined,
        running[account.id] ? `running now · ${running[account.id]} turn${running[account.id] === 1 ? '' : 's'}` : undefined,
        `priority ${account.priority}`,
      ].filter(Boolean);
      return `${index + 1}. ${label(account)} (${account.id}) – ${parts.join(', ')}`;
    });
    return `${provider}: ${rows.join('; ')}`;
  }).join('\n');
}

const running = (ctx: ToolContext) => { try { return ctx.services.dispatcher.accountsInUse?.() ?? {}; } catch { return {}; } };

const steer = defineTool<SteerArgs>({
  name: 'accounts.update',
  oldFields: { accountId: 'account' },
  description: 'Pauses, resumes or prefers one of the model accounts in this company, or keeps a share of a plan\'s week for the person. Without account it shows them in the order routing uses, with what runs on each now. All of it holds in this company only: other companies on this PC keep their own for the same login, so a login meant for one company is paused in the others. Sign-ins and keys stay untouched.',
  inputSchema: {
    type: 'object',
    properties: {
      account: { type: 'string', minLength: 1, maxLength: 80, description: 'Without it: only the order.' },
      priority: { type: 'integer', minimum: -10000, maximum: 10000, description: 'Lower runs first, among plans whose week resets at the same time.' },
      enabled: { type: 'boolean', description: 'false pauses it in this company until it is switched on again.' },
      reservePercent: { type: 'integer', minimum: 0, maximum: RESERVE_MAX, description: `Percent of the plan's week kept for the person, 0 = none: agents then use other plans. On Codex agents stop ${RESERVE_MARGIN} points earlier, live calls at the number itself; dictation goes on.` },
    },
    additionalProperties: false,
  },
  category: 'account',
  needs: { gate: 'accounts' },
  describe: (args) => ({
    summary: !args.account ? 'Show the order of the model accounts' : args.enabled === false ? `Pause account ${args.account}` : `Change account ${args.account}`,
    resource: 'accounts', reversible: true, external: false,
  }),
  async run(args, ctx) {
    const now = ctx.services.clock.now();
    if (args.account) {
      const account = ctx.services.accounts.get(args.account);
      if (!account) return failure(`No account "${args.account}". The accounts:\n${orderText(ctx.services.accounts.list(), running(ctx), now)}`);
      if (args.priority === undefined && args.enabled === undefined && args.reservePercent === undefined) return failure('Name priority, enabled or reservePercent to change; without account I only show the order.');
      try {
        ctx.services.accounts.update(account.id, { ...(args.priority !== undefined ? { priority: args.priority } : {}), ...(args.enabled !== undefined ? { enabled: args.enabled } : {}), ...(args.reservePercent !== undefined ? { reservePercent: args.reservePercent } : {}) });
      } catch (error) {
        return failure(`${label(account)} could not be changed: ${(error as Error).message.slice(0, 200)}`);
      }
    }
    const order = orderText(ctx.services.accounts.list(), running(ctx), now);
    const scope = args.enabled === false ? ' Paused in this company only; other companies on this PC keep their own switch.' : '';
    return text(args.account ? `Changed.${scope} The order routing uses now:\n${order}` : `The order routing uses (first runs first):\n${order}`);
  },
});

export const accountSteerTools: ToolDef[] = [steer];
