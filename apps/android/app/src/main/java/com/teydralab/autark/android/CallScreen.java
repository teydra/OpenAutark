// Expanded native incoming call, also over the lock screen. Minimising changes only the presentation.
package com.teydralab.autark.android;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.KeyguardManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.window.OnBackInvokedDispatcher;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

public final class CallScreen extends Activity {
    private static final String CALL_ID = "callId";
    private static CallScreen current;
    private String callId;

    static Intent intent(Context app, String id) {
        return new Intent(app, CallScreen.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION)
                .putExtra(CALL_ID, id);
    }

    static PendingIntent pending(Context app, String id) {
        return PendingIntent.getActivity(app, id.hashCode() + 2, intent(app, id), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static boolean shown;

    /** The expanded call screen is in front (CallNotice does not move a ring to the background while the person looks at it). */
    static boolean onScreen() { return shown; }

    @Override protected void onResume() { super.onResume(); shown = true; }

    @Override protected void onPause() { shown = false; CallNotice.appLeft(this); super.onPause(); }

    static void changed(String id) {
        if (current != null && id.equals(current.callId)) current.render();
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        current = this;
        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true); }
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::minimise);
        show(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        show(intent);
    }

    private void show(Intent intent) {
        callId = intent.getStringExtra(CALL_ID);
        render();
    }

    private void render() {
        CallNotice.Incoming in = CallNotice.active(callId);
        if (in == null) { finish(); return; }
        int pad = CallCard.dp(this, 24);
        LinearLayout root = CallCard.column(this);
        root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setBackgroundColor(0xff17110e);
        root.setPadding(pad, pad + CallCard.dp(this, 24), pad, pad);
        Button smaller = CallCard.button(this, "↓  Minimise", CallCard.PANEL, CallCard.ACCENT_TEXT);
        smaller.setOnClickListener(v -> minimise());
        LinearLayout.LayoutParams corner = new LinearLayout.LayoutParams(-2, -2);
        corner.gravity = Gravity.END;
        root.addView(smaller, corner);
        View avatar = CallCard.avatar(this, in, 112);
        LinearLayout.LayoutParams tile = (LinearLayout.LayoutParams) avatar.getLayoutParams();
        tile.topMargin = CallCard.dp(this, 24);
        tile.bottomMargin = CallCard.dp(this, 16);
        root.addView(avatar);
        line(root, CallCard.LABEL, 16, CallCard.ACCENT_TEXT, true);
        line(root, in.caller.name, 32, Color.WHITE, true);
        line(root, in.caller.role, 16, CallCard.MUTED, false);
        line(root, in.from, 16, CallCard.MUTED, false);
        line(root, in.why, 18, Color.WHITE, false);
        line(root, CallVoiceNote.TEXT, 13, CallCard.MUTED, false);
        line(root, CallRingPlan.withLine(in.ring.with), 14, CallCard.MUTED, false);
        root.addView(new View(this), new LinearLayout.LayoutParams(0, CallCard.dp(this, 24), 1));
        IncomingCalls.Decline declining = CallNotice.declineOf(in.ring.callId);
        if (declining != IncomingCalls.Decline.NONE) line(root, CallCard.declineLine(declining), 14, CallCard.MUTED, false);
        if (declining != IncomingCalls.Decline.SENDING) {
            Button decline = CallCard.button(this, "Decline", 0xff432b21, Color.WHITE);
            decline.setOnClickListener(v -> CallNotice.decline(this, in.ring.callId));
            Button accept = CallCard.button(this, "Accept", AppNotices.ORANGE, 0xff1a100c);
            accept.setOnClickListener(v -> accepted());
            root.addView(CallCard.actions(this, decline, accept), new LinearLayout.LayoutParams(-1, -2));
        }
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.setBackgroundColor(0xff17110e);
        scroll.addView(root);
        setContentView(scroll);
    }

    private void line(LinearLayout root, String value, int sp, int color, boolean bold) {
        if (value == null || value.isEmpty()) return;
        TextView text = CallCard.line(this, value, sp, color, bold);
        text.setGravity(Gravity.CENTER);
        text.setPadding(0, 0, 0, CallCard.dp(this, 8));
        root.addView(text);
    }

    // Don't open the private app behind keyguard. Once unlocked, minimise leads to the card, not to an answer.
    // API 33+ uses the OnBackInvokedDispatcher in onCreate; this callback covers Android 8–12.
    @SuppressLint("GestureBackNavigation") @SuppressWarnings("deprecation")
    @Override public void onBackPressed() { minimise(); }
    private void minimise() {
        KeyguardManager keys = getSystemService(KeyguardManager.class);
        if (keys == null || !keys.isKeyguardLocked()) startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        finish();
    }

    private void accepted() {
        CallNotice.Incoming in = CallNotice.active(callId);
        if (in == null) { finish(); return; }
        KeyguardManager keys = getSystemService(KeyguardManager.class);
        if (keys == null || !keys.isKeyguardLocked()) { startActivity(CallNotice.acceptIntent(this, in)); finish(); return; }
        keys.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
            @Override public void onDismissSucceeded() {
                if (CallNotice.active(in.ring.callId) != null) startActivity(CallNotice.acceptIntent(CallScreen.this, in));
                finish();
            }
        });
    }

    @Override protected void onDestroy() {
        if (current == this) current = null;
        super.onDestroy();
    }
}
