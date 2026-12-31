// Owns: whether the person agreed to the in-app disclosure for phone use (UseDisclosure), and whether this phone has what it needs
// (the control add-on, HandKit). Phone use stays off in every way –
// no "ready", no steps, no enable prompt – until the agreement is stored. Never: agrees by itself.
package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import android.content.SharedPreferences;
import com.teydralab.autark.android.HandFetch;

public final class UseConsent {
    /** The stored agreement's version: raised in ConsentRule when the disclosure's meaning changes, then everyone is asked again. */
    static final int VERSION = ConsentRule.VERSION;
    private static final String KEY = "disclosureAgreed";

    private UseConsent() {}

    private static SharedPreferences preferences(Context context) {
        return context.getApplicationContext().getSharedPreferences("phone-use-disclosure", Context.MODE_PRIVATE);
    }

    /** Whether the control add-on is on this phone: without it the switch for phone use does not exist. */
    public static boolean available(Context context) { return HandKit.installed(context); }

    /** Whether this app can bring the person to phone use: the add-on is there, or it can fetch it (not in Google Play's app). */
    public static boolean possible(Context context) { return HandFetch.BUILT || available(context); }

    public static boolean agreed(Context context) { return ConsentRule.counts(preferences(context).getInt(KEY, 0)); }

    static void agree(Context context) { preferences(context).edit().putInt(KEY, VERSION).apply(); }

}
