// Owns: the window behind Android's own questions for an agent's code: a permission, or a change to the gallery. It says who asks;
// the question itself and its buttons are Android's. For the location it is also just a card that stands while Android measures.
// Never: a button of its own that gives something away, or an answer the person did not give.
package com.teydralab.autark.android.code;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.IntentSender;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

public final class CodeAsk extends Activity {
    private static final int PERMISSIONS = 81, CONFIRM = 82;
    /** Sooner than this nobody answers: Android gave the no by itself, without a question. */
    private static final long SEEN_MS = 700;

    private CodeQuestion question;
    private boolean[] explained;
    private long asked;
    private boolean again;

    @Override protected void onCreate(Bundle saved) {
        super.onCreate(null);
        overridePendingTransition(0, 0);
        CodeQuestion standing = CodeQuestion.standing();
        if (standing == null || !standing.shown(this)) { finishAndRemoveTask(); return; }
        question = standing;
        card();
        if (question.kind == CodeQuestion.Kind.PERMISSIONS) permissions();
        else if (question.kind == CodeQuestion.Kind.CONFIRM) {
            try { startIntentSenderForResult(question.confirm, CONFIRM, null, 0, 0, 0); }
            catch (IntentSender.SendIntentException | RuntimeException gone) { question.answer(null, "Android could not show its question."); }
        }
    }

    @Override protected void onResume() {
        super.onResume();
        if (question != null && question.kind == CodeQuestion.Kind.WINDOW) question.answer("open", null);
    }

    private void card() {
        getWindow().setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS);
        boolean dark = (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        float px = getResources().getDisplayMetrics().density;
        TextView text = new TextView(this);
        text.setText(question.kind == CodeQuestion.Kind.WINDOW ? question.by + " is reading the location …" : question.by + " asks for this, for code it runs on this phone.");
        text.setTextSize(15);
        text.setTextColor(dark ? 0xFFF2F2F2 : 0xFF1C1C1C);
        text.setPadding((int) (18 * px), (int) (14 * px), (int) (18 * px), (int) (14 * px));
        GradientDrawable ground = new GradientDrawable();
        ground.setColor(dark ? 0xFF2A2A2A : 0xFFFFFFFF);
        ground.setCornerRadius(16 * px);
        text.setBackground(ground);
        text.setElevation(6 * px);
        FrameLayout screen = new FrameLayout(this);
        FrameLayout.LayoutParams at = new FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP | Gravity.CENTER_HORIZONTAL);
        at.setMargins((int) (20 * px), (int) (56 * px), (int) (20 * px), 0);
        screen.addView(text, at);
        setContentView(screen);
    }

    // ---- A permission

    private void permissions() {
        List<String> names = new ArrayList<>(Arrays.asList(question.permissions));
        // Android 12 and newer show no question for the exact position alone.
        if (names.contains(Manifest.permission.ACCESS_FINE_LOCATION) && !names.contains(Manifest.permission.ACCESS_COARSE_LOCATION)) names.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        explained = new boolean[question.permissions.length];
        for (int i = 0; i < explained.length; i++) explained[i] = shouldShowRequestPermissionRationale(question.permissions[i]);
        asked = SystemClock.elapsedRealtime();
        requestPermissions(names.toArray(new String[0]), PERMISSIONS);
    }

    @Override public void onRequestPermissionsResult(int code, String[] names, int[] results) {
        super.onRequestPermissionsResult(code, names, results);
        if (code != PERMISSIONS || question == null) return;
        if (results.length == 0) { // nobody answered: another question of Android's was in the way, or the app that shows it ended
            if (again) { question.lost(this); finishAndRemoveTask(); } else { again = true; permissions(); }
            return;
        }
        boolean seen = SystemClock.elapsedRealtime() - asked >= SEEN_MS, denied = false, blocked = false;
        for (int i = 0; i < explained.length; i++) {
            String name = question.permissions[i];
            if (checkSelfPermission(name) == PackageManager.PERMISSION_GRANTED) { refused(name, false); continue; }
            denied = true;
            boolean explain = shouldShowRequestPermissionRationale(name);
            // Android explains between the first no and the last. Without that it has not been asked yet, or it asks no more.
            if (!explain && (explained[i] || refused(name) || !seen)) blocked = true;
            if (explain || explained[i]) refused(name, true);
        }
        question.answer(blocked ? "blocked" : denied ? "denied" : "granted", null);
    }

    /** A file of its own: the one with the companies' yes is written by CodeSwitch alone. */
    private SharedPreferences kept() { return getSharedPreferences("agent_code_asked", Context.MODE_PRIVATE); }
    private boolean refused(String name) { return kept().contains("no:" + name); }
    private void refused(String name, boolean now) {
        if (now == refused(name)) return;
        if (now) kept().edit().putBoolean("no:" + name, true).apply(); else kept().edit().remove("no:" + name).apply();
    }

    // ---- Android's question about a change

    @Override protected void onActivityResult(int code, int result, Intent data) {
        super.onActivityResult(code, result, data);
        if (code == CONFIRM && question != null) question.answer(result == RESULT_OK ? "yes" : "no", null);
    }

    @Override public void finish() {
        super.finish();
        overridePendingTransition(0, 0);
    }

    @Override protected void onDestroy() {
        super.onDestroy();
        if (question == null) return;
        // Without the card Android gives no location, and its question about a change can be shown only once: CodeTrash looks itself what
        // became of it. A permission nobody answered is no no: Android ends this window too when the app with its question hangs or crashes.
        if (question.kind == CodeQuestion.Kind.WINDOW) question.answer(null, "The window was closed before it was there.");
        else if (question.kind == CodeQuestion.Kind.CONFIRM) question.answer("no", null);
        else question.lost(this);
    }
}
