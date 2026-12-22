package com.autark.shellprobe;

import android.app.Activity;
import android.os.Bundle;
import android.widget.TextView;

public final class Front extends Activity {
  @Override protected void onCreate(Bundle b) { super.onCreate(b); TextView t = new TextView(this); t.setText("Shell probe"); t.setTextSize(28); t.setPadding(60, 200, 60, 60); setContentView(t); }
}
