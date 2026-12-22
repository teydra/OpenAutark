package com.autark.probe;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.util.Log;
import android.view.MotionEvent;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

/** One screen that logs what reaches it, and on which display. */
public final class Main extends Activity {
    private int count;
    private BroadcastReceiver screen;

    private void log(String what) { Log.i("PROBE", getPackageName().replace("com.autark.probe.", "") + " task=" + getTaskId() + " display=" + getDisplay().getDisplayId() + " " + what); }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        if (getPackageName().endsWith("over")) { setShowWhenLocked(true); setTurnScreenOn(true); }
        if (getPackageName().endsWith("secure")) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(40, 200, 40, 40);
        box.setBackgroundColor(getPackageName().endsWith("person") ? 0xffcfe8ff : 0xffd8f5d0);
        TextView title = new TextView(this);
        title.setTextSize(24);
        title.setText(getPackageName());
        EditText field = new EditText(this);
        field.setId(R.id.field);
        field.setHint("field hint");
        Button button = new Button(this);
        button.setId(R.id.count);
        button.setText("Count 0");
        button.setOnClickListener((v) -> { button.setText("Count " + ++count); log("click count=" + count + " locked=" + getSystemService(KeyguardManager.class).isKeyguardLocked() + " deviceLocked=" + getSystemService(KeyguardManager.class).isDeviceLocked()); });
        Button link = new Button(this);
        link.setId(R.id.link);
        link.setText("Open other app");
        link.setOnClickListener((v) -> startActivity(getPackageManager().getLaunchIntentForPackage("com.autark.probe.secure")));
        field.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { }
            @Override public void afterTextChanged(Editable s) { log("text=" + s); }
        });
        box.addView(title); box.addView(field); box.addView(button); box.addView(link);
        setContentView(box);
        screen = new BroadcastReceiver() { @Override public void onReceive(Context c, Intent i) { log("broadcast " + i.getAction()); } };
        IntentFilter filter = new IntentFilter(Intent.ACTION_SCREEN_OFF); filter.addAction(Intent.ACTION_SCREEN_ON); filter.addAction(Intent.ACTION_USER_PRESENT);
        registerReceiver(screen, filter);
        log("create");
    }
    @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); log("newIntent"); }
    @Override protected void onResume() { super.onResume(); log("resume"); }
    @Override protected void onPause() { super.onPause(); log("pause"); }
    @Override protected void onStop() { super.onStop(); log("stop"); }
    @Override protected void onDestroy() { unregisterReceiver(screen); super.onDestroy(); log("destroy"); }
    @Override public void onTopResumedActivityChanged(boolean top) { log("topResumed=" + top); }
    @Override public void onWindowFocusChanged(boolean has) { log("focus=" + has); }
    @Override public boolean dispatchTouchEvent(MotionEvent e) { if (e.getAction() != MotionEvent.ACTION_MOVE) log("touch " + MotionEvent.actionToString(e.getAction()) + " " + (int) e.getX() + "," + (int) e.getY()); return super.dispatchTouchEvent(e); }
}
