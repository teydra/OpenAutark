// Owns: the app's own setting for the bubble on the lock screen (BubbleLock: Send, Keep for me, Off) as a
// small native dialog – reached from Android's App info ("Additional settings in the app": the
// APPLICATION_PREFERENCES action of the manifest) and from the bubble's quick area (TodoButton). The choice goes into
// SharedPreferences "todo_button" (BubbleLock.KEY); the bubble hears the change at once. While the phone is locked the
// dialog changes nothing (whoever holds a locked phone must not turn the bubble on for it) and says so.
// Never: a choice without the person's tap, or a change while the keyguard shows.
package com.teydralab.autark.android.phoneuse;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.widget.Toast;
import java.util.Locale;

public final class BubbleSettings extends Activity {
    /** Opens the dialog from outside an activity (the bubble's quick area). */
    static void open(Context context) {
        context.startActivity(new Intent(context, BubbleSettings.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    private AlertDialog dialog;

    /** The lock-screen choice as it holds (null until the person chose: BubbleLock.mode). */
    static String choice(SharedPreferences place) { return BubbleLock.choice(place.getString(BubbleLock.KEY, null), place.getBoolean(BubbleLock.OLD_EAR, true)); }

    /** The person chose: from now on only that counts. */
    static void choose(SharedPreferences place, String value) { place.edit().putString(BubbleLock.KEY, value).remove(BubbleLock.OLD_EAR).apply(); }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        KeyguardManager keyguard = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        if (keyguard != null && keyguard.isKeyguardLocked()) {
            Toast.makeText(this, "Unlock the phone to change this.", Toast.LENGTH_LONG).show();
            finish();
            return;
        }
        SharedPreferences place = getSharedPreferences("todo_button", Context.MODE_PRIVATE);
        String now = BubbleLock.mode(choice(place));
        CharSequence[] items = new CharSequence[BubbleLock.ORDER.length];
        int checked = 0;
        for (int i = 0; i < items.length; i++) {
            String value = BubbleLock.ORDER[i];
            items[i] = BubbleLock.label(value) + "\n" + BubbleLock.explain(value);
            if (value.equals(now)) checked = i;
        }
        dialog = new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle(BubbleLock.title())
                .setSingleChoiceItems(items, checked, (shown, which) -> {
                    choose(place, BubbleLock.ORDER[which]);
                    shown.dismiss();
                })
                .setNegativeButton("Close", (shown, which) -> shown.dismiss())
                .setOnDismissListener((shown) -> finish())
                .create();
        dialog.show();
    }

    @Override protected void onDestroy() {
        if (dialog != null && dialog.isShowing()) dialog.setOnDismissListener(null);
        if (dialog != null) dialog.dismiss();
        super.onDestroy();
    }
}
