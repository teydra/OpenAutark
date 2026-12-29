// Owns: a device key as the handshake (PeerChannel) and the meeting server's registration (RelayLink) need it: the public
// half, somebody who signs, and the secret this key shares with another one (for the public relays, Finding). A company's key is a seed in the phone's settings (of); the key of My ID never leaves its
// keeper (person/Speaker), which signs what these two put before it.
// Never: hands out a private half, or puts one key in the place of the other.
package com.teydralab.autark.android.relay;

import com.teydralab.autark.android.relay.find.Roots;

public interface DeviceKey {
    /** The raw public key (32 bytes). */
    byte[] pub();

    byte[] sign(byte[] data);

    /** What this device and the one with that public key both can compute, and nobody else (find.Roots). */
    byte[] pairRoot(byte[] theirs);

    static DeviceKey of(byte[] seed) {
        byte[] pub = Crypto.ed25519Public(seed);
        return new DeviceKey() {
            @Override public byte[] pub() { return pub; }
            @Override public byte[] sign(byte[] data) { return Crypto.sign(seed, data); }
            @Override public byte[] pairRoot(byte[] theirs) { return Roots.pair(seed, theirs); }
        };
    }
}
