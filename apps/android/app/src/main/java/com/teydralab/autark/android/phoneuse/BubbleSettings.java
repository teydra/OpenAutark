// Owns: storage for the single lock-screen row in the bubble's gear strip and for a yes to its question (BubbleLock.QUESTION).
// TodoButton checks who tapped. Never: a separate screen or an independent choice for calls.
package com.teydralab.autark.android.phoneuse;

import android.content.SharedPreferences;

final class BubbleSettings {
    private BubbleSettings() {}

    /** The lock-screen choice as it holds (BubbleLock.choice). */
    static String choice(SharedPreferences place) { return BubbleLock.choice(place.getString(BubbleLock.KEY, null), place.getBoolean(BubbleLock.OLD_EAR, true)); }

    /** The person chose: from now on only that counts. "lock_calls" was earlier apps' own answer for calls. */
    static void choose(SharedPreferences place, String value) { place.edit().putString(BubbleLock.KEY, value).remove(BubbleLock.OLD_EAR).remove("lock_calls").apply(); }
}
