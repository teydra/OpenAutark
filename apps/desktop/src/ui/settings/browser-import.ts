// "Find browser passwords" (owner 09.12.2026): the pure rules of BrowserImportPanel.tsx, tested in
// test/unit/ui/browser-import.test.ts – which sources start ticked, the row text (name and login count), which sources an "Import" sends, the lines
// an import leaves (the existing importLine, one per source, as for several files) and the reasons a browser gave for rows
// it could not open.
// Owns: these translations. Never: keeps, logs or shows a value, or talks RPC.

import { deletedCloudLine, keptCloudLine, keptLine, type BrowserSource, type CloudName, type DeletedLeft, type ExportedFile, type RefusedFile } from '../../shared/model/browser-export.ts';
import type { SecretImportSummary } from '../../shared/model/security.ts';
import { importLine } from './secret-groups.ts';

/** The sources read directly. */
export const directSources = (sources: readonly BrowserSource[]): BrowserSource[] => sources.filter((source) => source.method === 'direct');

/** Every direct source starts ticked. */
export const startTicks = (sources: readonly BrowserSource[]): Set<string> => new Set(directSources(sources).map((source) => source.id));

/** The ids "Import all" (every direct source) or "Import selected" (the ticked ones) sends, in the list's order. */
export function takeIds(sources: readonly BrowserSource[], ticked: ReadonlySet<string>, all: boolean): string[] {
  return directSources(sources).filter((source) => all || ticked.has(source.id)).map((source) => source.id);
}

/** A row's text: the name and what it holds ("Chrome (Work) · 12 logins"), or "export needed" when the browser keeps its file locked. */
export function sourceText(source: BrowserSource): string {
  if (source.logins === undefined) return source.method === 'guided' ? `${source.label} · export needed` : source.label;
  return `${source.label} · ${source.logins} ${source.logins === 1 ? 'login' : 'logins'}`;
}

/** How long the export may wait before the panel says it cannot find the file and offers the file picker (the wait itself goes on). */
export const QUIET_MS = 2 * 60_000;

/** Said after QUIET_MS without a file: the export may have been saved somewhere Autark does not know, or the browser did not export. */
export const QUIET_LINE = "Can't find the file – choose it.";

/** The line after a wait that ran out: with a CSV left behind it did arrive – it was just not one Autark takes. */
export const timeoutLine = (label: string, stray: boolean): string => (stray ? `Nothing was imported from ${label}` : `No export file from ${label} was found. Click Export… to try again, or choose the file.`);

/** The line after a cancelled or timed-out export that left CSVs behind (or a start after Autark was closed during one): their paths, so the person can import and delete, or delete, the plain-text file. */
export function leftLine(files: readonly string[] | undefined, cloud?: CloudName): string | undefined {
  if (!files?.length) return undefined;
  const one = files.length === 1;
  return `${one ? 'A password file is' : 'Password files are'} still on this PC, and anyone can read ${one ? 'it' : 'them'}: ${files.join(', ')}. Import and delete ${one ? 'it' : 'them'}, or just delete ${one ? 'it' : 'them'}.${cloud ? ` ${keptCloudLine(cloud)}` : ''}`;
}

/** The left files that have no line of their own: a refused one is already named, with why. */
export const otherLeft = ({ left, refused }: { left?: readonly string[]; refused?: readonly RefusedFile[] }): string[] => (left ?? []).filter((file) => !refused?.some((one) => one.path === file));

/** The lines after "Import and delete" or the chosen file: one import line per file taken, where each was and whether it is gone, and what is still left. */
export function takenFileLines(taken: { results: readonly SecretImportSummary[]; files: readonly ExportedFile[]; refused?: readonly RefusedFile[]; left?: string[] }, check = false): Array<{ text: string; tone: 'ok' | 'muted' | 'error' }> {
  const left = leftLine(otherLeft(taken));
  return [
    ...taken.results.map((result) => ({ text: importLine(result, 'browser', check), tone: 'ok' as const })),
    ...reasonLines(taken.results).map((text) => ({ text, tone: 'muted' as const })),
    ...taken.files.map((file) => ({ text: fileLine(file), tone: file.kept ? 'error' as const : 'muted' as const })),
    ...(taken.refused ?? []).map(({ line }) => ({ text: line, tone: 'error' as const })),
    ...(left ? [{ text: left, tone: 'error' as const }] : []),
  ];
}

/** The line after a guided import: where the exported file was, and whether it is gone. */
export function fileLine(file: ExportedFile): string {
  if (file.kept) return keptLine(file.path, file.cloud);
  return `The exported file was ${file.path} – Autark imported and deleted it.${file.cloud ? ` ${deletedCloudLine(file.cloud)}` : ''}`;
}

/** The line after "Delete it": gone (and what the cloud still holds), or the files that are still there. */
export function deletedLine({ deleted, left, cloud }: DeletedLeft): { text: string; tone: 'ok' | 'error' } {
  const still = leftLine(left, cloud);
  if (still) return { text: still, tone: 'error' };
  return { text: deleted.length && cloud ? `Deleted. ${deletedCloudLine(cloud)}` : 'Deleted', tone: 'ok' };
}

/** What a browser said about rows it could not open (browser-import.ts): in its own words, else "<name>: <reason>"; at most three. */
export function reasonLines(results: readonly SecretImportSummary[]): string[] {
  return results.flatMap((result) => result.notImported ?? [])
    .map((entry) => (/^Found .* couldn't unlock|could not be read$/.test(entry.reason) ? entry.reason : `${entry.name}: ${entry.reason}`))
    .slice(0, 3);
}

/** The lines after "Import all" or "Import selected": one importLine per source, then the reasons. */
export function takenLines(results: readonly SecretImportSummary[], checks = false): string[] {
  return [...results.map((result) => importLine(result, 'browser', checks)), ...reasonLines(results)];
}
