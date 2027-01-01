// Owns: the control add-on as a package on this phone (module hand): is it there, and are its two switches on in Android's settings.
// Never: talks to it (HandDoor), installs it, or counts an app of another signature as ours.
package com.teydralab.autark.android.phoneuse;

import android.Manifest;
import android.content.ComponentName;
import android.content.ContentResolver;
import android.content.Context;
import android.content.pm.PackageManager;
import android.provider.Settings;

public final class HandKit {
    private static final String APP = "com.teydralab.autark.android", KIT = "com.teydralab.autark.hand";

    private HandKit() { }

    /** Each kind of the app has its own beside it, with the same ending (hand/build.gradle). */
    public static String name(Context context) {
        String own = context.getPackageName();
        return own.startsWith(APP) ? KIT + own.substring(APP.length()) : KIT;
    }

    public static boolean installed(Context context) {
        return context.getPackageManager().checkSignatures(context.getPackageName(), name(context)) == PackageManager.SIGNATURE_MATCH;
    }

    /** Its accessibility service, as Android's settings name it. */
    public static ComponentName hands(Context context) { return new ComponentName(name(context), KIT + ".Hand"); }

    /** Its notification listener. */
    public static ComponentName ears(Context context) { return new ComponentName(name(context), KIT + ".Ears"); }

    /** Android's own word: after a start of the app or an update the link is not there yet although the switch is on. */
    public static boolean handsOn(Context context) { return listed(context, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, hands(context)); }

    public static boolean earsOn(Context context) { return listed(context, "enabled_notification_listeners", ears(context)); }

    /** Whether the add-on may use the microphone; Android gives that to each app on its own. */
    static boolean hears(Context context) {
        return context.getPackageManager().checkPermission(Manifest.permission.RECORD_AUDIO, name(context)) == PackageManager.PERMISSION_GRANTED;
    }

    /** Turns the add-on's switch on itself where Android gave this app that right (wireless debugging, site's ShellReturn); false: it did not. */
    static boolean switchOn(Context context) {
        if (!installed(context) || context.checkSelfPermission(Manifest.permission.WRITE_SECURE_SETTINGS) != PackageManager.PERMISSION_GRANTED) return false;
        ContentResolver settings = context.getContentResolver();
        String on = Settings.Secure.getString(settings, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES), own = hands(context).flattenToString();
        try {
            return Settings.Secure.putString(settings, Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES, on == null || on.isEmpty() ? own : on + ":" + own)
                    && Settings.Secure.putInt(settings, Settings.Secure.ACCESSIBILITY_ENABLED, 1);
        } catch (RuntimeException refused) { return false; }
    }

    private static boolean listed(Context context, String setting, ComponentName service) {
        if (!installed(context)) return false;
        String on = Settings.Secure.getString(context.getContentResolver(), setting);
        if (on != null) for (String one : on.split(":")) if (service.equals(ComponentName.unflattenFromString(one))) return true;
        return false;
    }
}
