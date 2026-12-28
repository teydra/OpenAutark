package com.teydralab.autark.android.shell;

import android.app.Activity;
import android.content.Context;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PageLink;
import java.util.Map;

/**
 * The Play build's half of src/site's FullAccess: nothing. Google Play does not allow code that gains rights beyond an app's own.
 * Owns: the same calls, empty. Never: a class, permission or component of full access in the Play build.
 */
public final class FullAccess {
    private FullAccess() { }

    public static boolean available(Context context) { return false; }
    public static void open(Activity activity, String device) { }
    public static long used() { return 0; }
    /** The PC hears that this app has no such way. */
    public static void request(Context context, String device, Map<String, Object> request, PageLink.Reply reply) { reply.result(Json.map("state", "none")); }
    public static void end(String device) { }
    public static void stopped() { }
    public static void off(Context context, String device) { }
}
