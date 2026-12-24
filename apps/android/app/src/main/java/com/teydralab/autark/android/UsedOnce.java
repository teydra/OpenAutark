// Owns: which of the app's own one-time marks (OwnIntent) were used, as one line of text, the oldest first. After an app update Android
// can start a task again with the intent it began with, days later: its mark is in here then, and no call opens by itself.
// Pure, so a host test pins it (PhoneRoutesTest). Never: the app's secret.
package com.teydralab.autark.android;

final class UsedOnce {
    /** So many are remembered; one that comes back counts as the newest again. */
    static final int KEPT = 100;

    private UsedOnce() {}

    static boolean has(String used, String one) { return (" " + used + " ").contains(" " + one + " "); }

    /** `used` with `one` as the newest. */
    static String with(String used, String one) {
        String[] before = used.trim().isEmpty() ? new String[0] : used.trim().split(" ");
        StringBuilder text = new StringBuilder();
        int left = before.length + 1 - KEPT; // the oldest go
        for (String each : before) if (left-- <= 0 && !each.equals(one)) text.append(each).append(' ');
        return text.append(one).toString();
    }
}
