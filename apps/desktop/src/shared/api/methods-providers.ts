// RPC contract part: providers and routing – accounts (detect, add, log in/out, install, Codex
// resets, an endpoint test before adding), usage, the model catalog and policies, and routing previews.
// Handlers: runtime/rpc/handlers/providers.ts, the sign-ins in sign-ins.ts.
// Merged into Methods by module augmentation (split from methods.ts by area, 23.10.).
// Owns: these method and event shapes. Never: behaviour.

import type { UseNow } from '../model/models-uses.ts';
import type { Account, DetectionReport, InstallableCli, ModelInfo, ModelPolicy, PhoneCli, PlanRefusal, ProviderId, RouteDecision, UsageSummary } from '../model/providers.ts';

/** B-044: the answer of a Codex reset redemption (the app server's ConsumeAccountRateLimitResetCreditOutcome). */
export type ResetOutcome = 'reset' | 'nothingToReset' | 'noCredit' | 'alreadyRedeemed';

/**
 * B-051: one tiny real turn on an account ("does it answer?") – ok with the time and the model that answered,
 * else why not in words a person understands (`reason` for the UI's choice of next step).
 */
export type AccountTry =
  | { ok: true; ms: number; model: string }
  | { ok: false; reason: 'missing' | 'signed_out' | 'plan' | 'limit' | 'paid' | 'error'; message: string; why?: PlanRefusal }; // 'paid': no turn ran, it would cost money (paid use is off)

/**
 * B-091: a sign-in started from a device away from the PC (the phone) – `code`: the one-time code the person
 * enters on the sign-in page (Codex, Copilot CLI); `paste`: the page shows a code the person hands back with accounts.loginCode (Claude
 * Code, Google's plans); `confirm` (2.1.110: Kimi Code, Grok Build): confirming on the page is all, it holds the code already;
 * `returns` (2.1.110, only when asked for): confirming is all – the page returns to a loopback address (shared/model/sign-in-return.ts)
 * where the phone app listens, and its answer comes back with accounts.loginReturn.
 */
export interface AwaySignIn { code?: string; paste?: true; confirm?: true; returns?: true }

declare module '../api/methods.ts' {
  interface Methods {
    // ----------------------------------------------------------------- providers & routing
    'accounts.list': { params: void; result: Account[] };
    'accounts.running': { params: void; result: Record<string, number> }; // 06.12.2026: running turns per account id on this PC (Settings › Models "Running now")
    'accounts.detect': { params: { force?: boolean; local?: boolean } | void; result: DetectionReport }; // local: only the local servers again
    'accounts.add': { params: { provider: ProviderId; label?: string; apiKey?: string; baseUrl?: string; envVar?: string; detected?: boolean; planAccountId?: string; returns?: boolean }; result: Account & { signInUrl?: string } & AwaySignIn }; // planAccountId: the plan account a key is shown under (display only); apiKey: typed, or a handle secret://<id> of the catalog (the account then only names that entry); PR5: envVar = key variable name, detected = "Add again"; B-051: signInUrl = the page the CLI's sign-in printed (when it did within a few seconds)
    'accounts.update': { params: { id: string; label?: string; priority?: number; enabled?: boolean; credits?: boolean; extraUsage?: boolean; reservePercent?: number; thisPcOnly?: boolean; ceos?: boolean; apiKey?: string }; result: Account }; // apiKey (24.4.82): a new key (typed, or secret://<id>) for a key connection – same account, checked at once // B-083 credits: the key holds a plan's monthly API credits (used like a plan)
    /** 17.11.2026: "Use" – the offered plan login (DetectionReport.found) becomes an account here, switched on and checked; the person (a window, the phone, a `wf` by hand) – in Trust AI mode an agent too (providers.ts personOnly). */
    'accounts.useFound': { params: { key: string; everyone?: boolean }; result: Account }; // everyone: the others in the company get it too (Account.thisPcOnly off); else it is its user's alone
    /** "Not here" – the offered login is dismissed in this company (it stays on the PC; "Add again" brings it back). The person – in Trust AI mode an agent too. */
    'accounts.declineFound': { params: { key: string }; result: { ok: true } };
    /** 22.12.2026 (2.1.164): the person's word whether a PC in their devices is theirs: "not mine" (DetectionReport.notMine) hears of none of the plans they signed in to here. Never an agent. */
    'accounts.planPc': { params: { device: string; mine: boolean }; result: { ok: true } };
    /** 23.11.2026: "Let the AI set it up" – the personal manager's to-do for a Claude plan's monthly API credits (one open per plan). Only the person. */
    'accounts.login': { params: { id: string; returns?: boolean }; result: { started: boolean; url?: string } & AwaySignIn }; // returns (also add): the asking phone app can take the page's answer itself
    /** B-091: the code the sign-in page showed the person on their phone, handed to the running away sign-in; ok = the account works now. */
    'accounts.loginCode': { params: { id: string; code: string }; result: { ok: boolean } };
    /** 2.1.110: the answer the sign-in page sent the phone's browser back with (its address's query), handed to the CLI that waits for it; ok = signed in. */
    'accounts.loginReturn': { params: { id: string; query: string }; result: { ok: boolean } };
    /** 2.1.110: the sign-in this phone started that still waits for the person – its page after a reload. */
    'accounts.pendingLogin': { params: void; result: ({ id: string; url: string } & AwaySignIn) | null };
    /** 3.1.93: the person closed the sheet: the sign-in ends (`ended`), unless its answer is on the way or someone else takes part. */
    'accounts.cancelLogin': { params: { id: string }; result: { ended: boolean } };
    'accounts.logout': { params: { id: string }; result: { ok: true } };
    'accounts.remove': { params: { id: string; everywhere?: boolean }; result: { ok: true } };
    'accounts.install': { params: { provider: InstallableCli | PhoneCli }; result: { ok: true } };
    /** B-051, owner: one tiny real tool-less turn on this account (first run's "Works – answered in 2 s"). One that costs
     *  money is only checked for free (paid use is off). */
    'accounts.try': { params: { id: string }; result: AccountTry };
    /** B-044 (MODELS-ACCOUNTS), owner: before an API endpoint is saved, lists its model ids and sends one tiny chat message on the model a chat would take
     *  (`answered`); a refusal is the call's error. `allowPaid`: read by an app from before 31.12.2026 only; the test always runs.
     *  The key (typed, or a handle secret://<id>) is used for this call only. */
    'accounts.test': { params: { provider: ProviderId; baseUrl?: string; apiKey?: string; allowPaid?: boolean }; result: { models: string[]; answered?: string } };
    /**
     * B-044 (MODELS-ACCOUNTS), owner, after the person confirmed: redeems one banked Codex rate-limit
     * reset (`creditId`, else the next available one). `outcome` is the Codex app server's answer
     * (account/rateLimitResetCredit/consume); 'alreadyRedeemed' = this attempt went through before.
     */
    'accounts.useReset': { params: { id: string; creditId?: string }; result: { outcome: ResetOutcome } };
    'usage.list': { params: { refresh?: boolean } | void; result: UsageSummary[] };
    'models.list': { params: { refresh?: boolean } | void; result: ModelInfo[] };
    /** 3.4.60: the catalog ids the router could run now, and those only a pay-per-use key could run while paid use is off (runtime routing/pool.ts runnableNow). */
    'models.runnable': { params: void; result: { runs: string[]; paid: string[] } };
    /** Owner: what each model use resolves to right now (MODEL_USES order). */
    'models.uses': { params: void; result: UseNow[] };
    /** One use set to one of its choices (or another model id), as Settings' selects set it; answers models.uses again. */
    'models.setUse': { params: { use: string; value: string }; result: UseNow[] };
    /** `now` (agent scope): the new start model also runs the agent's next turn at once – it reads its whole conversation again on it; else it applies from its next context. */
  'models.setPolicy': { params: { agentId?: string; policy: ModelPolicy; now?: boolean; failed?: string }; result: { ok: true } };
    /** RT5: like a turn, the chat's last done run is the previous choice (a chat's model choice is information for the AI, never a route); `ignorePin`: without a chat the agent's own pin does not answer. It answers for the PC this connection is to, with that PC's accounts and limits – every PC routes with its own, so a turn that runs on another PC can pick another model. */
    'routing.preview': { params: { agentId: string; conversationId?: string; text?: string; mode?: string; ignorePin?: boolean }; result: RouteDecision };
  }
}
