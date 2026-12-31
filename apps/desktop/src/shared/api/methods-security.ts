// RPC contract part: money (spend journal) and secrets. Handlers: runtime/rpc/handlers/security.ts.
// Merged into Methods by module augmentation. Owns: these method shapes. Never: behaviour.

import type { SecretExportSummary, SecretFolder, SecretImportSummary, SecretInfo, SecretInputLog, SpendList } from '../model/security.ts';
import type { BrowserSource } from '../model/browser-export.ts';

declare module '../api/methods.ts' {
  interface Methods {
    // ----------------------------------------------------------------- money, secrets
    /** What agents bought (spend.note, priced app tools), from this PC's journal. The owner, a secure device or a CEO. */
    'spend.list': { params: void; result: SpendList };
    'secrets.list': { params: void; result: SecretInfo[] };
    /** `description` = its purpose (B-044); a new `id` (PC only) stores the value of a metadata file that has none yet. */
    'secrets.save': { params: { id?: string; label: string; kind: SecretInfo['kind']; value?: string; hint?: string; route?: string; tags?: string[]; description?: string; source?: string }; result: SecretInfo };
    /** The PC, or the owner's phone over a secure link (permissions): deletes a secret – or the file of a metadata entry without a value – and its file <data>/secrets/<id>.md. */
    'secrets.delete': { params: { id: string }; result: { ok: true } };
    /** 29.10.2026: imports a password export (browser or password-manager CSV, Bitwarden JSON) or the secrets of a .env or flat JSON file (plain settings skipped) into the catalog; the top Manager gets a task to describe them. Never returns a value. */
    'secrets.import': { params: { text: string; fileName?: string }; result: SecretImportSummary };
    /** Owner 04.11.2026, PC only: writes the entries `ids` names (a single secret, a login or card; all when absent) with their values into one CSV (~/Downloads/autark-secrets-<date>.csv, mode 0600) that secrets.import reads back. Returns the path and counts, never a value. */
    'secrets.export': { params: { ids?: string[] } | void; result: SecretExportSummary };
    /** B-044, 'permissions': the metadata files without a stored value ("value missing") and the files' quiet notices. */
    'secrets.folder': { params: void; result: SecretFolder };
    /** owner 06.12.2026: an input recording's status and who recorded or replayed it when, on which device, with what result. */
    'secrets.inputLog': { params: { id: string }; result: SecretInputLog };
    /** 15.12.2026, Trust AI mode only: the browsers on this PC with a saved-password store, and how many logins each holds. Never a value. */
    'secrets.browserSources': { params: void; result: BrowserSource[] };
    /** 15.12.2026, Trust AI mode only: imports the ticked sources' logins (host only) into the catalog and starts the review. */
    'secrets.browserImport': { params: { ids: string[] }; result: { results: SecretImportSummary[] } };
  }
}

export {};
