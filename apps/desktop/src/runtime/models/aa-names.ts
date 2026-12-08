// Model names as Artificial Analysis writes them and as our engines list them, brought to one base (08.12.2026, model
// ratings feed): "GPT-6.2 Sol (Xhigh)", "gpt-6-2-sol-xhigh" and our id "gpt-6.2-sol" are all gpt62sol. The generator
// (scripts/model-priors/generate.mts) keys the feed's AA index table by it, and the app looks a model up by it (priors.ts
// aaIndexOf), so a new model AA rates carries its index before we rate it ourselves.
// Owns: the base and the effort word of a name. Never: fetches, or decides what a model is worth.

import type { Effort } from '../../shared/model/providers.ts';
import { normalizeEffort } from './efforts.ts';

const EFFORT_WORDS = new Set(['max', 'maximum', 'xhigh', 'x-high', 'high', 'medium', 'low', 'minimal', 'none']);
const NOISE_WORDS = new Set(['fallback', 'reasoning', 'non', 'thinking', 'adaptive', 'with', 'default']);

/** A model's base name: variants in parentheses or brackets and trailing effort, noise and date words dropped, letters and digits only ("GPT-6.1 Sol (xhigh)", "gpt-6-1-sol-xhigh" → gpt61sol). */
export function baseOf(text: string): string {
  const tokens = text.toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').split(/[^a-z0-9]+/).filter(Boolean);
  while (tokens.length > 1 && (EFFORT_WORDS.has(tokens[tokens.length - 1]) || NOISE_WORDS.has(tokens[tokens.length - 1]) || /^\d{4,}$/.test(tokens[tokens.length - 1]))) tokens.pop();
  return tokens.join('');
}

/** The effort an AA name or slug names: "(max, fallback)" → max, "(Non-reasoning)" → none, "…-xhigh" → xhigh. */
export function effortOf(text: string): Effort | undefined {
  const lower = text.toLowerCase();
  if (/non[-\s]?reasoning/.test(lower)) return 'none';
  for (const group of lower.matchAll(/\(([^)]*)\)/g)) {
    for (const word of group[1].split(/[\s,;/]+/)) if (EFFORT_WORDS.has(word)) return normalizeEffort(word);
  }
  const tokens = lower.split(/[^a-z0-9]+/).filter(Boolean);
  while (tokens.length > 1 && NOISE_WORDS.has(tokens[tokens.length - 1])) tokens.pop();
  return tokens.length > 1 && EFFORT_WORDS.has(tokens[tokens.length - 1]) ? normalizeEffort(tokens[tokens.length - 1]) : undefined;
}
