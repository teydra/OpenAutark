// Owns: the one line about Samsung's Auto Blocker (5I1, Lukas's answer to the owner's blocked install: "no Google Play account
// needed – the block is Samsung's Auto Blocker"). Samsung phones from One UI 6 (Android 14) on can have Auto Blocker on, which
// greys out "Install unknown apps" and refuses every app that is not from a store – also Autark's own update. The update line
// says where to switch it off when Android asks for the switch or refused the install. Pure, so a host test pins it.
// Never: Android classes, or the hint on a phone that has no Auto Blocker.
package com.teydralab.autark.android;

import java.util.Locale;

public final class InstallHint {
    private InstallHint() {}

    /** The sentence, where to switch Auto Blocker off. */
    public static final String AUTO_BLOCKER = "On a Samsung phone switch off Auto Blocker first (Settings › Security and privacy › Auto Blocker), then install.";

    /** True for a phone that may have Auto Blocker: a Samsung on Android 14 (API 34) or newer. */
    public static boolean autoBlocker(String manufacturer, int sdk) {
        return manufacturer != null && manufacturer.toLowerCase(Locale.ROOT).contains("samsung") && sdk >= 34;
    }

    /** `line` with the Auto Blocker sentence after it on such a phone, else `line` as it is. */
    public static String withHint(String line, String manufacturer, int sdk) {
        return autoBlocker(manufacturer, sdk) ? line + " " + AUTO_BLOCKER : line;
    }
}
