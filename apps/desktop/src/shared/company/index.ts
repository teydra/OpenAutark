// The door of the company proofs shared by the runtime (identity-sync P5, 30.11.2026): the two
// codes (Company ID, Personal ID), the certificate, signed list rows and removals, the sealed grant a new device gets,
// and the single-use join code (invite.ts).
// The meeting server keeps its own copy of the codes and the certificate check (services/remote-relay/src/protocol.ts).
// Owns: what the rest of the app may use of shared/company. Never: keys, storage or trust decisions.

export { codeLink, companyIdOf, personalIdOf, readAddress, readCode, roleText } from './codes.ts';
export {
  GRANT_MAX, LEAVE_KEYS_MAX, certOk, certText, leaveOk, leaveText, openGrant, removalOk, removalText, rowOk, rowText, sealGrant, sealedLength,
  type Cert, type Leave, type Removal, type RowBody, type RowDevice, type RowUser, type SignedRow,
} from './proofs.ts';
export {
  INVITE_TTL_MS, bindOf, bindsTo, inviteIdOf, inviteText, inviteVerifierOf, isInvite, openInvite, readInvite, sealInvite, type InviteCode,
} from './invite.ts';
