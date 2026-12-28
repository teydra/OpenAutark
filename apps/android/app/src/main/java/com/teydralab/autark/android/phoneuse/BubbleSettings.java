// Owns: storage for the single lock-screen row in the bubble's gear strip. TodoButton checks who tapped it.
// Never: a separate screen or an independent choice for calls.
package com.teydralab.autark.android.phoneuse;

import android.content.SharedPreferences;

final class BubbleSettings {
    private BubbleSettings() {}

    /** The lock-screen choice as it holds (null until the person chose: BubbleLock.mode). */
    static String choice(SharedPreferences place) { return BubbleLock.choice(place.getString(BubbleLock.KEY, null), place.getBoolean(BubbleLock.OLD_EAR, true)); }

    /** The person chose: from now on only that counts. */
    static void choose(SharedPreferences place, String value) { place.edit().putString(BubbleLock.KEY, value).remove(BubbleLock.OLD_EAR).remove(BubbleLock.OLD_CALLS).apply(); }
}
