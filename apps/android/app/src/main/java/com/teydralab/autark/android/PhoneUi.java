// Owns: the app's one interface store for the whole process (relay/UiUpdate over files/ui and the APK's assets/ui, which
// build.ps1 fills with apps/desktop's app/ui and its ui.json) and its look for a newer list when the person returns to
// the app – on a thread of its own, over HTTPS from UiUpdate.BASE, or from the newest beta with the person's switch on
// (UpdateRelease.tag, as the APK) (owner 27.11.2026: an update of the interface fetches
// only the files that changed). In every build flavour; with no key in UiUpdate.PUBLIC_KEYS it never looks.
// Never: decides whether a list counts (UiUpdate does), or reloads the page (MainActivity does, voice permitting).
package com.teydralab.autark.android;

import android.content.Context;
import android.content.res.AssetManager;
import com.teydralab.autark.android.relay.UiUpdate;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

final class PhoneUi {
    private static UiUpdate store;

    private PhoneUi() {}

    /** The store, made on first use: the APK's list, the ready lists in files/ui, the running page's choice. */
    static synchronized UiUpdate store(Context context) {
        if (store == null) {
            Context app = context.getApplicationContext();
            AssetManager assets = app.getAssets();
            store = new UiUpdate(new File(app.getFilesDir(), "ui"), path -> {
                try (InputStream in = assets.open("ui/" + path)) {
                    ByteArrayOutputStream out = new ByteArrayOutputStream();
                    byte[] buffer = new byte[64 * 1024];
                    for (int read; (read = in.read(buffer)) > 0; ) out.write(buffer, 0, read);
                    return out.toByteArray();
                } catch (FileNotFoundException missing) { return null; }
            }, UiUpdate.publicKeys());
        }
        return store;
    }

    /** On return to the app: a look for a newer list when one is due (at most once a minute), off the main thread. */
    static void resumed(Context context) {
        UiUpdate ui = store(context);
        if (!ui.due(System.currentTimeMillis())) return;
        Context app = context.getApplicationContext();
        Thread look = new Thread(() -> {
            try {
                String tag = UpdateCheck.releaseTag(app); // once a look: its list and its files come from one release
                ui.check(name -> UpdateRelease.read(tag, name, PhoneUi::open), System.currentTimeMillis());
            } catch (IOException offline) { /* the next return looks again */ }
        }, "autark-ui");
        look.setDaemon(true);
        look.start();
    }

    /** One published file (also UpdateCheck's feed); anything but a 200 is an IOException (the caller keeps what it has),
     * one that is not there a FileNotFoundException. */
    static InputStream open(String url) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(10_000);
        connection.setReadTimeout(20_000);
        connection.setInstanceFollowRedirects(true);
        int status = connection.getResponseCode();
        if (status != 200) { connection.disconnect(); throw status == 404 ? new FileNotFoundException(url) : new IOException("HTTP " + status + " for " + url); }
        return connection.getInputStream();
    }
}
