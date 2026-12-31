package com.autark.probe;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Bundle;
import android.text.Editable;
import android.text.TextWatcher;
import android.util.Log;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

/** The app two hands work in, for screen.mjs: one screen with a field and a button. It logs what reaches it, and on which display.
 *  As "stubborn" (control-holds.mjs) its field takes words and Enter from a keyboard alone, as some apps' own fields do. */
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
        EditText field = getPackageName().endsWith("stubborn") ? stubborn() : new EditText(this);
        field.setHint("field hint");
        field.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence text, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence text, int start, int before, int count) { }
            @Override public void afterTextChanged(Editable text) { log("text=" + text); }
        });
        field.setOnFocusChangeListener((view, has) -> log("field focused=" + has));
        field.addOnLayoutChangeListener((view, l, t, r, b, ol, ot, or, ob) -> view.post(() -> {
            int[] at = new int[2];
            view.getLocationOnScreen(at);
            log("field at=" + (at[0] + view.getWidth() / 2) + "," + (at[1] + view.getHeight() / 2));
        }));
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
        if (getIntent().getBooleanExtra("notices", false)) notices();
    }

    /** A call that is on, among notifications that together are more than Android hands from one app to another at a time. */
    private void notices() {
        NotificationManager shade = getSystemService(NotificationManager.class);
        shade.createNotificationChannel(new NotificationChannel("probe", "Probe", NotificationManager.IMPORTANCE_LOW));
        Bundle heavy = new Bundle();
        heavy.putByteArray("probe", new byte[150_000]);
        for (int id = 1; id <= 10; id++) shade.notify(id, new Notification.Builder(this, "probe").setSmallIcon(android.R.drawable.ic_menu_info_details).setContentTitle("Note " + id).addExtras(heavy).build());
        shade.notify(99, new Notification.Builder(this, "probe").setSmallIcon(android.R.drawable.ic_menu_call).setContentTitle("Test call")
            .setCategory(Notification.CATEGORY_CALL).setOngoing(true).setUsesChronometer(true).build());
        log("notices posted");
    }

    /** Its first Enter is the field's own action, Search; from then on it wants the key. */
    private EditText stubborn() {
        EditText field = new EditText(this) {
            @Override public boolean performAccessibilityAction(int action, Bundle more) {
                if (action != AccessibilityNodeInfo.ACTION_SET_TEXT && action != android.R.id.accessibilityActionImeEnter) return super.performAccessibilityAction(action, more);
                log("refused action=" + (action == AccessibilityNodeInfo.ACTION_SET_TEXT ? "text" : "enter"));
                return false;
            }
        };
        field.setSingleLine();
        field.setImeOptions(EditorInfo.IME_ACTION_SEARCH);
        field.setOnEditorActionListener((view, action, event) -> {
            log("enter action=" + action + " key=" + (event != null));
            field.setImeOptions(EditorInfo.IME_ACTION_SEARCH | EditorInfo.IME_FLAG_NO_ENTER_ACTION);
            getSystemService(InputMethodManager.class).restartInput(field);
            return true;
        });
        return field;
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
