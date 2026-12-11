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
// Nothing is copied before the click (the list is folder names), the copies live in <data>/tmp/browser-import, the sign-in
// check of the review task runs only when the person ticked it (`check`).
// Owns: param checks and the call order. Never: returns or logs a value (counts and names only).

import { existsSync } from 'node:fs';
import path from 'node:path';
import { WorkforceError } from '../../../shared/errors.ts';
import { deletedCloudLine, keptLine, type BrowserSource, type DeletedLeft, type ExportedFile, type GuidedResult } from '../../../shared/model/browser-export.ts';
import type { SecretImportSummary } from '../../../shared/model/security.ts';
import { browserTmpDir } from '../../secrets/browser-copy.ts';
import { deleteLeftExports, launchBrowser, leftExports, runGuidedExport, type LeftExport } from '../../secrets/browser-export-guided.ts';
import { findSource, listBrowserSources, readSource, thisPc, type BrowserImportEnv } from '../../secrets/browser-import.ts';
import { scanBrowsers } from '../../secrets/browser-scan.ts';
import { cloudFolder } from '../../secrets/cloud-folder.ts';
import { importParsed, startReview } from '../../secrets/import.ts';
import { bad, id, ids, input } from '../params.ts';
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
  /** Downloads, Documents and the Desktop as the OS names them (the app asks Electron); headless: the home folder's own. */
  const exportFolders = async (ctx: HandlerContext, env: BrowserRpcEnv): Promise<string[]> => {
    if (env.folders) return env.folders;
    const own = await ctx.services.host.userFolders?.().catch(() => undefined);
    return own ? [own.downloads, own.documents, own.desktop] : ['Downloads', 'Documents', 'Desktop'].map((name) => path.join(env.home, name));
  };
  /** The guided export that waits now (one at a time; a new one ends the older). */
  let waiting: AbortController | undefined;
  /** The export files the last export named as left behind: the only ones "Delete it" may delete. */
  let named: { folders: string[]; since: number; files: LeftExport[] } | undefined;
  const cloudOf = (env: BrowserRpcEnv, file: string) => cloudFolder(file, { platform: env.platform, home: env.home, env: env.env, exists: existsSync });
  const cloudAmong = (env: BrowserRpcEnv, files: readonly string[]) => files.map((file) => cloudOf(env, file)).find(Boolean);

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
    named = undefined;
    const hangup = () => mine.abort();
    ctx.signal.addEventListener('abort', hangup, { once: true });
    let result: SecretImportSummary | undefined;
    let file: ExportedFile | undefined;
    let kept: LeftExport | undefined; // the file Autark took and could not delete: "Delete it" takes it by device and inode
    const folders = await exportFolders(ctx, env);
    const since = Date.now();
    try {
      const outcome = await runGuidedExport({
        folders, browser: source.browser, since, signal: mine.signal,
        taken: (one, same) => { const cloud = cloudOf(env, one.path); file = { ...one, ...(cloud ? { cloud } : {}) }; kept = one.kept ? same : undefined; },
        launch: () => (env.launch ?? ((one) => launchBrowser(one, env.platform)))(source),
        take: async (parsed, fileName) => { result = startReview(ctx.services, await importParsed(ctx.services.secrets, parsed, { fileName, now: ctx.services.clock.now(), fromBrowser: true }), check); },
      });
      // every plaintext CSV that is still there, after any outcome – one that arrived and was not imported, a second export, the
      // file that could not be deleted (it may no longer pass the header check after the wipe): the panel names them
      const files = [...(kept ? [kept] : []), ...leftExports(folders, since).filter((one) => one.path !== kept?.path)];
      if (files.length && waiting === mine) named = { folders, since, files };
      const left = files.map((one) => one.path);
      const cloud = cloudAmong(env, left);
      return { outcome, ...(result ? { result } : {}), ...(file ? { file } : {}), ...(left.length ? { left } : {}), ...(cloud ? { cloud } : {}) } satisfies GuidedResult<SecretImportSummary>;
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
    const done = deleteLeftExports(named.folders, named.since, named.files);
    const cloud = cloudAmong(envOf(ctx), [...done.deleted, ...done.left]);
    if (!done.left.length) named = undefined;
    return { ...done, ...(cloud ? { cloud } : {}) };
  });
}

export function register(table: HandlerTable): void {
  registerBrowserImport(table, thisPc);
}
