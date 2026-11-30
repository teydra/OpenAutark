// The door of the company proofs shared by the runtime and the iPhone web app (identity-sync P5, 30.11.2026): the two
// codes (Company ID, Personal ID), the certificate, signed list rows and removals, and the sealed grant a new device gets.
// The meeting server keeps its own copy of the codes and the certificate check (services/remote-relay/src/protocol.ts).
// Owns: what the rest of the app may use of shared/company. Never: keys, storage or trust decisions.

export { CODE_LENGTH, codeOf, codeLink, companyIdOf, fingerprintOfKey, formatCode, personalIdOf, readCode, roleText } from './codes.ts';
export {
  certOk, certText, openGrant, removalOk, removalText, rowOk, rowText, sealGrant,
  type Cert, type CertBody, type Removal, type RowBody, type RowDevice, type RowUser, type SignedRow,
} from './proofs.ts';
