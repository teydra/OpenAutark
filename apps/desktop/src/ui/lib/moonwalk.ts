// Moonwalk's choice in the UI: this company's logins and settings put through the one rule (shared/model/moon-ways.ts).
// Owns: the facts no login shows (a Deepgram key, a speech model for Moonwalk), set by whoever finds them. Never: the rule.

import { computed, signal } from '@preact/signals';
import { moonFacts, moonPlan } from '../../shared/model/moon-ways.ts';
import { accounts, settings } from './store.ts';

export const moonExtra = signal<{ deepgramKey?: boolean; localEars?: boolean }>({});
export const moonHere = computed(() => moonFacts(accounts.value, moonExtra.value));
export const moonNow = computed(() => moonPlan(moonHere.value, settings.value?.moonwalk));
