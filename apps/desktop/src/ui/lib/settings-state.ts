// The renderer's one settings snapshot, shared by its RPC store and display helpers.
// Owns: the signal. Never: loads or persists settings.

import { signal } from '@preact/signals';
import type { Settings } from '../../shared/model/system.ts';

export const settings = signal<Settings | null>(null);
