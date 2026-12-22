package com.teydralab.autark.android.phonepc;

import android.content.Context;
import java.util.Map;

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
    public static void off(Context context) {}
    public static void halt(Context context) {}
    public static boolean wanted(Context context) { return false; }
    public static void remove(Context context) {}
    public static void opened(Context context) {}
    public static void forget(Context context, String company) {}
    public static void get(String program) {}
    public static void licences(Context context) {}
}
