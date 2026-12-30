package com.teydralab.autark.android.phonepc;

import android.app.Activity;
import android.content.Context;
import com.teydralab.autark.android.relay.PhoneConnection;
import java.util.Map;
import java.util.function.Consumer;

/**
 * The Play build's half of src/site's PhonePc: nothing. Play forbids apps to fetch programs, and the phone's Linux is fetched.
 * Owns: the same calls, empty. Never: a class, permission, asset or address of the phone's PC in the Play build.
 */
public final class PhonePc {
    private PhonePc() {}

    public static void listen(Runnable listener) {}
    public static void unlisten(Runnable listener) {}
    /** Null: the page shows no row. */
    public static Map<String, Object> state(Context context, String company) { return null; }
    public static void on(Context context, String company, String phone, String joinCode) {}
    public static void off(Context context, String company) {}
    public static void halt(Context context) {}
    public static boolean wanted(Context context) { return false; }
    public static boolean lives(Context context) { return false; }
    public static void remove(Context context, String company) {}
    public static void back(Context context) {}
    public static void opened(Context context) {}
    public static void forget(Context context, String company) {}
    public static final String HOST = "host";
    public static String notice(Context context, int id) { return null; }
    public static void view(Context context, String company) {}
    public static void get(Context context, String company, String program) {}
    public static void licences(Context context) {}
    /** Null: the start screen offers no company without a PC. */
    public static String offer(Context context, boolean adding) { return null; }
    public static String creation(Context context, int user) { return null; }
    public static boolean prepare(Context context, int user, String name, String company) { return false; }
    public static void ask(Activity activity, Runnable yes) {}
    public static PhoneConnection.Pairing own(Context context, Consumer<PhoneConnection.Paired> done) { return new PhoneConnection.Pairing(); }
    public static void dropped(Context context) {}
    public static void added(Context context, String id, PhoneConnection.Paired paired) {}
    public static boolean isOwn(Context context, String company) { return false; }
    public static String question(String name, int pcs) { return null; }
    public static void agreed(Context context, String company) {}
}
