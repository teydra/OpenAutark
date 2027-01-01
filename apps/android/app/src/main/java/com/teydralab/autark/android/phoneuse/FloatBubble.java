// Owns: the bubble by permission: it lives as long as the background service (KeepAlive)
// and Android's "Display over other apps" both do, and the one question for that permission. The question comes only when the
// person taps the bubble's icon in the app (BubblePull), never by itself at a start. An app installed from a browser may find the
// switch locked (Android 15 and newer): back without the permission, the way around that is shown once.
// Where phone use's service carries the bubble, look() does nothing: BubbleHost.floats is false there.
// Main thread, like the bubble.
// Never: asks for phone use, or keeps a bubble once the permission is gone.
package com.teydralab.autark.android.phoneuse;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;
import com.teydralab.autark.android.KeepAlive;
import java.lang.ref.WeakReference;

public final class FloatBubble {
    /** Read from any thread (UseService's statics); made and closed on the main thread. */
    private static volatile TodoButton button;
    /** The app's screen that sent the person to Android's list; null: nobody is on the way there. */
    private static WeakReference<Activity> away;

    private FloatBubble() {}

    static TodoButton button() { return button; }

    /** KeepAlive runs, or the app came to the front: the bubble comes with the permission and goes without it. */
    public static void look(Service carrier) {
        if (!BubbleHost.floats(carrier)) return;
        if (!Settings.canDrawOverlays(carrier)) { close(); back(); return; }
        away = null;
        if (button != null) return;
        BubbleTyping.connect(carrier);
        TodoButton created = new TodoButton(BubbleHost.floating(carrier));
        button = created; // before start(): what it sets off may look here again
        created.start();
    }

    /** The bubble would float here, and the person has not allowed it yet. */
    public static boolean missing(Context context) { return BubbleHost.floats(context) && !Settings.canDrawOverlays(context); }

    /** The service ends, or the permission went. */
    public static void close() {
        TodoButton gone = button;
        button = null;
        if (gone != null) gone.close();
    }

    /** The screen turned or changed its size. */
    public static void screenTurned() {
        TodoButton here = button;
        if (here != null) here.screenTurned();
    }

    /** The icon was tapped and there is no bubble yet. */
    static void ask(Activity activity) {
        if (Settings.canDrawOverlays(activity)) { // allowed meanwhile: only the service that carries the bubble has to look
            KeepAlive.start(activity);
            Hotword.follow(activity);
            return;
        }
        // Android 11 and newer open the list of all apps here, whatever app the address names.
        Intent list = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, mine(activity));
        new AlertDialog.Builder(activity)
                .setTitle("Autark's bubble over your apps")
                .setMessage("Android opens a list. Choose Autark there and switch it on.")
                .setNegativeButton("Not now", null)
                .setPositiveButton("Open settings", (dialog, which) -> { if (open(activity, list)) away = new WeakReference<>(activity); })
                .show();
    }

    /** Back from that list without the permission. */
    private static void back() {
        if (!UseService.appFront()) return; // still in Android's settings
        Activity activity = away == null ? null : away.get();
        away = null;
        if (Build.VERSION.SDK_INT < 35 || activity == null || activity.isFinishing() || activity.isDestroyed()) return;
        Intent info = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, mine(activity));
        new AlertDialog.Builder(activity)
                .setTitle("Did Android block the switch?")
                .setMessage("Open Autark's app info, tap ⋮ at the top, then \"Allow restricted settings\". Then tap the bubble's icon again.")
                .setNegativeButton("Not now", null)
                .setPositiveButton("Open app info", (dialog, which) -> open(activity, info))
                .show();
    }

    private static Uri mine(Context context) { return Uri.parse("package:" + context.getPackageName()); }

    private static boolean open(Activity activity, Intent settings) {
        try { activity.startActivity(settings); return true; }
        catch (RuntimeException none) { // a phone without that screen
            Toast.makeText(activity, "This phone has no such setting.", Toast.LENGTH_LONG).show();
            return false;
        }
    }
}
