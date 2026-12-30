// The door of the company proofs shared by the runtime (identity-sync P5, 30.11.2026): the two
// codes (Company ID, Personal ID), the certificate, signed list rows and removals, the sealed grant a new device gets,
// the single-use join code (invite.ts) and what a joining phone says about itself (about.ts).
// The meeting server keeps its own copy of the codes and the certificate check (services/remote-relay/src/protocol.ts).
// Owns: what the rest of the app may use of shared/company. Never: keys, storage or trust decisions.

export { CUT_LINK, codeLink, companyIdMatches, companyIdOf, isCompanyQr, isNewCompanyId, isPairText, newCompanyIdOf, pairText, personalIdOf, readAddress, readCode, readPairCode, roleText, type PairCode } from './codes.ts';
export {
  GRANT_MAX, LEAVE_KEYS_MAX, ROLE_COUNT_MAX, addOk, addText, backOk, backText, certOk, certText, goneOk, goneText, leaveOk, leaveText, openGrant, removalOk, removalText, roleWordOk, roleWordText, rowOk, rowText, sealGrant, sealedLength,
  type Back, type Cert, type Gone, type Leave, type Removal, type RoleWord, type RowBody, type RowDevice, type RowUser, type SignedRow,
} from './proofs.ts';
export { HAVE_MAX, isHave, isMark, markOf, openAbout, readAbout, sealAbout, type About } from './about.ts';
export {
  INVITE_TTL_MS, bindOf, inviteIdOf, inviteText, inviteVerifierOf, isInvite, openInvite, readInvite, sealInvite, type InviteCode,
} from './invite.ts';
