// Owns: a record that cannot be used, with why. What happens then the person decides (Speaker.startOver).
package com.teydralab.autark.android.person;

public final class RecordError extends PersonError {
    private static final long serialVersionUID = 1L;

    /** LOST: there was a record and it is gone. NEWER: a later version of Autark wrote it. */
    public enum Unusable {
        LOST("The list of your devices is gone from this phone."),
        DAMAGED("The list of your devices on this phone is damaged."),
        NEWER("A newer version of Autark wrote the list of your devices. Update Autark on this phone.");

        private final String says;
        Unusable(String says) { this.says = says; }
    }

    public final Unusable is;

    RecordError(Unusable is) { super("conflict", is.says); this.is = is; }
}
