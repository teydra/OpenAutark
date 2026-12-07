// Owns: the full-screen incoming call on a locked phone (calls rebuild P3, DESIGN §5.7: "full screen when locked"): the activity a
// sound ring's notice names as its full-screen intent (CallNotice), the way Android's own phone app answers a call. It shows
// over the lock screen and turns the screen on, with who calls, why, "AI voice (machine-generated)" (CallVoiceNote), "With: …" when
// other agents ring along, and Decline / Accept. It is plain Android views – it shows nothing of the app's chats, so a locked phone
// leaks nothing. Accept asks Android to unlock first (the person's own PIN or finger), then opens MainActivity on the call's route
// (CallNotice.acceptIntent: the same Accept as the notice's button – one tap, the audio follows inside it); Decline is
// CallNotice.decline (calls.decline). It closes when the ring's time is over or the notice goes (CallNotice.cancel → close).
// Never: opens the app without the person's tap, answers by itself, or shows more than the ring's own words.
package com.teydralab.autark.android;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

public final class CallScreen extends Activity {
    private static final String CALL_ID = "callId", TITLE = "title", WHY = "why", WITH = "with", ROUTE = "route", UNTIL = "until";
    private static CallScreen current;
    private final Handler main = new Handler(Looper.getMainLooper());
    private String callId, route, german;

    /** The full-screen intent of this ring's notice. */
    static PendingIntent pending(Context app, CallNotice.Incoming in, boolean german) {
        Intent intent = new Intent(app, CallScreen.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION)
                .putExtra(CALL_ID, in.ring.callId).putExtra(TITLE, in.title).putExtra(WHY, in.why)
                .putExtra(WITH, CallRingPlan.withLine(in.ring.with, german)).putExtra(ROUTE, in.acceptRoute == null ? in.chatRoute : in.acceptRoute)
                .putExtra(UNTIL, in.ring.until).putExtra("german", german);
        return PendingIntent.getActivity(app, in.ring.callId.hashCode() + 2, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    /** The ring `callId` is over (null: every ring): the screen closes. */
    static void close(String callId) {
        CallScreen shown = current;
        if (shown != null && (callId == null || callId.equals(shown.callId))) shown.finish();
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        current = this;
        callId = getIntent().getStringExtra(CALL_ID);
        route = getIntent().getStringExtra(ROUTE);
        boolean de = getIntent().getBooleanExtra("german", false);
        german = de ? "de" : "en";
        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true); }
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setBackgroundColor(0xFF14110F);
        int pad = Math.round(24 * getResources().getDisplayMetrics().density);
        root.setPadding(pad, pad * 3, pad, pad * 2);
        root.addView(text(getIntent().getStringExtra(TITLE), 30, true, Color.WHITE));
        String why = getIntent().getStringExtra(WHY);
        if (why != null && !why.isEmpty()) root.addView(text(why, 18, false, 0xFFE8E2DC));
        root.addView(text(CallVoiceNote.TEXT, 13, false, 0xFFB8B0A8));
        String with = getIntent().getStringExtra(WITH);
        if (with != null) root.addView(text(with, 15, false, 0xFFE8E2DC));
        View space = new View(this);
        root.addView(space, new LinearLayout.LayoutParams(0, 0, 1));
        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        buttons.setGravity(Gravity.CENTER);
        Button decline = button(de ? "Ablehnen" : "Decline", 0xFFB3261E);
        Button accept = button(de ? "Annehmen" : "Accept", 0xFF1B7F3B);
        decline.setOnClickListener(v -> declined());
        accept.setOnClickListener(v -> accepted());
        buttons.addView(decline, new LinearLayout.LayoutParams(0, -2, 1));
        buttons.addView(accept, new LinearLayout.LayoutParams(0, -2, 1));
        root.addView(buttons, new LinearLayout.LayoutParams(-1, -2));
        setContentView(root);
        long left = Math.min(CallRingPlan.RING_MAX_MS, getIntent().getLongExtra(UNTIL, 0) - System.currentTimeMillis());
        if (left <= 0) finish(); else main.postDelayed(this::finish, left);
    }

    private TextView text(String value, int sp, boolean bold, int color) {
        TextView view = new TextView(this);
        view.setText(value == null ? "" : value);
        view.setTextSize(sp);
        view.setTextColor(color);
        view.setGravity(Gravity.CENTER);
        if (bold) view.setTypeface(Typeface.DEFAULT_BOLD);
        view.setPadding(0, 0, 0, Math.round(12 * getResources().getDisplayMetrics().density));
        return view;
    }

    private Button button(String label, int color) {
        Button button = new Button(this);
        button.setText(label);
        button.setTextColor(Color.WHITE);
        button.setBackgroundColor(color);
        button.setTextSize(18);
        LinearLayout.LayoutParams margin = new LinearLayout.LayoutParams(0, -2, 1);
        margin.setMargins(12, 0, 12, 0);
        button.setLayoutParams(margin);
        return button;
    }

    private void declined() {
        if (callId == null || CallNotice.decline(getApplicationContext(), callId)) { finish(); return; }
        Toast.makeText(this, "de".equals(german) ? "Keine Verbindung – öffne die App zum Ablehnen." : "No connection – open the app to decline.", Toast.LENGTH_LONG).show();
    }

    /** Accept: Android unlocks first (the person's own PIN or finger), then the app opens on the call. */
    private void accepted() {
        Intent open = CallNotice.acceptIntent(getApplicationContext(), route, callId);
        KeyguardManager keys = getSystemService(KeyguardManager.class);
        if (keys == null || !keys.isKeyguardLocked()) { startActivity(open); finish(); return; }
        keys.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
            @Override public void onDismissSucceeded() { startActivity(open); finish(); }
        });
    }

    @Override protected void onDestroy() {
        main.removeCallbacksAndMessages(null);
        if (current == this) current = null;
        super.onDestroy();
    }
}
