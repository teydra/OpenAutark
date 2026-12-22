package com.autark.lockprobe;

import android.app.Activity;
import android.app.KeyguardManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.os.Bundle;
import android.util.Log;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

/** The app in front: a field, a line, and what it sees of the lock on the display it runs on. */
public class Main extends Activity {
    static void log(String s) { for (int i = 0; i < s.length(); i += 3000) Log.i("PROBE", s.substring(i, Math.min(s.length(), i + 3000))); }
    @Override protected void onCreate(Bundle b) {
        super.onCreate(b);
        if (getClass() == Secure.class) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        LinearLayout l = new LinearLayout(this); l.setOrientation(LinearLayout.VERTICAL); l.setPadding(40, 300, 40, 40);
        TextView t = new TextView(this); t.setText("Probe page " + getClass().getSimpleName()); t.setTextSize(30); l.addView(t);
        EditText e = new EditText(this); e.setHint("Type here"); l.addView(e); e.requestFocus(); setContentView(l);
        if (getIntent().getBooleanExtra("note", false)) {
            NotificationManager n = getSystemService(NotificationManager.class);
            n.createNotificationChannel(new NotificationChannel("p", "Probe", NotificationManager.IMPORTANCE_DEFAULT));
            n.notify(1, new Notification.Builder(this, "p").setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("Probe note").setContentText("Hello from the probe").setVisibility(Notification.VISIBILITY_PUBLIC).build());
        }
    }
    @Override protected void onResume() {
        super.onResume(); KeyguardManager k = getSystemService(KeyguardManager.class);
        log("RESUMED " + getClass().getSimpleName() + " display=" + getDisplay().getDisplayId() + " keyguardLocked=" + k.isKeyguardLocked() + " deviceLocked=" + k.isDeviceLocked());
    }
    @Override protected void onStop() { super.onStop(); log("STOPPED " + getClass().getSimpleName()); }
}
