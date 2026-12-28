// The phones island's door (identity-sync P8, 30.11.2026): a phone links like a PC – the same handshake, channel and frame
// set – and its calls run with the scope its row gives, never a token.
// - link.ts – each phone's link: its channels (tunnel, direct), one RPC connection, calls to it, the beat.
// - scope.ts – the scope of a phone from the devices list (its user, the relation to this device's user), and whether the
//   company let it go.
// rendezvous/phone.ts accepts the channels and hands them here; the mesh routes devices.call for a linked phone here.
// Owns: this door. Never: anything of its own.

export { BEAT_MS, PhoneLinks, type PhoneLinksDeps } from './link.ts';
export { phoneGone, phoneHeld, phoneRemoved, phoneScope, type ScopeDeps } from './scope.ts';
