// RPC handlers: "Find browser passwords" (owner 09.12.2026; Settings › Secrets and the first-run card). secrets.browserSources
// lists the browsers on this PC (a direct one with its login count – counted, nothing unlocked); secrets.browserImport reads
// the direct sources the person ticked into the vault, once per source through the one import path (secrets/import.ts
// importParsed) and answers one SecretImportSummary each – the panel joins their importLine like the lines of several files;
// secrets.browserExport runs the guided export of one browser (open it, take the CSV from Downloads, Documents or the
// Desktop, import, delete it, say where it was) and ends when the file is imported, the person cancelled (secrets.browserCancel) or the wait is over.
// Declared 'person' (the person's own step in EVERY mode, also Trust AI – security review 09.12.2026: "read all my browser
// passwords" is the one call an agent's `wf` must never make) and secure: only the person's click starts a read; these are no
// agent tools either (tools/builtin/secrets.ts has none of them; test/unit/secrets/browser-import.test.ts keeps it so).
// Nothing is copied before the click (the list is folder names), the copies live in <data>/tmp/browser-import, the sign-in
// check of the review task runs only when the person ticked it (`check`).
// Owns: param checks and the call order. Never: returns or logs a value (counts and names only).

import path from 'node:path';
import { WorkforceError } from '../../../shared/errors.ts';
import { keptLine, type BrowserSource, type ExportedFile, type GuidedResult } from '../../../shared/model/browser-export.ts';
import type { SecretImportSummary } from '../../../shared/model/security.ts';
import { browserTmpDir } from '../../secrets/browser-copy.ts';
import { launchBrowser, leftExports, runGuidedExport } from '../../secrets/browser-export-guided.ts';
import { findSource, listBrowserSources, readSource, thisPc, type BrowserImportEnv } from '../../secrets/browser-import.ts';
import { scanBrowsers } from '../../secrets/browser-scan.ts';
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
    const hangup = () => mine.abort();
    ctx.signal.addEventListener('abort', hangup, { once: true });
    let result: SecretImportSummary | undefined;
    let file: ExportedFile | undefined;
    const folders = await exportFolders(ctx, env);
    const since = Date.now();
    try {
      const outcome = await runGuidedExport({
        folders, browser: source.browser, since, signal: mine.signal,
        taken: (one) => { file = one; },
        launch: () => (env.launch ?? ((one) => launchBrowser(one, env.platform)))(source),
        take: async (parsed, fileName) => { result = startReview(ctx.services, await importParsed(ctx.services.secrets, parsed, { fileName, now: ctx.services.clock.now(), fromBrowser: true }), check); },
      });
      const left = outcome === 'imported' ? [] : leftExports(folders, since); // a plaintext CSV that arrived and was not imported: the panel names it
      return { outcome, ...(result ? { result } : {}), ...(file ? { file } : {}), ...(left.length ? { left } : {}) } satisfies GuidedResult<SecretImportSummary>;
    } catch (error) {
      if (error instanceof WorkforceError) throw error;
      const still = file?.kept ? ` ${keptLine(file.path)}` : ''; // the import failed and the plain-text file is still there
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
}

export function register(table: HandlerTable): void {
  registerBrowserImport(table, thisPc);
}
