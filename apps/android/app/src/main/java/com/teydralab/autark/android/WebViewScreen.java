// Owns: the app's own screen in the page's place when the phone's WebView is too old for it, missing or turned off (3.1.59):
// what is the matter, what to do, and one button to the update – its page in Google Play, else Android's system update.
// Android ends every app that loaded a WebView when that is replaced, so after the update the app starts fresh and finds the
// new one; a missing one MainActivity looks for again every few seconds while the app is in front.
// Never: decides what is too old or the words (WebViewAge).
package com.teydralab.autark.android;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.provider.Settings;
import android.util.Log;
import android.view.View;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import com.teydralab.autark.android.pair.PairLook;

final class WebViewScreen {
    private static final String TAG = "webview-screen";

    private WebViewScreen() {}

    /** Whether Android has a WebView for the app now. */
    static boolean there(Activity activity) {
        try {
            WebSettings.getDefaultUserAgent(activity);
            return true;
        } catch (RuntimeException error) { // Android's MissingWebViewPackageException inside an AndroidRuntimeException
            Log.w("Autark", "no WebView on this phone: " + error);
            return false;
        }
    }

    /** No WebView on this phone: shows that on the whole screen. Creating one would end the app. */
    static boolean missing(Activity activity) {
        if (there(activity)) return false;
        FrameLayout frame = new FrameLayout(activity);
        frame.setFitsSystemWindows(true); // clear of the status and navigation bars (edge-to-edge on Android 15+)
        frame.setBackgroundColor(new PairLook(activity).dark ? 0xFF2B2B2B : 0xFFFFFFFF); // the page's --surface, as SystemBars paints it
        activity.setContentView(frame);
        fill(activity, frame, WebViewAge.GOOGLE, 0);
        return true;
    }

    /** The page's place: a WebView too old for it. */
    static void show(Activity activity, FrameLayout content, String agent) {
        PackageInfo provider = WebView.getCurrentWebViewPackage();
        fill(activity, content, provider == null ? null : provider.packageName, WebViewAge.version(agent));
    }

    static boolean on(FrameLayout content) { return content.findViewWithTag(TAG) != null; }

    private static void fill(Activity activity, FrameLayout content, String provider, int version) {
        content.removeAllViews();
        PairLook look = new PairLook(activity);
        Intent store = new Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=" + provider)).setPackage(InstallSource.PLAY_STORE);
        boolean play = WebViewAge.inPlay(provider) && store.resolveActivity(activity.getPackageManager()) != null;
        LinearLayout form = new LinearLayout(activity);
        form.setTag(TAG);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(look.dp(24), look.dp(32), look.dp(24), look.dp(24));
        line(look, form, WebViewAge.title(provider, version), 20);
        line(look, form, WebViewAge.reason(provider, version), 15);
        line(look, form, WebViewAge.step(version, play), 15);
        TextView button = look.primary(WebViewAge.button(version, play), () -> {
            if (play && open(activity, store)) return;
            if (!open(activity, new Intent("android.settings.SYSTEM_UPDATE_SETTINGS")) && !open(activity, new Intent(Settings.ACTION_DEVICE_INFO_SETTINGS)))
                open(activity, new Intent(Settings.ACTION_SETTINGS));
        });
        LinearLayout.LayoutParams place = new LinearLayout.LayoutParams(-1, look.dp(56));
        place.topMargin = look.dp(12);
        form.addView(button, place);
        ScrollView scroll = new ScrollView(activity); // large text on a small phone keeps the button in reach
        scroll.addView(form);
        content.addView(scroll, new FrameLayout.LayoutParams(-1, -1));
    }

    private static void line(PairLook look, LinearLayout form, String words, int size) {
        TextView view = look.text(words, size, look.dark ? 0xFFFFFFFF : 0xFF000000, false);
        view.setGravity(android.view.Gravity.START);
        view.setTextAlignment(View.TEXT_ALIGNMENT_VIEW_START);
        view.setPadding(0, 0, 0, look.dp(12));
        form.addView(view);
    }

    private static boolean open(Activity activity, Intent intent) {
        try { activity.startActivity(intent); return true; } catch (RuntimeException error) { return false; } // not on this phone, or closed to apps
    }
}
