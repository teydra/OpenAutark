// RPC handlers: "Find browser passwords" (owner 09.12.2026; Settings › Secrets and the first-run card). secrets.browserSources
// lists the browsers on this PC (a direct one with its login count – counted, nothing unlocked); secrets.browserImport reads
// the direct sources the person ticked into the vault, once per source through the one import path (secrets/import.ts
// importParsed) and answers one SecretImportSummary each – the panel joins their importLine like the lines of several files;
// secrets.browserExport runs the guided export of one browser (open it, take the CSV from Downloads, Documents or the
// Desktop, import, delete it, say where it was) and ends when the file is imported, the person cancelled (secrets.browserCancel) or the wait is over.
// secrets.browserDeleteLeft is the person's "Delete it" for the export files the last export named (left behind after any outcome:
// a cancelled or timed-out wait, a second export CSV, or the file that was imported but could not be deleted): it takes no
// path, only the files this PC's last export listed (deleteLeftExports re-checks each one).
// Declared 'person' (the person's own step in EVERY mode, also Trust AI – security review 09.12.2026: "read all my browser
// passwords" is the one call an agent's `wf` must never make) and secure: only the person's click starts a read; these are no
// agent tools either (tools/builtin/secrets.ts has none of them; test/unit/secrets/browser-import.test.ts keeps it so).
// The rules for the Login Data copies (when, where, deleted at once, emptied at start): secrets/browser-copy.ts, the one place. The
// sign-in check of the review task runs only when the person ticked it (`check`).
// Owns: param checks and the call order. Never: returns or logs a value (counts and names only).

import { existsSync } from 'node:fs';
import path from 'node:path';
import { WorkforceError } from '../../../shared/errors.ts';
import { deletedCloudLine, keptLine, unreadLine, type BrowserSource, type DeletedLeft, type ExportedFile, type GuidedResult, type RefusedFile } from '../../../shared/model/browser-export.ts';
import type { SecretImportSummary } from '../../../shared/model/security.ts';
import { browserTmpDir } from '../../secrets/browser-copy.ts';
import { deleteLeftExports, launchBrowser, leftExports, runGuidedExport, takeExportedFile, type LeftExport } from '../../secrets/browser-export-guided.ts';
import { findSource, listBrowserSources, readSource, thisPc, type BrowserImportEnv } from '../../secrets/browser-import.ts';
import { scanBrowsers } from '../../secrets/browser-scan.ts';
import { clearExportMarker, exportOfferedUntil, exportStartedAt, markExportStarted } from '../../secrets/export-marker.ts';
import { cloudFolder } from '../../secrets/cloud-folder.ts';
import type { CsvLimitError } from '../../secrets/import-parse.ts';
import { importParsed, startReview } from '../../secrets/import.ts';
import { bad, id, ids, input, optText } from '../params.ts';
import type { HandlerContext, HandlerTable } from '../table.ts';

/** The PC's browsers plus the seams a test or a proof sets: the folders an export lands in and how the browser is opened. */
export interface BrowserRpcEnv extends BrowserImportEnv {
  folders?: string[];
  launch?: (source: BrowserSource) => Promise<void>;
}

export function registerBrowserImport(table: HandlerTable, base: () => BrowserRpcEnv): void {
  /** The PC's folders plus the app's own temp folder for the copies (a test or proof sets `tmp` itself). */
  const envOf = (ctx: HandlerContext): BrowserRpcEnv & { tmp: string } => {
    const env = base();
    return { ...env, tmp: env.tmp ?? browserTmpDir(ctx.services.paths.temp) };
  };
  /**
   * Where an export may land: Downloads first, then every folder the person has – Documents, Desktop, Music, Pictures, Videos and the
   * home folder itself (Chrome's save dialog on Windows opens in Documents, or where the last one was; Firefox's on Linux in the home
   * folder). The app asks Electron for the OS's own paths (moved, localized); headless: the home folder's own.
   */
  const exportFolders = async (ctx: HandlerContext, env: BrowserRpcEnv): Promise<string[]> => {
    if (env.folders) return env.folders;
    const own = await ctx.services.host.userFolders?.().catch(() => undefined);
    if (own) return [own.downloads, own.documents, own.desktop, ...(own.more ?? [])];
    return [...['Downloads', 'Documents', 'Desktop', 'Music', 'Pictures', 'Videos'].map((name) => path.join(env.home, name)), env.home];
  };
  /** The guided export that waits now (one at a time; a new one ends the older). */
  let waiting: AbortController | undefined;
  /** The export files the last export named as left behind: the only ones "Delete it" may delete. */
  type Cleanup = { folders: string[]; since: number; until: number; files: LeftExport[]; originals: LeftExport[] };
  let named: Cleanup | undefined;
  const sameFile = (a: LeftExport, b: LeftExport) => a.path === b.path && a.dev === b.dev && a.ino === b.ino;
  /** Keep count refusals across scans of this export window, without hiding a replacement at the same path. */
  const scanCleanup = (folders: string[], since: number, until: number, previous?: Cleanup, refused?: Set<string>): Cleanup => {
    const originals = previous?.since === since ? [...previous.originals] : [];
    const files: LeftExport[] = [];
    for (const one of leftExports(folders, since, until)) {
      if (originals.some((original) => sameFile(original, one))) continue;
      if (refused?.has(one.path)) originals.push(one);
      else files.push(one);
    }
    return { folders, since, until, files, originals };
  };
  /** The browser covers Autark's window while the person exports: after the import it comes to the front, so the result is seen. */
  const front = (ctx: HandlerContext): void => { void ctx.services.host.showWindow?.().catch(() => undefined); };
  const cloudOf = (env: BrowserRpcEnv, file: string) => cloudFolder(file, { platform: env.platform, home: env.home, env: env.env, exists: existsSync });
  const cloudAmong = (env: BrowserRpcEnv, files: readonly string[]) => files.map((file) => cloudOf(env, file)).find(Boolean);
  /** Count refusals name the original in their own message, outside the bulk cleanup list. */
  const refusals = (env: BrowserRpcEnv) => {
    const refused: RefusedFile[] = [];
    const originals = new Set<string>();
    const unread = (file: string, limit?: CsvLimitError) => {
      if (limit) originals.add(file);
      refused.push({ path: file, line: unreadLine(file, cloudOf(env, file), limit?.message) });
    };
    return { refused, unread, originals };
  };

  table.add('secrets.browserSources', { agent: 'person', secure: true, params: {
    type: 'object', description: 'the browsers and profiles on this PC the person can take saved passwords from (direct: read here, with a login count; guided: the browser exports a file). Never a value.', properties: {}, additionalProperties: false,
  } }, (_params, ctx) => listBrowserSources(envOf(ctx)));

  table.add('secrets.browserImport', { agent: 'person', secure: true, params: {
    type: 'object', description: 'reads the direct browser sources `ids` names into the catalog (one import per source; the Manager gets a review task each). Returns the summaries – counts and names, never a value.',
    properties: { ids: { type: 'array', items: { type: 'string' }, maxItems: 40 }, check: { type: 'boolean', description: 'true: the Manager also signs in with the new logins to check them (the person ticked it); default no sign-in.' } }, required: ['ids'], additionalProperties: false,
  } }, async (params, ctx) => {
    const wanted = ids(input(params), 'ids', 40);
    const env = envOf(ctx);
    const check = input(params).check === true;
    const direct = scanBrowsers(env).filter((source) => source.method === 'direct' && wanted.includes(source.id));
    if (direct.length !== wanted.length) bad('ids', 'ids of browsers that can be read here (secrets.browserSources)');
    const results: SecretImportSummary[] = [];
    for (const source of direct) {
      const parsed = await readSource(env, source);
      results.push(startReview(ctx.services, await importParsed(ctx.services.secrets, parsed, { now: ctx.services.clock.now(), fromBrowser: true }), check));
    }
    return { results };
  });

  table.add('secrets.browserExport', { agent: 'person', secure: true, params: {
    type: 'object', description: 'the guided export of one browser: opens it (Firefox: on its export page), waits for the exported CSV in Downloads, Documents or the Desktop (only one written after this call), imports it, deletes it and names where it was. Ends when imported, cancelled or after 10 minutes. Never a value.',
    properties: { id: { type: 'string', maxLength: 128 }, check: { type: 'boolean', description: 'true: the Manager also signs in with the new logins to check them (the person ticked it); default no sign-in.' } }, required: ['id'], additionalProperties: false,
  } }, async (params, ctx) => {
    const env = envOf(ctx);
    const check = input(params).check === true;
    const source = findSource(env, id(input(params)), 'guided');
    if (!source) throw new WorkforceError('not_found', 'That browser was not found on this PC.');
    waiting?.abort();
    const mine = new AbortController();
    waiting = mine;
    const previous = named;
    named = undefined;
    const hangup = () => mine.abort();
    ctx.signal.addEventListener('abort', hangup, { once: true });
    let result: SecretImportSummary | undefined;
    let file: ExportedFile | undefined;
    const { refused, unread, originals } = refusals(env);
    let kept: LeftExport | undefined; // the file Autark took and could not delete: "Delete it" takes it by device and inode
    const folders = await exportFolders(ctx, env);
    const since = Date.now();
    markExportStarted(ctx.services.paths.temp, since); // a crash from here on leaves this, and the next look (secrets.browserLeft) finds the file
    try {
      const outcome = await runGuidedExport({
        folders, browser: source.browser, since, signal: mine.signal,
        taken: (one, same) => { const cloud = cloudOf(env, one.path); file = { ...one, ...(cloud ? { cloud } : {}) }; kept = one.kept ? same : undefined; },
        unread,
        launch: () => (env.launch ?? ((one) => launchBrowser(one, env.platform)))(source),
        take: async (parsed, fileName) => { result = startReview(ctx.services, await importParsed(ctx.services.secrets, parsed, { fileName, now: ctx.services.clock.now(), fromBrowser: true }), check); },
      });
      if (outcome === 'imported' || outcome === 'unreadable') front(ctx);
      // every plaintext CSV that is still there, after any outcome – one that arrived and was not imported, a second export, the
      // file that could not be deleted (it may no longer pass the header check after the wipe): the panel names them
      const from = exportStartedAt(ctx.services.paths.temp) ?? since; // the flow's first click: a file saved for an older wait is named too
      const until = exportOfferedUntil(ctx.services.paths.temp);
      const cleanup = scanCleanup(folders, from, until, previous, originals);
      if (kept) cleanup.files = [kept, ...cleanup.files.filter((one) => one.path !== kept?.path)];
      const { files } = cleanup;
      if (files.length && waiting === mine) named = cleanup;
      else if (waiting === mine) clearExportMarker(ctx.services.paths.temp); // nothing is left: no crash can leave anything now
      const left = files.map((one) => one.path);
      const cloud = cloudAmong(env, left);
      return { outcome, ...(result ? { result } : {}), ...(file ? { file } : {}), ...(refused.length ? { refused } : {}), ...(left.length ? { left } : {}), ...(cloud ? { cloud } : {}) } satisfies GuidedResult<SecretImportSummary>;
    } catch (error) {
      if (error instanceof WorkforceError) throw error;
      // the import failed: say that the plain-text file is still there, or that the cloud still holds a copy
      const still = file?.kept ? ` ${keptLine(file.path, file.cloud)}` : file?.cloud ? ` ${deletedCloudLine(file.cloud)}` : '';
      throw new WorkforceError('bad_request', `${(error as Error).message}${still}`);
    } finally {
      ctx.signal.removeEventListener('abort', hangup);
      if (waiting === mine) waiting = undefined;
    }
  });

  table.add('secrets.browserCancel', { agent: 'person', secure: true, params: { type: 'object', description: 'stops the guided export that is waiting for its file.', properties: {}, additionalProperties: false } }, () => {
    waiting?.abort();
    return { ok: true };
  });

  table.add('secrets.browserDeleteLeft', { agent: 'person', secure: true, params: { type: 'object', description: 'deletes the password export files the last cancelled or timed-out export named as left behind (each only while it is still that file and still an export). Returns paths, never content.', properties: {}, additionalProperties: false } }, (_params, ctx): DeletedLeft => {
    if (!named) return { deleted: [], left: [] };
    const done = deleteLeftExports(named.folders, named.since, named.files, named.until);
    const cloud = cloudAmong(envOf(ctx), [...done.deleted, ...done.left]);
    if (!done.left.length) { named = undefined; clearExportMarker(ctx.services.paths.temp); }
    return { ...done, ...(cloud ? { cloud } : {}) };
  });

  table.add('secrets.browserLeft', { agent: 'person', secure: true, params: { type: 'object', description: 'after an export that did not end cleanly (Autark was closed or crashed while it waited): the password export files written since in the person\'s folders, found by their content. Names the files for browserDelete/browserTake. Paths, never content.', properties: {}, additionalProperties: false } }, async (_params, ctx) => {
    const since = exportStartedAt(ctx.services.paths.temp);
    if (since === undefined || waiting) return { left: [] }; // no marker, or an export is waiting right now and will say what it finds
    const env = envOf(ctx);
    const folders = await exportFolders(ctx, env);
    const until = exportOfferedUntil(ctx.services.paths.temp);
    const cleanup = scanCleanup(folders, since, until, named);
    const { files } = cleanup;
    if (!files.length) { clearExportMarker(ctx.services.paths.temp); return { left: [] }; }
    named = cleanup;
    const left = files.map((one) => one.path);
    const cloud = cloudAmong(env, left);
    return { left, ...(cloud ? { cloud } : {}) };
  });

  table.add('secrets.browserTake', { agent: 'person', secure: true, params: {
    type: 'object', description: 'the person\'s "Import and delete": with `path` (the file the person chose in the file dialog), or without it the export files browserLeft or the last export named. Each is imported when its first line is a browser\'s password export header (any name, any folder), then deleted – a file that is anything else is refused and left alone. Returns the summaries and where each file was – never a value.',
    properties: { path: { type: 'string', maxLength: 1024 }, check: { type: 'boolean', description: 'true: the Manager also signs in with the new logins to check them (the person ticked it); default no sign-in.' } }, additionalProperties: false,
  } }, async (params, ctx) => {
    const env = envOf(ctx);
    const check = input(params).check === true;
    const chosen = optText(input(params), 'path', { max: 1024 });
    if (chosen !== undefined && (!path.isAbsolute(chosen) || chosen.includes('\0'))) bad('path', 'the full path of a file on this PC');
    // the named files only while each is still the file that was named (device and inode, header)
    const still = named ? leftExports(named.folders, named.since, named.until) : [];
    const wanted = chosen !== undefined ? [chosen] : (named?.files ?? []).filter((one) => still.some((now) => sameFile(one, now))).map((one) => one.path);
    const results: SecretImportSummary[] = [];
    const files: ExportedFile[] = [];
    const { refused, unread, originals } = refusals(env);
    for (const file of wanted) {
      let kept: ExportedFile | undefined;
      try {
        const taken = await takeExportedFile(file,
          async (parsed, fileName) => { results.push(startReview(ctx.services, await importParsed(ctx.services.secrets, parsed, { fileName, now: ctx.services.clock.now(), fromBrowser: true }), check)); },
          (one) => { const cloud = cloudOf(env, one.path); kept = { ...one, ...(cloud ? { cloud } : {}) }; files.push(kept); });
        if (taken === 'other') refused.push({ path: file, line: 'That file is not a password export from a browser, so Autark left it alone.' });
        else if (taken !== 'taken') unread(file, taken === 'unreadable' ? undefined : taken);
      } catch (error) {
        if (error instanceof WorkforceError || !kept) throw error;
        throw new WorkforceError('bad_request', `${(error as Error).message}${kept.kept ? ` ${keptLine(kept.path, kept.cloud)}` : ''}`);
      }
    }
    if (files.length) front(ctx);
    const cleanup = named && scanCleanup(named.folders, named.since, named.until, named, originals);
    const left = cleanup?.files ?? [];
    if (cleanup) {
      if (left.length) named = cleanup;
      else { named = undefined; clearExportMarker(ctx.services.paths.temp); }
    }
    if (!files.length && refused.length && (chosen || !originals.size)) throw new WorkforceError('bad_request', refused.map((one) => one.line).join(' '));
    return { results, files, ...(refused.length ? { refused } : {}), ...(left.length ? { left: left.map((one) => one.path) } : {}) };
  });
}

export function register(table: HandlerTable): void {
  registerBrowserImport(table, thisPc);
}
