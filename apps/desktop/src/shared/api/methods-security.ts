// RPC contract part: money (spend journal) and secrets. Handlers: runtime/rpc/handlers/security.ts.
// Merged into Methods by module augmentation. Owns: these method shapes. Never: behaviour.

import type { BrowserSource, DeletedLeft, ExportedFile, GuidedResult, LeftFiles, RefusedFile } from '../model/browser-export.ts';
import type { SecretExportSummary, SecretFolder, SecretImportSummary, SecretInfo, SecretInputLog, SpendEntry } from '../model/security.ts';

declare module '../api/methods.ts' {
  interface Methods {
    // ----------------------------------------------------------------- money, secrets
    'spend.list': { params: { agentId?: string; since?: number } | void; result: SpendEntry[] };
    'secrets.list': { params: void; result: SecretInfo[] };
    /** `description` = its purpose (B-044); a new `id` (PC only) stores the value of a metadata file that has none yet. */
    'secrets.save': { params: { id?: string; label: string; kind: SecretInfo['kind']; value?: string; hint?: string; route?: string; tags?: string[]; description?: string }; result: SecretInfo };
    /** The PC, or the owner's phone over a secure link (permissions): deletes a secret – or the file of a metadata entry without a value – and its file <data>/secrets/<id>.md. */
    'secrets.delete': { params: { id: string }; result: { ok: true } };
    /** 29.10.2026: imports a password export (browser or password-manager CSV, Bitwarden JSON) or the secrets of a .env or flat JSON file (plain settings skipped) into the catalog; the top Manager gets a task to describe them. Never returns a value. */
    'secrets.import': { params: { text: string; fileName?: string }; result: SecretImportSummary };
    /** Owner 04.11.2026, PC only: writes the entries `ids` names (a single secret, a login or card; all when absent) with their values into one CSV (~/Downloads/autark-secrets-<date>.csv, mode 0600) that secrets.import reads back. Returns the path and counts, never a value. */
    'secrets.export': { params: { ids?: string[] } | void; result: SecretExportSummary };
    /** 09.12.2026, the person's own step in every mode ("Find browser passwords"): the browsers and profiles on this PC by name – direct ones (read after the person picks them), guided ones with their export page. Opens no database, counts nothing. Never a value. */
    'secrets.browserSources': { params: void; result: BrowserSource[] };
    /** The direct sources `ids` names into the catalog, one import (and one summary) per source. Never a value. */
    'secrets.browserImport': { params: { ids: string[]; check?: boolean }; result: { results: SecretImportSummary[] } };
    /** One browser's guided export: opens its export page, takes the CSV that appears in Downloads, imports and deletes it; ends when done, cancelled or after 10 minutes; when nothing was imported `left` names the export CSVs still in Downloads. */
    'secrets.browserExport': { params: { id: string; check?: boolean }; result: GuidedResult<SecretImportSummary> };
    'secrets.browserCancel': { params: void; result: { ok: true } };
    /** The person's "Delete it": deletes the export files the last cancelled or timed-out export named in `left`. */
    'secrets.browserDeleteLeft': { params: void; result: DeletedLeft };
    /** After an export that did not end cleanly (Autark was closed while it waited): the password export files still in the person's folders – paths only. */
    'secrets.browserLeft': { params: void; result: LeftFiles };
    /** The person's "Import and delete": the file they chose (`path`) or the export files just named – imported when a browser's password export header is its first line, then deleted. */
    'secrets.browserTake': { params: { path?: string; check?: boolean }; result: { results: SecretImportSummary[]; files: ExportedFile[]; refused?: RefusedFile[]; left?: string[] } };
    /** B-044, 'permissions': the metadata files without a stored value ("value missing") and the files' quiet notices. */
    'secrets.folder': { params: void; result: SecretFolder };
    /** owner 06.12.2026: an input recording's status and who recorded or replayed it when, on which device, with what result. */
    'secrets.inputLog': { params: { id: string }; result: SecretInputLog };
    'secrets.inputApprove': { params: { id: string }; result: SecretInputLog };
  }
}

export {};
