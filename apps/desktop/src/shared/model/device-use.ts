// Trust AI: one person's words for all their devices. A new company shows the question until there is an answer.
// The question is never synced as the person's answer. An older installation without one keeps its local pcUse.
// Owns: what the field and the agents read. Never: grants access, edits settings or decides a tool call.

import { securityOf, type Settings } from './system.ts';

export const DEVICE_USE_PENDING = 'Not settled yet. During setup the Manager finds out who uses which devices, when not to interrupt and what stays private. Keep working without disturbing anyone, treat unmentioned devices as shared and stay out of private areas. Ask only for a missing detail that matters, never twice. Save the person’s answer in profile.deviceUse, naming each device, not just “this PC”.';

/** Empty in Secure mode and for a legacy PC with no new agreement. */
export function deviceUseText(settings: Settings): string {
  if (securityOf(settings).mode !== 'trust') return '';
  return settings.profile?.deviceUse?.trim() || (settings.onboarding?.deviceSetup ? DEVICE_USE_PENDING : '');
}
