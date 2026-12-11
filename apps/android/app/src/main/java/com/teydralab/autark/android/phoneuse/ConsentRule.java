// Owns: which version of the phone-use disclosure the person agreed to, and whether an agreement stored earlier still counts.
// Pure rule, no Android classes, so a host test can prove it. Never: stores or reads anything (UseConsent does).
package com.teydralab.autark.android.phoneuse;

final class ConsentRule {
    /**
     * Raise when the disclosure's meaning changes: everyone is asked again.
     * 1: "nothing is read in the background". 2 (0.3.53): arriving notifications are kept in memory for the AI (Messages).
     */
    static final int VERSION = 2;

    private ConsentRule() {}

    /** An agreement counts only when it was stored at this version or a newer one; 0 means never agreed. */
    static boolean counts(int stored) { return stored >= VERSION; }
}
