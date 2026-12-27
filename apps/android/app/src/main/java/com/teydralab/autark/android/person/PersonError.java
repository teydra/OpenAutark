// Owns: a step of My ID that was refused, in words the person may read. `code` is the word the PC uses for the same (shared/errors.ts).
// Never: a key, a digit, a name, or why a key did not open.
package com.teydralab.autark.android.person;

public class PersonError extends RuntimeException {
    private static final long serialVersionUID = 1L;
    /** conflict | unavailable | bad_request | forbidden | not_found */
    public final String code;

    PersonError(String code, String message) { super(message); this.code = code; }

    static PersonError refuse(String message) { return new PersonError("conflict", message); }

    /** The key does not open now; nothing was changed. */
    static PersonError shut() { return new PersonError("unavailable", "The key of this device can't be opened right now. Try again in a minute."); }
}
