// Owns: why the list of this phone's users cannot be used, or a change of it was not made, in the words the iPhone has for the same.
package com.teydralab.autark.android.person;

public final class UsersError extends PersonError {
    private static final long serialVersionUID = 1L;

    /** LOST: there was a list and it is gone. NEWER: a later version of Autark wrote it. These and DAMAGED leave everything as it is. */
    public enum Why {
        LOST("conflict", "The list of users is gone from this phone."),
        DAMAGED("conflict", "The list of users on this phone is damaged."),
        NEWER("conflict", "A newer version of Autark wrote the list of users. Update Autark on this phone."),
        NO_NAME("bad_request", "Enter a name."),
        NO_PICTURE("bad_request", "This picture can't be used."),
        NO_USERS("conflict", "There are no users on this phone yet."),
        HAS_USERS("conflict", "There are users on this phone already."),
        NO_SUCH_USER("not_found", "This user is not on this phone."),
        CHANGED("conflict", "The companies on this phone have changed. Check them again."),
        ANOTHERS("conflict", "This company belongs to another user of this phone."),
        NOT_THEIRS("conflict", "This user does not have this company."),
        STILL_THERE("conflict", "This company is still on this phone.");

        private final String code;
        private final String says;
        Why(String code, String says) { this.code = code; this.says = says; }
    }

    public final Why why;

    UsersError(Why why) { super(why.code, why.says); this.why = why; }
}
