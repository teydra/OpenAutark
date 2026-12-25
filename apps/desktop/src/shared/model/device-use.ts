// Trust AI's two notes: one person's words for all their devices, and what holds for everyone in the company. A new company
// shows the question for the first until there is an answer; the second has none, an empty one says nothing.
// The question is never synced as the person's answer. An older installation without one keeps its local pcUse.
// Owns: what the fields and the agents read. Never: grants access, edits settings or decides a tool call.

import { securityOf, type Settings } from './system.ts';

export const DEVICE_USE_PENDING = 'Not settled yet. During setup the Manager finds out who uses which devices, when not to interrupt and what stays private. Keep working without disturbing anyone, treat unmentioned devices as shared and stay out of private areas. Ask only for a missing detail that matters, never twice. Save the person’s answer in profile.deviceUse, naming each device, not just “this PC”; what they say for everyone in the company goes in profile.companyNote.';

/** Empty in Secure mode and for a legacy PC with no new agreement. */
export function deviceUseText(settings: Settings): string {
  if (securityOf(settings).mode !== 'trust') return '';
  return settings.profile?.deviceUse?.trim() || (settings.onboarding?.deviceSetup ? DEVICE_USE_PENDING : '');
}

/** What holds for everyone in the company; empty in Secure mode and while nobody wrote one. */
export function companyNoteText(settings: Settings): string {
  return securityOf(settings).mode === 'trust' ? settings.profile?.companyNote?.trim() ?? '' : '';
}
