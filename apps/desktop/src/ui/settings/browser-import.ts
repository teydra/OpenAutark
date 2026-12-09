// "Find browser passwords" (owner 09.12.2026): the pure rules of BrowserImportPanel.tsx, tested in
// test/unit/ui/browser-import.test.ts – which sources start ticked, the row's text, which sources a "Take" sends, the lines
// an import leaves (the existing importLine, one per source, as for several files) and the reasons a browser gave for rows
// it could not open.
// Owns: these translations. Never: keeps, logs or shows a value, or talks RPC.

import type { BrowserSource } from '../../shared/model/browser-export.ts';
import type { SecretImportSummary } from '../../shared/model/security.ts';
import { importLine } from './secret-groups.ts';

/** The sources read directly. */
export const directSources = (sources: readonly BrowserSource[]): BrowserSource[] => sources.filter((source) => source.method === 'direct');

/** Every direct source starts ticked. */
export const startTicks = (sources: readonly BrowserSource[]): Set<string> => new Set(directSources(sources).map((source) => source.id));

/** The ids "Take all" (every direct source) or "Take selected" (the ticked ones) sends, in the list's order. */
export function takeIds(sources: readonly BrowserSource[], ticked: ReadonlySet<string>, all: boolean): string[] {
  return directSources(sources).filter((source) => all || ticked.has(source.id)).map((source) => source.id);
}

/** A row's text: "Chrome (Work) · 9 logins". */
export function sourceText(source: BrowserSource): string {
  const count = source.logins;
  return count === undefined ? source.label : `${source.label} · ${count} ${count === 1 ? 'login' : 'logins'}`;
}

/** What a browser said about rows it could not open (browser-import.ts): in its own words, else "<name>: <reason>"; at most three. */
export function reasonLines(results: readonly SecretImportSummary[]): string[] {
  return results.flatMap((result) => result.notImported ?? [])
    .map((entry) => (/^Found .* couldn't unlock|could not be read$/.test(entry.reason) ? entry.reason : `${entry.name}: ${entry.reason}`))
    .slice(0, 3);
}

/** The lines after "Take": one importLine per source, then the reasons. */
export function takenLines(results: readonly SecretImportSummary[]): string[] {
  return [...results.map((result) => importLine(result, 'browser')), ...reasonLines(results)];
}
