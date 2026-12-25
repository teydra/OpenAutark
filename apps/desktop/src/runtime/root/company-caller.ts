// Which company of this PC sent a tool call (companies.tool). The call arrives with this company's own owner token, so by
// itself it says no more than the name it gives. On a PC with several users the sender therefore signs it with the token of
// its own runtime.json, for the company it goes to; this side reads that token in the folder the sender names – one of its
// own user's companies (local-users.ts), else there is nothing to compare – and checks the signature.
// Owns: that signature, its check and the answer to a company that is not there. Never: decides whose a company is
// (local-users.ts), or logs, returns or sends a token.

import { createHmac, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseRuntimeFile, RUNTIME_FILE, type CompanyEntry, type CompanyToolCall } from '../../shared/model/companies.ts';
import { companyFolder, listCompanies } from './companies.ts';
import { companiesOfUser, severalUsers } from './local-users.ts';
import type { App } from './person.ts';

/** What a call hears that this company does not take from its sender: the same as from a company that does not exist. */
export const NO_COMPANY = 'There is no such company on this PC (companies.list).';

type Signed = Pick<CompanyToolCall, 'name' | 'agentId' | 'runId' | 'callId'>;

/** The signature of the company in `from` for one call into the company in `to`; undefined while `from` has no readable runtime.json. */
function signature(from: string, to: string, call: Signed): string | undefined {
  try {
    const token = parseRuntimeFile(readFileSync(path.join(from, RUNTIME_FILE), 'utf8'))?.token;
    return token && createHmac('sha256', token).update(JSON.stringify([path.resolve(to), call.name, call.agentId, call.runId, call.callId ?? ''])).digest('hex');
  } catch { return undefined; }
}

/** What this company adds to a call into the one in `to`; nothing on a PC without several users. */
export function signedAs(app: App, to: string, call: Signed): Pick<CompanyToolCall, 'folder' | 'proof'> {
  if (!severalUsers(app)) return {};
  const folder = listCompanies(app).find((entry) => entry.current)?.folder;
  const proof = signature(app.dataDir, to, call);
  return folder && proof ? { folder, proof } : {};
}

/** The company of this company's own user that signed the call; undefined for any other sender. */
export function callerOf(app: App, call: CompanyToolCall): CompanyEntry | undefined {
  const caller = companiesOfUser(app).find((entry) => !entry.current && entry.folder === call.folder);
  const due = caller && signature(companyFolder(app, caller.id)!, app.dataDir, call);
  const given = Buffer.from(call.proof ?? '');
  return due && given.length === due.length && timingSafeEqual(given, Buffer.from(due)) ? caller : undefined;
}
