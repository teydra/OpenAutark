// Owns: this app's mark on the intents it sends to its own MainActivity: the bubble's call (phoneuse/TodoButton) and a ring's Accept
// (CallNotice). A random value in the app's private storage, so a notice that outlives the process still carries the right one, and a
// second one that is new in each intent and counts once (UsedOnce). An intent without them, the same one a second time (Android starts a
// task again with the intent it began with, e.g. after an app update), and one that Recents starts again open the place they name and
// nothing more (PhoneRoutes.opened). Never: logs the mark or hands it to the page.
package com.teydralab.autark.android;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;

public final class OwnIntent {
    private static final String EXTRA = "own", KEY = "mark", USED = "used";

    private OwnIntent() {}

    /** `intent` with this app's mark; only for an intent that names this app's own component. */
    public static Intent mark(Context context, Intent intent) { return intent.putExtra(EXTRA, value(context) + "." + random(8)); }

    /** Whether this app sent `intent` itself for this start. The mark is taken off: it counts once. */
    static boolean take(Context context, Intent intent) {
        String mark = intent.getStringExtra(EXTRA);
        if (mark == null) return false;
        intent.removeExtra(EXTRA);
        int dot = mark.indexOf('.');
        if (dot <= 0 || !MessageDigest.isEqual(mark.substring(0, dot).getBytes(StandardCharsets.UTF_8), value(context).getBytes(StandardCharsets.UTF_8))) return false;
        boolean first = first(context, mark.substring(dot + 1)); // a start from Recents uses it up as well
        return first && (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0;
    }

    /** What take would say, with the mark left on: a cold start asks which company it is for before the page opens. */
    static boolean marked(Context context, Intent intent) {
        String mark = intent.getStringExtra(EXTRA);
        int dot = mark == null ? -1 : mark.indexOf('.');
        return dot > 0 && MessageDigest.isEqual(mark.substring(0, dot).getBytes(StandardCharsets.UTF_8), value(context).getBytes(StandardCharsets.UTF_8))
                && !UsedOnce.has(kept(context).getString(USED, ""), mark.substring(dot + 1)) && (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) == 0;
    }

    /** Whether this one was never used before; from now on it was. */
    private static synchronized boolean first(Context context, String one) {
        SharedPreferences kept = kept(context);
        String used = kept.getString(USED, "");
        kept.edit().putString(USED, UsedOnce.with(used, one)).apply();
        return !UsedOnce.has(used, one);
    }

    private static SharedPreferences kept(Context context) { return context.getApplicationContext().getSharedPreferences("own_intent", Context.MODE_PRIVATE); }

    private static synchronized String value(Context context) {
        SharedPreferences kept = kept(context);
        String mark = kept.getString(KEY, null);
        if (mark != null) return mark;
        mark = random(16);
        kept.edit().putString(KEY, mark).apply();
        return mark;
    }

    private static String random(int bytes) {
        byte[] random = new byte[bytes];
        new SecureRandom().nextBytes(random);
        StringBuilder text = new StringBuilder();
        for (byte one : random) text.append(String.format(java.util.Locale.ROOT, "%02x", one));
        return text.toString();
    }
}
