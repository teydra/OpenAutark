// Owns: the app's own setting for the locked phone as one small native dialog (BubbleLock): whether "Hey Autark" may
// call there, and what is said or written there (Send, Keep for me, Off). Reached from Android's App info ("Additional
// settings in the app": the APPLICATION_PREFERENCES action of the manifest), from the bubble's quick area and, the first
// time a call is wanted on the locked phone, by itself once the phone is unlocked (askCalls). The choices go into
// SharedPreferences "todo_button" (BubbleLock.KEY, CALLS_KEY); the bubble hears the change at once. The owner is whoever
// passed the phone's own lock: while the keyguard shows, or an agent holds the phone, the dialog changes nothing and says so.
// Never: a choice without the person's own tap on Save, a preselected "yes" to calls, or a change by voice.
package com.teydralab.autark.android.phoneuse;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Typeface;
import android.os.Bundle;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.RadioButton;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import java.util.Locale;

public final class BubbleSettings extends Activity {
    /** The dialog opens because a call was wanted on the locked phone: its title asks just that. */
    private static final String ASKING = "ask_calls";
    /** An agent's touch counts this long: its tap on Save chooses nothing. */
    private static final long AGENT_TOUCH_MS = 2_000;

    /** Opens the dialog from outside an activity (the bubble's quick area). */
    static void open(Context context) { start(context, false); }

    /** A call was wanted on the locked phone and nobody ever chose whether that may be. Only once it is unlocked. */
    static void askCalls(Context context) { start(context, true); }

    private static void start(Context context, boolean asking) {
        context.startActivity(new Intent(context, BubbleSettings.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK).putExtra(ASKING, asking));
    }

    private AlertDialog dialog;

    /** The lock-screen choice as it holds (null until the person chose: BubbleLock.mode). */
    static String choice(SharedPreferences place) { return BubbleLock.choice(place.getString(BubbleLock.KEY, null), place.getBoolean(BubbleLock.OLD_EAR, true)); }

    /** The person chose: from now on only that counts. */
    static void choose(SharedPreferences place, String value) { place.edit().putString(BubbleLock.KEY, value).remove(BubbleLock.OLD_EAR).apply(); }

    /** Whether it may not be the owner in front of this: the keyguard shows, or an agent holds the phone open. */
    private boolean held() {
        KeyguardManager keyguard = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        UseService service = UseService.current();
        return keyguard == null || keyguard.isKeyguardLocked() || (service != null && service.agentHolds());
    }

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        SharedPreferences place = getSharedPreferences("todo_button", Context.MODE_PRIVATE);
        boolean german = SpeechLang.tag(SpeechLang.valid(place.getString("speech_lang", null)), Locale.getDefault().toLanguageTag()).startsWith("de");
        if (held()) { refuse(german); finish(); return; }
        boolean asking = getIntent().getBooleanExtra(ASKING, false);
        AlertDialog.Builder builder = new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Dialog_Alert);
        Context themed = builder.getContext();
        LinearLayout form = new LinearLayout(themed);
        form.setOrientation(LinearLayout.VERTICAL);
        int side = Math.round(20 * getResources().getDisplayMetrics().density);
        form.setPadding(side, side / 2, side, 0);
        form.addView(text(themed, BubbleLock.warning(german), false));

        // calls: nothing is preselected until he chose once – "yes" and "no" are both his own tap
        BubbleLock.Calls now = BubbleLock.calls(place.getString(BubbleLock.CALLS_KEY, null));
        form.addView(text(themed, BubbleLock.callsHeading(german), true));
        RadioGroup calls = new RadioGroup(themed);
        RadioButton unlock = radio(themed, calls, BubbleLock.callsLabel(BubbleLock.Calls.UNLOCK, german));
        RadioButton allow = radio(themed, calls, BubbleLock.callsLabel(BubbleLock.Calls.ALLOW, german));
        if (now != BubbleLock.Calls.ASK) calls.check((now == BubbleLock.Calls.ALLOW ? allow : unlock).getId());
        form.addView(calls);

        form.addView(text(themed, BubbleLock.sendHeading(german), true));
        RadioGroup send = new RadioGroup(themed);
        String mode = BubbleLock.mode(choice(place));
        RadioButton[] sends = new RadioButton[BubbleLock.ORDER.length];
        for (int i = 0; i < sends.length; i++) {
            sends[i] = radio(themed, send, BubbleLock.sendLabel(BubbleLock.ORDER[i], german));
            if (BubbleLock.ORDER[i].equals(mode)) send.check(sends[i].getId());
        }
        form.addView(send);

        ScrollView scroll = new ScrollView(themed);
        scroll.addView(form);
        dialog = builder.setTitle(BubbleLock.title(asking, german))
                .setView(scroll)
                .setPositiveButton(german ? "Speichern" : "Save", (shown, which) -> {
                    if (held() || BubbleTyping.aiTouched(AGENT_TOUCH_MS)) { refuse(german); return; }
                    for (int i = 0; i < sends.length; i++) if (sends[i].isChecked()) choose(place, BubbleLock.ORDER[i]);
                    if (allow.isChecked()) place.edit().putString(BubbleLock.CALLS_KEY, BubbleLock.CALLS_ALLOW).apply();
                    else if (unlock.isChecked()) place.edit().putString(BubbleLock.CALLS_KEY, BubbleLock.CALLS_UNLOCK).apply();
                })
                .setNegativeButton(german ? "Abbrechen" : "Cancel", null)
                .setOnDismissListener((shown) -> finish())
                .create();
        dialog.show();
        dialog.getButton(AlertDialog.BUTTON_POSITIVE).setFilterTouchesWhenObscured(true);
    }

    private void refuse(boolean german) {
        Toast.makeText(this, german ? "Zum Ändern das Handy selbst entsperren." : "Unlock the phone to change this.", Toast.LENGTH_LONG).show();
    }

    private static TextView text(Context context, String words, boolean heading) {
        TextView view = new TextView(context);
        view.setText(words);
        view.setTextSize(16);
        if (heading) {
            view.setTypeface(Typeface.DEFAULT_BOLD);
            view.setPadding(0, Math.round(16 * context.getResources().getDisplayMetrics().density), 0, 0);
        }
        return view;
    }

    private static RadioButton radio(Context context, RadioGroup group, String words) {
        RadioButton button = new RadioButton(context);
        button.setId(View.generateViewId());
        button.setText(words);
        button.setTextSize(16);
        group.addView(button);
        return button;
    }

    @Override protected void onDestroy() {
        if (dialog != null && dialog.isShowing()) dialog.setOnDismissListener(null);
        if (dialog != null) dialog.dismiss();
        super.onDestroy();
    }
}
