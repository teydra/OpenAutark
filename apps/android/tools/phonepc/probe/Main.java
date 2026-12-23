package com.autark.probe;

import android.app.Activity;
import android.app.KeyguardManager;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.util.Log;
import android.view.MotionEvent;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

/** The app two hands work in, for screen.mjs: one screen with a field and a button. It logs what reaches it, and on which display. */
public final class Main extends Activity {
    private int count;

    private void log(String what) {
        Log.i("PROBE", getPackageName().replace("com.autark.probe.", "") + " display=" + getDisplay().getDisplayId() + " " + what);
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(40, 200, 40, 40);
        box.setBackgroundColor(getPackageName().endsWith("person") ? 0xffcfe8ff : 0xffd8f5d0);
        TextView title = new TextView(this);
        title.setTextSize(24);
        title.setText(getPackageName());
        EditText field = new EditText(this);
        field.setHint("field hint");
        field.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence text, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence text, int start, int before, int count) { }
            @Override public void afterTextChanged(Editable text) { log("text=" + text); }
        });
        Button button = new Button(this);
        button.setAllCaps(false); // a theme's capitals would stand in what an agent reads
        button.setText("Count 0");
        button.setOnClickListener((view) -> {
            button.setText("Count " + ++count);
            log("click count=" + count + " deviceLocked=" + getSystemService(KeyguardManager.class).isDeviceLocked());
        });
        box.addView(title);
        box.addView(field);
        box.addView(button);
        setContentView(box);
        log("create");
    }

    @Override protected void onResume() { super.onResume(); log("resume"); }
    @Override protected void onPause() { super.onPause(); log("pause"); }
    @Override protected void onStop() { super.onStop(); log("stop"); }
    @Override public void onTopResumedActivityChanged(boolean top) { log("topResumed=" + top); }
    @Override public void onWindowFocusChanged(boolean has) { log("focus=" + has); }

    @Override public boolean dispatchTouchEvent(MotionEvent event) {
        if (event.getAction() != MotionEvent.ACTION_MOVE) log("touch " + MotionEvent.actionToString(event.getAction()));
        return super.dispatchTouchEvent(event);
    }
}
