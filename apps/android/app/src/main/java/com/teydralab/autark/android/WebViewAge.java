// Owns: whether this phone's WebView can show Autark's page, where its update comes from, and the words for both (3.1.59;
// host test WebViewAgeTest). The version is the engine's own, "Chrome/NN" in the user agent: a maker's package counts its
// versions its own way. What cannot be read never blocks: the page is tried as before.
// Never: Android calls (WebViewScreen), the page's own fallbacks for older engines (ui/lib/older-webview.ts).
package com.teydralab.autark.android;

import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class WebViewAge {
    /** The first engine that can read the page's script at all (`??=`, Chrome 85); from here on older-webview.ts fills in
     *  what is missing. Raise it only when the page really stops starting there. */
    static final int LOWEST = 85;
    static final String GOOGLE = "com.google.android.webview";
    private static final Pattern ENGINE = Pattern.compile("\\bChrome/(\\d{1,4})\\.");

    private static final Pattern LEADING = Pattern.compile("^(\\d{1,4})\\.");

    private WebViewAge() {}

    /** The engine's major version, 0 when the user agent names none. */
    static int version(String agent) {
        Matcher found = ENGINE.matcher(agent == null ? "" : agent);
        return found.find() ? Integer.parseInt(found.group(1)) : 0;
    }

    static boolean tooOld(String agent) {
        int version = version(agent);
        return version > 0 && version < LOWEST;
    }

    /** Whether a call can start on this phone: its page needs the WebView. `installed`: the WebView package's own version,
     *  null when Android names none. From LOWEST on that number is enough, so nothing is loaded for a ring. A lower one may be
     *  a maker's own count, and none may be a WebView just being replaced: then the engine itself is asked (`agent`, null when
     *  it cannot start). */
    static boolean takesCalls(String installed, Supplier<String> agent) {
        Matcher number = LEADING.matcher(installed == null ? "" : installed);
        if (number.find() && Integer.parseInt(number.group(1)) >= LOWEST) return true;
        String engine = agent.get();
        return engine != null && !tooOld(engine);
    }

    /** Google's own packages, their beta, dev and canary too, have a page in Google Play; com.android.webview and a maker's own come with the system. */
    static boolean inPlay(String provider) { return provider != null && (provider.equals(GOOGLE) || provider.startsWith(GOOGLE + ".") || chrome(provider)); }

    private static boolean chrome(String provider) { return provider != null && (provider.equals("com.android.chrome") || provider.startsWith("com.chrome.")); }

    /** Android 8 and 9 show pages with Chrome itself. */
    static String name(String provider) { return chrome(provider) ? "Chrome" : "Android System WebView"; }

    /** version 0: there is none, or it is turned off. */
    static String title(String provider, int version) { return name(provider) + (version == 0 ? " is missing" : " is too old"); }

    static String reason(String provider, int version) {
        String shows = "Autark shows its pages with " + name(provider) + ". ";
        return shows + (version == 0 ? "On this phone it is missing or turned off." : "This phone has version " + version + ", and Autark needs " + LOWEST + " or newer.");
    }

    /** What to do; `play`: the button opens its page in Google Play, else Android's system update. */
    static String step(int version, boolean play) {
        String back = " Then come back, and Autark opens by itself.";
        if (play) return (version == 0 ? "Install it in Google Play or turn it on there." : "Update it in Google Play.") + back;
        if (version == 0) return "If it is turned off, turn it on under Settings › Apps. If it isn't there, install the newest system update." + back + " If neither helps, Autark can't run on this phone.";
        return "On this phone it comes with Android's own updates. Install the newest system update." + back + " If there is no newer one, Autark can't run on this phone.";
    }

    static String button(int version, boolean play) { return play ? version == 0 ? "Open Google Play" : "Update" : "Open system update"; }
}
