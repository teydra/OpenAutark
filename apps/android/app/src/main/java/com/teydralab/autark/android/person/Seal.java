// Owns: how the private half of the person's key is sealed for the disk (KeystoreSeal in the app).
// Never: a key in an error or a log.
package com.teydralab.autark.android.person;

public interface Seal {
    /** The way it seals; what was sealed another way cannot be opened by it. */
    String id();
    byte[] seal(byte[] plain) throws Exception;
    /** Fails when it does not open right now. Elsewhere: it was sealed on another phone, if the phone still says so a little later. */
    byte[] open(byte[] sealed) throws Exception;

    /** The phone says that it has nothing that could have sealed this. Said twice (PersonStore), the record came from another phone. */
    final class Elsewhere extends Exception {
        private static final long serialVersionUID = 1L;
        public Elsewhere() { super("sealed on another phone"); }
    }
}
