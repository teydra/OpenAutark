// The first-run layer's state and actions for FirstRun.tsx, its cards, shell/views.ts (which draws the
// layer in the Tasks page's place) and the command palette: whether the layer shows now (first-run-model.ts
// firstRunShown over the settings signal and the owner's window), moving to another card
// (settings.onboarding.step), the end of the layer (onboarding.start: the Manager's first chat opens with the
// app's start text as the person's own line, which the Manager answers)
// and "Set up team again" (onboarding.reset: the layer again from its first card, on the Tasks page).
// Owns: these signals and calls. Never: decides what a card offers (first-run-model.ts) or renders.

import { computed, signal } from '@preact/signals';
import type { OnboardingStep, SettingsPatch } from '../../shared/model/system.ts';
import '../../shared/model/onboarding.ts'; // onboarding.start / onboarding.reset (module augmentation)
import { bridge } from '../lib/platform.ts';
import { navigate, route } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { conversations, settings, updateSettings, upsertChat } from '../lib/store.ts';
import { loadMyId } from '../shell/my-id/state.ts';
import { firstRunShown, TOUR_STEP } from './first-run-model.ts';
import { homeNow, inHome } from './home.ts';
import { isUnknown } from './home-model.ts';

/** CEO 17.12.2026 (#281): this window's company was started with "New company" – setup has no choice card to go back to. */
export const newCompany = signal(false);

/** The layer shows on this window now (reactive: reads the settings and session signals). */
export function firstRunActive(): boolean {
  return firstRunShown(settings.value, can('onboarding.start'), false);
}

/** The layer's first card is on screen, or the Connect card it opens: whose company this will be is not known yet (terms-asked.ts).
 *  Not where a user is asked for first: another device of the user brings no answer along, so the terms come before the question. */
export const choosing = computed(() => firstRunActive() && settings.value?.onboarding.step === TOUR_STEP && route.value.view === 'tasks' && !inHome());

/** No rail, chats or pane: a user without a company, or a first start that does not know yet whether it is one (reactive).
 *  Before the settings are here every start is such a one, unless main has seen a company in this window's folder. */
export const bareWindow = (): boolean => inHome() || (isUnknown(homeNow()) && (settings.value ? firstRunActive() : !bridge?.holdsCompany));
/** Nobody uses this device yet, or that is not known yet: there are no settings to open either (reactive). */
export const beforeUser = (): boolean => bareWindow() && (homeNow() !== 'home' || !settings.value);

/** Another card (with whatever else that card decided in the same write). */
export function goStep(step: OnboardingStep, patch: SettingsPatch = {}): Promise<void> {
  return updateSettings({ ...patch, onboarding: { ...patch.onboarding, step } });
}

/** The cards are through: the Manager's first chat opens; the runtime posts the app's start text there as the person's line. */
export async function finishFirstRun(): Promise<void> {
  const { conversationId } = await rpc.call('onboarding.start');
  void loadMyId(); // the user has a company now
  await openFirstChat(conversationId);
}

/** This PC no longer waits for the agents of the company's other PCs (waiting-notice.ts): its own Manager's first chat opens. */
export async function startWithoutThem(): Promise<void> {
  await openFirstChat((await rpc.call('onboarding.startWithout')).conversationId);
}

async function openFirstChat(conversationId: string): Promise<void> {
  // A chat the runtime just made arrives as an event as well; fetch it so it opens at once.
  if (!conversations.value.some((chat) => chat.id === conversationId)) {
    const summary = await rpc.call('chats.get', { id: conversationId }).catch(() => null);
    if (summary) upsertChat(summary);
  }
  navigate({ view: 'chat', id: conversationId });
}

/** "Set up team again": onboarding is open again – the first-run layer from its first card, in the Tasks page's place. */
export async function setUpTeamAgain(): Promise<void> {
  await rpc.call('onboarding.reset');
  navigate({ view: 'tasks' });
}
