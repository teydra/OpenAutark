// Owns: stable identity comparison for a future automatic takeover; not call lifecycle.
// A takeover replaces the holder. Unknown identities are never evidence of the same person.
// IDs must be stable person IDs in the same namespace, not display names or device IDs.
export function mayTakeOver(holderPersonId: string | null | undefined, deviceOwnerPersonId: string | null | undefined): boolean {
  return typeof holderPersonId === 'string' && holderPersonId.length > 0 &&
    typeof deviceOwnerPersonId === 'string' && deviceOwnerPersonId.length > 0 &&
    holderPersonId === deviceOwnerPersonId;
}
