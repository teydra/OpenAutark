// "Find browser passwords" (owner 09.12.2026): the pure rules of BrowserImportPanel.tsx, tested in
// test/unit/ui/browser-import.test.ts – which sources start ticked, the row's text (names only), which sources a "Take" sends, the lines
// an import leaves (the existing importLine, one per source, as for several files) and the reasons a browser gave for rows
// it could not open.
// Owns: these translations. Never: keeps, logs or shows a value, or talks RPC.

import { deletedCloudLine, keptCloudLine, keptLine, type BrowserSource, type CloudName, type DeletedLeft, type ExportedFile } from '../../shared/model/browser-export.ts';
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

/** A row's text: the name only ("Chrome (Work)") – no login count: counting needs the profile's Login Data copied, which waits for the person's click. */
export const sourceText = (source: BrowserSource): string => source.label;

/** The line after a wait that ran out: with a CSV left behind it did arrive – it was just not one Autark takes. */
export const timeoutLine = (label: string, stray: boolean): string => (stray ? `Nothing was imported from ${label}` : `No export file from ${label} arrived in Downloads, Documents or the Desktop. Click Export… to try again.`);

/** The line after a cancelled or timed-out export that left CSVs behind: their paths, so the person can delete the plain-text file. */
export function leftLine(files: readonly string[] | undefined, cloud?: CloudName): string | undefined {
  if (!files?.length) return undefined;
  const note = cloud ? `. ${keptCloudLine(cloud)}` : '';
  return `${files.length === 1 ? 'This exported file is' : 'These exported files are'} still on this PC – delete ${files.length === 1 ? 'it' : 'them'}, it holds passwords as plain text: ${files.join(', ')}${note}`;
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
  return { text: deleted.length && cloud ? `Deleted. ${deletedCloudLine(cloud)}` : 'Deleted.', tone: 'ok' };
}

/** What a browser said about rows it could not open (browser-import.ts): in its own words, else "<name>: <reason>"; at most three. */
export function reasonLines(results: readonly SecretImportSummary[]): string[] {
  return results.flatMap((result) => result.notImported ?? [])
    .map((entry) => (/^Found .* couldn't unlock|could not be read$/.test(entry.reason) ? entry.reason : `${entry.name}: ${entry.reason}`))
    .slice(0, 3);
}

/** The lines after "Take": one importLine per source, then the reasons. */
export function takenLines(results: readonly SecretImportSummary[], checks = false): string[] {
  return [...results.map((result) => importLine(result, 'browser', checks)), ...reasonLines(results)];
}
