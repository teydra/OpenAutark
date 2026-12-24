// Owns: whose screen the app is on (Stanislaus 23.12.2026: an agent in Trust AI uses Autark's own app on its screen like any
// other). That screen is a display of its own which the PC's helper made (desktop: resources/phone-display) and which carries
// the sign of the agent's company in its name, so the app there is that company's alone (Companies.screen): it shows and
// acts for no other one, and with none it knows it says so (closed). `aside` is any display but the phone's own: what is
// tapped there reaches the PC marked so (NativePort), because a person's own tap is asked on the phone's own screen.
// Never: stores anything, or trusts a page to say where it is.
package com.teydralab.autark.android;

import android.app.Activity;
import android.content.res.Configuration;
import android.graphics.Color;
import android.os.Build;
import android.view.Display;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

final class AgentScreen {
    private AgentScreen() {}

    /** The app is on another display than the phone's own. */
    static boolean aside(Activity activity) {
        Display on = display(activity);
        return on != null && on.getDisplayId() != Display.DEFAULT_DISPLAY;
    }

    /** The company sign of the agents' screen the app is on ("" for one that names none); null on every other. */
    static String sign(Activity activity) { return aside(activity) ? Companies.signIn(display(activity).getName()) : null; }

    @SuppressWarnings("deprecation")
    private static Display display(Activity activity) {
        return Build.VERSION.SDK_INT >= 30 ? activity.getDisplay() : activity.getWindowManager().getDefaultDisplay();
    }

    /** Fills content where the screen's company is not on this phone. */
    static void closed(Activity activity, FrameLayout content) {
        content.removeAllViews();
        float dp = activity.getResources().getDisplayMetrics().density;
        LinearLayout form = new LinearLayout(activity);
        form.setOrientation(LinearLayout.VERTICAL);
        form.setPadding(Math.round(24 * dp), Math.round(32 * dp), Math.round(24 * dp), Math.round(24 * dp));
        content.addView(form, new FrameLayout.LayoutParams(-1, -1));
        form.addView(text(activity, "This company is not on this phone", 20, dp));
        form.addView(text(activity, "An agent works on this screen, so Autark shows only the agent's own company here.", 15, dp));
    }

    private static TextView text(Activity activity, String value, int size, float dp) {
        boolean dark = (activity.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
        TextView view = new TextView(activity);
        view.setText(value); view.setTextSize(size); view.setTextColor(dark ? Color.WHITE : Color.BLACK);
        view.setPadding(0, 0, 0, Math.round(12 * dp));
        return view;
    }
}
