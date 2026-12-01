// Owns: the fail-closed order of a native chat removal whose encrypted rewrite can fail.
package com.teydralab.autark.android;

import java.util.function.BooleanSupplier;

final class OfflinePurge {
    private OfflinePurge() {}

    static boolean rewriteOrErase(BooleanSupplier journal, BooleanSupplier replaceAndVerify,
                                  BooleanSupplier settle, BooleanSupplier erase) {
        if (!journal.getAsBoolean()) {
            erase.getAsBoolean();
            return false; // no durable intent was confirmed
        }
        if (replaceAndVerify.getAsBoolean()) return settle.getAsBoolean();
        return erase.getAsBoolean(); // if this also fails, the journal remains and forbids access
    }
}
