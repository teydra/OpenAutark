// RPC handlers: "Find browser passwords" (owner 09.12.2026; Settings › Secrets and the first-run card). secrets.browserSources
// lists the browsers on this PC (a direct one with its login count – counted, nothing unlocked); secrets.browserImport reads
// the direct sources the person ticked into the vault, once per source through the one import path (secrets/import.ts
// importParsed) and answers one SecretImportSummary each – the panel joins their importLine like the lines of several files;
// secrets.browserExport runs the guided export of one browser (open its export page, take the CSV from Downloads, import,
// delete it) and ends when the file is imported, the person cancelled (secrets.browserCancel) or the wait is over.
// Gated like secrets.export (person-secure, secure): the person's own click starts a read – these are no agent tools
// (tools/builtin/secrets.ts has none of them; test/unit/secrets/browser-import.test.ts keeps it so).
// Owns: param checks and the call order. Never: returns or logs a value (counts and names only).

import path from 'node:path';
import { WorkforceError } from '../../../shared/errors.ts';
import type { BrowserSource, GuidedOutcome } from '../../../shared/model/browser-export.ts';
import type { SecretImportSummary } from '../../../shared/model/security.ts';
import { launchBrowser, runGuidedExport } from '../../secrets/browser-export-guided.ts';
import { findSource, listBrowserSources, readSource, thisPc, type BrowserImportEnv } from '../../secrets/browser-import.ts';
import { scanBrowsers } from '../../secrets/browser-scan.ts';
import { importParsed, startReview } from '../../secrets/import.ts';
import { bad, id, ids, input } from '../params.ts';
import type { HandlerTable } from '../table.ts';

/** The PC's browsers plus the seams a test or a proof sets: the Downloads folder and how the page is opened. */
export interface BrowserRpcEnv extends BrowserImportEnv {
  downloads?: string;
  launch?: (source: BrowserSource) => Promise<void>;
}

export function registerBrowserImport(table: HandlerTable, envOf: () => BrowserRpcEnv): void {
  /** The guided export that waits now (one at a time; a new one ends the older). */
  let waiting: AbortController | undefined;

  table.add('secrets.browserSources', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: 'the browsers and profiles on this PC the person can take saved passwords from (direct: read here, with a login count; guided: the browser exports a file). Never a value.', properties: {}, additionalProperties: false,
  } }, () => listBrowserSources(envOf()));

  table.add('secrets.browserImport', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: 'reads the direct browser sources `ids` names into the catalog (one import per source; the Manager gets a review task each). Returns the summaries – counts and names, never a value.',
    properties: { ids: { type: 'array', items: { type: 'string' }, maxItems: 40 } }, required: ['ids'], additionalProperties: false,
  } }, async (params, ctx) => {
    const wanted = ids(input(params), 'ids', 40);
    const env = envOf();
    const direct = scanBrowsers(env).filter((source) => source.method === 'direct' && wanted.includes(source.id));
    if (direct.length !== wanted.length) bad('ids', 'ids of browsers that can be read here (secrets.browserSources)');
    const results: SecretImportSummary[] = [];
    for (const source of direct) {
      const parsed = await readSource(env, source);
      results.push(startReview(ctx.services, await importParsed(ctx.services.secrets, parsed, { now: ctx.services.clock.now() })));
    }
    return { results };
  });

  table.add('secrets.browserExport', { agent: 'person-secure', secure: true, params: {
    type: 'object', description: 'the guided export of one browser: opens its export page, waits for the exported CSV in Downloads (only one written after this call), imports it and deletes it. Ends when imported, cancelled or after 10 minutes. Never a value.',
    properties: { id: { type: 'string', maxLength: 128 } }, required: ['id'], additionalProperties: false,
  } }, async (params, ctx) => {
    const env = envOf();
    const source = findSource(env, id(input(params)), 'guided');
    if (!source) throw new WorkforceError('not_found', 'That browser was not found on this PC.');
    waiting?.abort();
    const mine = new AbortController();
    waiting = mine;
    const hangup = () => mine.abort();
    ctx.signal.addEventListener('abort', hangup, { once: true });
    let result: SecretImportSummary | undefined;
    try {
      const outcome: GuidedOutcome = await runGuidedExport({
        downloads: env.downloads ?? path.join(env.home, 'Downloads'), since: Date.now(), signal: mine.signal,
        launch: () => (env.launch ?? ((one) => launchBrowser(one, env.platform)))(source),
        take: async (parsed, fileName) => { result = startReview(ctx.services, await importParsed(ctx.services.secrets, parsed, { fileName, now: ctx.services.clock.now() })); },
      });
      return { outcome, ...(result ? { result } : {}) };
    } catch (error) {
      if (error instanceof WorkforceError) throw error;
      throw new WorkforceError('bad_request', (error as Error).message);
    } finally {
      ctx.signal.removeEventListener('abort', hangup);
      if (waiting === mine) waiting = undefined;
    }
  });

  table.add('secrets.browserCancel', { agent: 'person-secure', secure: true, params: { type: 'object', description: 'stops the guided export that is waiting for its file.', properties: {}, additionalProperties: false } }, () => {
    waiting?.abort();
    return { ok: true };
  });
}

export function register(table: HandlerTable): void {
  registerBrowserImport(table, thisPc);
}
