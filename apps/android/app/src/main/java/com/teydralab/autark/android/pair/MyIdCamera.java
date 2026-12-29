// Owns: ScanView above the running app page. Never: a picture from storage, a company pairing or what a code means.
package com.teydralab.autark.android.pair;

import android.app.Activity;
import android.content.pm.PackageManager;
import android.view.Gravity;
import android.view.View;
import android.widget.FrameLayout;
import android.widget.TextView;
import com.teydralab.autark.android.person.PersonPage;

public final class MyIdCamera extends FrameLayout {
    private final ScanView camera;
    private final PersonPage.Scan scan;

    public MyIdCamera(Activity activity, PersonPage.Scan scan, Runnable back) {
        super(activity);
        this.scan = scan;
        setClickable(true);
        PairLook look = new PairLook(activity);
        TextView hint = look.text(scan.forFriend() ? "Scan the code your friend shows under People." : "Scan the QR code of My ID on your other device.", 16, 0xFFFFFFFF, true);
        hint.setBackgroundColor(0xAA000000);
        hint.setPadding(look.dp(16), look.dp(12), look.dp(16), look.dp(12));
        camera = new ScanView(activity, look, code -> {
            if (!hasWindowFocus() || !isShown()) return false;
            boolean taken = scan.read(code, hint::setText);
            if (taken) back.run();
            return taken;
        }, () -> hint.setText(scan.forFriend() ? "The camera is not available. Close it in other apps, or type your friend's My ID." : "The camera is not available. Close it in other apps, or type My ID."));
        addView(camera, new LayoutParams(-1, -1));
        addView(hint, new LayoutParams(-1, -2, Gravity.BOTTOM));
        View close = look.quiet("Close", 0xFFFFFFFF, back);
        close.setBackground(look.round(0xAA000000, 16, 0));
        LayoutParams at = new LayoutParams(-2, -2, Gravity.TOP | Gravity.START);
        at.setMargins(look.dp(12), look.dp(12), 0, 0);
        addView(close, at);
        camera.start();
    }

    public void stop() { camera.stop(); scan.closed(); }

    public boolean permission(int code, int[] results) {
        if (code != ScanView.CAMERA_REQUEST) return false;
        camera.permission(results != null && results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED);
        return true;
    }
}
