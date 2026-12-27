// Owns: the shape of the signature check that a person's device list is judged with. The app always gives Signatures::fits; a test
// gives others. Never: checks anything itself.
package com.teydralab.autark.android.person;

public interface Verify {
    /** Ed25519 over the UTF-8 bytes of `text`; false for anything it cannot read. */
    boolean fits(byte[] key, String text, byte[] sig);
}
