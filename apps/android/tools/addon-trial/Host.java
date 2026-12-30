package com.autark.trial;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Bundle;
import android.util.Log;
import android.widget.TextView;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;

/** Fetches the add-on and installs it the way Autark's own update does (SelfUpdate), without naming a package source. */
public final class Host extends Activity {
    private TextView text;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        text = new TextView(this); text.setPadding(40, 200, 40, 40); text.setTextSize(24); text.setText("Trial host");
        setContentView(text);
        onNewIntent(getIntent());
    }

    @SuppressWarnings("deprecation")
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent.hasExtra(PackageInstaller.EXTRA_STATUS)) {
            int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -99);
            Log.i("TRIAL", "install status=" + status + " " + intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
            text.setText("Install status " + status);
            if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) startActivity((Intent) intent.getParcelableExtra(Intent.EXTRA_INTENT));
        } else if (intent.hasExtra("do")) {
            startService(new Intent(this, Work.class).putExtras(intent));
        } else if (intent.hasExtra("fetch")) {
            String from = intent.getStringExtra("fetch");
            new Thread(() -> { try { install(from); } catch (Exception error) { Log.e("TRIAL", "install failed", error); } }).start();
        }
    }

    private void install(String from) throws Exception {
        PackageInstaller installer = getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName("com.autark.trial.hand");
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new URL(from).openStream(); OutputStream out = session.openWrite("hand.apk", 0, -1)) {
                byte[] part = new byte[65536]; for (int got; (got = in.read(part)) > 0; ) out.write(part, 0, got);
                session.fsync(out);
            }
            session.commit(PendingIntent.getActivity(this, 1, new Intent(this, Host.class), PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT).getIntentSender());
        }
    }
}
