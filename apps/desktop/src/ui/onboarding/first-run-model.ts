// The first-run layer's pure rules (FirstRun.tsx and its cards, tested in test/unit/ui/first-run.test.ts):
// when the layer shows (settings.onboarding.step not 'done', on the owner's window, never in a hidden
// preview), the step order – B-085: the choice card first on a new install (ChoiceCard.tsx: set up my team or
// connect to an existing one; stored step id 'tour' kept, no "Step n of 2"), then two cards: AI (AiCard.tsx, Back to the
// choice) and About you (AboutCard.tsx; 15.12.2026 the saved-passwords card after it is gone – agents import a browser's logins
// themselves when they need them) –, whether any model can answer (the AI card's Continue, the Tasks page's "No AI" notice),
// whether the AI card asks for paid use (a key billed per use),
// the About card's profile write (name, company; its security mode is settings/security-model.ts firstRunSecurity) and
// what the About card preselects (aboutDefaults), where a company started from the profile menu opens (startPreset) and
// that the Connect card (ConnectCard.tsx, "Enter a code") ends the layer once joining sets the step 'done' (the runtime does) and
// which open old-data questions the Welcome card shows (oldDataChoices).
// Owns: these pure checks. Never: reads signals, calls the runtime or renders.

import { accountCharge } from '../../shared/model/charge.ts';
import type { CompanyStart } from '../../shared/model/companies.ts';
import { MEDIA_ONLY_PROVIDERS, type Account, type AccountState, type ModelInfo } from '../../shared/model/providers.ts';
import type { SecurityMode } from '../../shared/model/security-settings.ts';
import { OLD_DATA_ORIGIN } from '../../shared/model/old-profile.ts';
import { securityOf, type OnboardingStep, type Settings } from '../../shared/model/system.ts';
import type { Task } from '../../shared/model/tasks.ts';
import { isChatModel } from '../lib/model-fit.ts';

/** The cards in order ('done' ends the layer; the choice before them is no numbered card). */
export const CARDS = ['ai', 'about'] as const satisfies readonly OnboardingStep[];
/** The choice card's step (B-085; the id is the former feedback-tour step's, so stored settings need no migration). */
export const TOUR_STEP: OnboardingStep = 'tour';
/** The layer's title: the computer's header row and the phone's top row. */
export const FIRST_RUN_TITLE = 'Set up';
/** The heading over the old-data questions on the Welcome card (OldDataChoices.tsx). */
export const OLD_DATA_TITLE = 'Your old Autark data';


/** The layer shows on this window: settings loaded, step not 'done', the owner's window, not a preview page. */
export function firstRunShown(settings: Pick<Settings, 'onboarding'> | null, owner: boolean, preview: boolean): boolean {
  return Boolean(settings) && owner && !preview && settings!.onboarding.step !== 'done';
}

const indexOf = (step: OnboardingStep) => (CARDS as readonly OnboardingStep[]).indexOf(step);

/** The card after `step` ('done' after the last). */
export function nextStep(step: OnboardingStep): OnboardingStep {
  if (step === TOUR_STEP) return CARDS[0];
  const index = indexOf(step);
  return index < 0 || index >= CARDS.length - 1 ? 'done' : CARDS[index + 1];
}

/** The step before `step`: the first card goes back to the choice, the choice stays. */
export function previousStep(step: OnboardingStep): OnboardingStep {
  const index = indexOf(step);
  return index <= 0 ? TOUR_STEP : CARDS[index - 1];
}

/**
 * B-078 / CEO 17.12.2026 (#281): where a company started from the profile menu opens, read once while the choice card
 * (step tour) is up – 'join' opens the Connect card, 'new' ("New company") skips the choice and goes straight into
 * setting up (the AI card, whose Back then has no choice to return to). Any other start or step: nothing.
 */
export function startPreset(start: CompanyStart | undefined, step: OnboardingStep): 'connect' | 'setup' | undefined {
  if (step !== TOUR_STEP) return undefined;
  return start === 'join' ? 'connect' : start === 'new' ? 'setup' : undefined;
}

/**
 * CEO 20.12.2026 ("obwohl ich schon meine Nutzer habe … die Namensgebung bei der Firmenerstellung, alles raus"): this company
 * was made for a user who is already here – started with "New company" (`start` 'new'), or its profile is one another company
 * on this PC uses too. The second holds after a restart mid-setup, when the `--start` flag is gone. A first install: false.
 */
export function madeForKnownUser(companies: readonly { current?: boolean; start?: CompanyStart; profile?: { id: string; name?: string } }[]): boolean {
  const own = companies.find((company) => company.current);
  if (own?.start === 'new') return true;
  return Boolean(own?.profile?.name?.trim()) && companies.some((company) => !company.current && company.profile?.id === own!.profile!.id);
}

/** "Step 2 of 2" ('' for the choice, which is no numbered card). */
export function stepText(step: OnboardingStep): string {
  if (step === TOUR_STEP) return '';
  return `Step ${Math.max(0, indexOf(step)) + 1} of ${CARDS.length}`;
}

/** Account states that may still serve a model (cooling ends, unknown is not checked yet). */
const SERVING: ReadonlySet<AccountState> = new Set(['ok', 'cooling', 'unknown']);

/**
 * True when no model can answer: the model list has no available chat model – or, while the list
 * is empty (not loaded yet, or nothing connected), no enabled model account can serve one.
 */
export function noUsableModel(models: readonly ModelInfo[], accounts: readonly Account[]): boolean {
  if (models.length) return !models.some((model) => model.available && isChatModel(model));
  return !accounts.some((account) => account.enabled && SERVING.has(account.state));
}

/** 3.1.223 (Sara's first setup, 0.3.52: Your Manager answers with gemma3:1b): the line under the About card when the model the Manager would answer with cannot call tools. */
export const noToolsLine = (model: string): string => `${model} cannot use tools, so your Manager cannot work with it. Choose another model.`;
/** True when the catalog's model modelId says it cannot call tools (caps.tools false, the server's own word – runtime engines/http/ollama-context.ts); unknown is able. */
export function cannotUseTools(models: readonly ModelInfo[], modelId: string | undefined): boolean {
  return Boolean(modelId) && models.find((model) => model.id === modelId)?.caps.tools === false;
}

/** 09.12.2026 (Sara's student run): the button's words while a plan sign-in is open and nothing else can answer. */
export const CONTINUE_WITHOUT_AI = 'Continue without AI';
/** Ollama's cloud models need an ollama.com sign-in of their own: the server is "Connected", the model cannot answer.
 *  By name, because the list here carries no /api/show reading; the runtime's own test is `remote` in engines/http/ollama-context.ts. */
const cloudModel = (model: ModelInfo) => /[:-]cloud$/i.test(model.model);

/**
 * 09.12.2026 (Sara's student run on 0.3.42): a plan's sign-in is unfinished, and the only thing that "answers" is a model
 * that cannot (an Ollama cloud model without its login) – Continue then says it goes on without AI, so a first message
 * that gets no answer is no surprise. Never true while a plan, a key or a local model really answers, or when nothing does
 * (Continue is grey then).
 */
export function continueWithoutAi(models: readonly ModelInfo[], accounts: readonly Account[]): boolean {
  if (noUsableModel(models, accounts)) return false;
  if (!accounts.some((account) => account.enabled && account.state === 'needs_login')) return false;
  return models.length > 0 && !models.some((model) => model.available && isChatModel(model) && !cloudModel(model));
}

/**
 * 08.12.2026: a connected key is billed per use and paid use is off (the default), so no turn would run on it (runtime
 * accounts/paid-lock.ts holds the work without a word) – the AI card asks before the person goes on, and after setup
 * the Tasks page's AI notice (ai-notice.ts) says it with [Allow].
 */
export function asksPaidUse(accounts: readonly Account[], settings: Pick<Settings, 'routing'> | null | undefined): boolean {
  // Only when a serving paid key is all there is: beside a plan or a local server the work runs without it, and the
  // global switch would also let paid use in where the person has a plan – more than the question says. A broken key
  // is not asked about paying.
  // A media-only key (images, voice) runs no turn, so allowing paid use would not start the team (as firstQuotaReset).
  const usable = accounts.filter((account) => account.enabled && SERVING.has(account.state) && !MEDIA_ONLY_PROVIDERS.includes(account.provider));
  return Boolean(settings) && !settings!.routing.allowPaidFallback && usable.length > 0 && usable.every((account) => accountCharge(account) === 'paid');
}

/** The About card's profile write: trimmed name and company, only what changed. */
export function profilePatch(current: Partial<Pick<Settings['profile'], 'name' | 'company'>> | undefined, name: string, company: string): Partial<Settings['profile']> | undefined {
  const next = { name: name.trim().slice(0, 120), company: company.trim().slice(0, 200) };
  const patch: Partial<Settings['profile']> = {};
  if (next.name !== (current?.name ?? '')) patch.name = next.name;
  if (next.company !== (current?.company ?? '')) patch.company = next.company;
  return Object.keys(patch).length ? patch : undefined;
}

/**
 * CEO 20.12.2026: a company made with "New company" got its name and the person in that dialog (the runtime writes both
 * into its profile) – its About card asks for neither again. Any other first run, or one still missing either, asks.
 */
export function asksNames(newCompany: boolean, profile: Partial<Pick<Settings['profile'], 'name' | 'company'>> | undefined): boolean {
  return !(newCompany && profile?.name?.trim() && profile.company?.trim());
}

/**
 * 08.12.2026 (task 3.1.83): what the About card shows before the person chooses. Only a company in its first ever run
 * gets Secure preselected. "Public library" is ticked there too (CEO 14.12.2026: it should be on by default, as the
 * setting's own default is). The settings cannot tell a first run: every read is filled with the defaults (Trust AI,
 * publish on), and those stay as they are, so an update changes no company. A company that ran before – its first run is
 * completed, or, after "Set up team again" cleared that flag, some chat has a line – sees what is in force.
 */
export function aboutDefaults(
  settings: Pick<Settings, 'onboarding' | 'security' | 'library'> | null | undefined,
  chats: readonly { lastMessageAt?: number }[],
): { mode: SecurityMode; share: boolean } {
  return ranBefore(settings, chats) ? { mode: securityOf(settings ?? undefined).mode, share: settings?.library?.publish !== false } : { mode: 'secure', share: true };
}

/** A company that ran before: its first run is completed, or some chat has a line (aboutDefaults). */
export function ranBefore(settings: Pick<Settings, 'onboarding'> | null | undefined, chats: readonly { lastMessageAt?: number }[]): boolean {
  return Boolean(settings?.onboarding?.completed) || chats.some((chat) => chat.lastMessageAt !== undefined);
}

/**
 * 08.12.2026 (Stanislaus, task 3.4.14): Start with Secure preselected and the mode rows never touched says once what
 * Secure means before it starts – someone who clicks straight through should know why the team asks and can't do
 * everything alone. Only a company's first run (Secure is preselected only there); the card says it once.
 * CEO 17.12.2026 (#282): also when Secure was clicked on purpose – every first start with Secure hears its limits once
 * and gets the offer of Trust AI.
 */
export function secureAsks(input: { firstRun: boolean; mode: SecurityMode }): boolean {
  return input.firstRun && input.mode === 'secure';
}

/**
 * 17.11.2026: the About card's "share in the public library" tick (settings.library.publish; absent = on). Only what
 * changed is written: left ticked on a new PC nothing is, unticked it is `publish: false`.
 */
export function libraryPatch(current: Settings['library'] | undefined, share: boolean): { publish: boolean } | undefined {
  return share === (current?.publish !== false) ? undefined : { publish: share };
}

/**
 * 11.12.2026 (Sara's 0.3.52 Windows test): the app's open old-data questions ("bring back the rest?", "bring all of it
 * back?") are the person's own choice cards (runtime/old-data/consent.ts). The Tasks page that lists them is not drawn
 * while the first run is open, so the Welcome card shows them: the same to-dos, answered the same way. Open, the person's
 * own, a choice – nothing else of the app's.
 */
export function oldDataChoices<T extends Pick<Task, 'status' | 'assigneeKind' | 'origin' | 'widget'>>(tasks: Iterable<T>): T[] {
  return [...tasks].filter((task) => (task.status === 'open' || task.status === 'waiting') && task.assigneeKind === 'human'
    && task.origin?.source === OLD_DATA_ORIGIN.source && task.origin.label === OLD_DATA_ORIGIN.label && task.widget?.type === 'choice');
}
