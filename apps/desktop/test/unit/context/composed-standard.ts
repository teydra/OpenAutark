// The standard "# How I work" as a model reads it offline: the shipped standard-*.md with the shipped work-style.md in its slot.
// Tests that look for a sentence of How I work ask here, not the raw standard file: a sentence may live in the work-style
// fragment (the only prompt text the feed may supply) and a raw read would miss it or, worse, pass for the wrong reason.
// Owns: the composition for tests, with no feed and no company copy. Never: reads the feed, the data folder or the network.

import path from 'node:path';
import { PromptTemplates } from '../../../src/runtime/context/templates.ts';
import { standardHow, type StandardKind } from '../../../src/runtime/org/standard.ts';

/** The shipped resources folder; TEXTS_DIR points the text tests at another one. */
export const SHIPPED_RESOURCES = process.env.TEXTS_DIR ?? path.resolve(import.meta.dirname, '../../../resources');

/** The standard's "# How I work" of `kind`; with `values` rendered, without them the placeholders stay. */
export function composedHow(kind: StandardKind = 'worker', values?: Readonly<Record<string, string>>, resources: string = SHIPPED_RESOURCES): string {
  return standardHow(new PromptTemplates(() => path.join(resources, 'prompts')), kind, values);
}
