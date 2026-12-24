package com.teydralab.autark.android.code;

import android.app.Activity;
import android.content.Context;
import com.teydralab.autark.android.relay.PageLink;
import java.util.Map;

/**
 * The Play build's half of src/site's AgentCode: nothing. Google Play does not allow an app that runs code it was sent.
 * Owns: the same calls, empty. Never: a script engine, class, permission or component of the code field in the Play build.
 */
public final class AgentCode {
    private AgentCode() { }

    public static boolean available(Context context) { return false; }
    public static void open(Activity activity, String device) { }
    /** The PC hears that this app has no such way. */
    public static void request(Context context, String device, Map<String, Object> request, PageLink.Reply reply) {
        reply.error("unavailable", "Code runs only in the Autark app from openautark.com; the edition from Google Play has no code field.");
    }
    public static void finished(String device, String job) { }
    public static void end(String device) { }
    public static void stopped() { }
    public static void off(Context context, String device) { }
}
