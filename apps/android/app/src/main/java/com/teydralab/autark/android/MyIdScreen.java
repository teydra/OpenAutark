// Owns: the phone around PersonPage. Only the installed app's main page has a port here. The page asks for a native pad,
// but only the pad gives an entry its numbers. App headers and links never carry a press or a code.
// Never: a company, a second WebView, or a connection. With Parts.ON off no instance is made.
package com.teydralab.autark.android;

import android.graphics.Bitmap;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.view.accessibility.AccessibilityManager;
import android.webkit.WebView;
import android.widget.FrameLayout;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.WriterException;
import com.google.zxing.common.BitMatrix;
import com.google.zxing.qrcode.QRCodeWriter;
import com.teydralab.autark.android.pair.MyIdCamera;
import com.teydralab.autark.android.person.OwnInput;
import com.teydralab.autark.android.person.PersonPage;
import com.teydralab.autark.android.person.Start;
import com.teydralab.autark.android.person.Timers;
import com.teydralab.autark.android.phoneuse.UseService;
import com.teydralab.autark.android.relay.Json;
import java.io.ByteArrayOutputStream;
import java.util.Map;
import java.util.function.Consumer;
import org.json.JSONObject;

final class MyIdScreen implements PersonPage.Here, Timers {
    private final MainActivity activity;
    /** The page of a phone without a company; null while it is switched off. */
    private final HomePage home;
    private final Handler main = new Handler(Looper.getMainLooper());
    final PersonPage page = new PersonPage(this, Start::with, main::post, this);
    private final OwnInput input = new OwnInput();
    private WebView web;
    private MyIdPad pad;
    private MyIdCamera camera;
    private Runnable status, returned;
    private final Runnable change = page::updated;
    private final Consumer<Map<String, Object>> friends = page::friends;

    MyIdScreen(MainActivity activity, HomePage home) { this.activity = activity; this.home = home; }

    @Override public Map<String, Object> home() { return home == null ? null : home.person(); }
    @Override public void linkedUser() { if (home != null) home.linkedUser(); }
    @Override public String newUser(String name, String picture) { return home.newUser(name, picture); }

    void open(WebView view, Consumer<String> send, Runnable status) {
        web = view;
        this.status = status;
        // The last screen may have let go while this same page slept. Even an unchanged number needs a fresh picture.
        returned = () -> send.accept(Json.write(Json.map("t", "myId.updated", "anew", true)));
        pad = new MyIdPad(activity, this, view, send);
        page.opened(send);
        Start.onChanged(change);
        Start.onFriends(friends);
    }

    boolean ready() {
        if (web == null || AgentScreen.aside(activity)) return false;
        main.removeCallbacks(status);
        if (page.runs()) return true;
        // A quick return can overlap the last service's shutdown. Its successor starts without another onResume.
        if (activity.inFront()) main.postDelayed(status, 500);
        return false;
    }

    void close() {
        if (web == null) return;
        Start.offChanged(change);
        Start.offFriends(friends);
        page.closed();
        pad.close();
        cameraOff();
        input.clear();
        main.removeCallbacks(status);
        returned = null;
        web = null;
        pad = null;
        status = null;
    }

    void front() {
        MyIdNotice.here(this, true);
        if (web == null) return;
        Start.onChanged(change);
        Start.onFriends(friends);
        returned.run();
        status.run();
        if (asks()) MyIdNotice.seen(activity);
    }

    void away() {
        MyIdNotice.here(this, false);
        if (status != null) main.removeCallbacks(status);
        page.press.away();
        input.clear();
        if (pad != null) pad.forget();
    }

    boolean asks() { return pad != null && pad.asks() && activity.inFront(); }

    void heard(JSONObject word, String text) {
        if (web == null || AgentScreen.aside(activity)) return;
        if (!"myId.pad".equals(word.optString("t"))) { page.heard(text); return; }
        pad.place(word);
        if (asks()) MyIdNotice.seen(activity);
    }

    @Override public Object set(Runnable work, long ms) { main.postDelayed(work, ms); return work; }
    @Override public void clear(Object timer) { main.removeCallbacks((Runnable) timer); }
    @Override public long now() { return SystemClock.elapsedRealtime(); }
    @Override public long acted() { return UseService.acted(); }
    @Override public boolean aside() { return AgentScreen.aside(activity); }
    @Override public boolean reader() {
        AccessibilityManager access = activity.getSystemService(AccessibilityManager.class);
        return access != null && access.isTouchExplorationEnabled();
    }

    static boolean glass(MotionEvent event) {
        InputDevice source = event.getDevice();
        return event.getDeviceId() > 0 && source != null && !source.isVirtual() && event.isFromSource(InputDevice.SOURCE_TOUCHSCREEN)
            && event.getPointerCount() == 1 && event.getToolType(0) == MotionEvent.TOOL_TYPE_FINGER
            && (event.getFlags() & (MotionEvent.FLAG_WINDOW_IS_OBSCURED | MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED)) == 0;
    }

    void touch(MotionEvent event) {
        if (web == null) return;
        input.clear();
        page.press.touched(event.getActionMasked() == MotionEvent.ACTION_UP && glass(event) && visible() && camera == null, now());
    }

    private boolean visible() {
        return web != null && activity.inFront() && web.isShown() && web.hasWindowFocus() && !aside();
    }

    /** Touches here never count for a button on the web page. */
    void key(String name, String value, String group, boolean instead) {
        page.press.touched(name != null && visible(), now());
        input.clear();
        if (name != null) input.pressed(name, value, group, instead);
    }

    @Override public boolean matches(String name, Map<String, Object> params) {
        return visible() && camera == null && input.takes(name, params);
    }

    @Override public String camera(PersonPage.Scan scan) {
        if (!visible() || camera != null || !(web.getParent() instanceof FrameLayout)) return "The camera is not available.";
        camera = new MyIdCamera(activity, scan, this::cameraOff);
        ((FrameLayout) web.getParent()).addView(camera, new FrameLayout.LayoutParams(-1, -1));
        return null;
    }

    @Override public void cameraOff() {
        MyIdCamera was = camera;
        camera = null;
        if (was == null) return;
        was.stop();
        if (was.getParent() instanceof FrameLayout parent) parent.removeView(was);
        page.press.away();
    }

    boolean permission(int code, int[] results) { return camera != null && camera.permission(code, results); }
    boolean back() { if (camera == null) return false; cameraOff(); return true; }
    @Override public boolean ofCompany(String code) { return ConnectionAddress.scanned(code) != null; }
    @Override public void digits(boolean shown) { if (web != null) web.setKeepScreenOn(shown); }

    @Override public String picture(String text) {
        BitMatrix bits;
        try { bits = new QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 512, 512); }
        catch (WriterException error) { throw new IllegalStateException(); }
        Bitmap image = Bitmap.createBitmap(bits.getWidth(), bits.getHeight(), Bitmap.Config.ARGB_8888);
        try {
            int[] row = new int[bits.getWidth()];
            for (int y = 0; y < bits.getHeight(); y++) {
                for (int x = 0; x < row.length; x++) row[x] = bits.get(x, y) ? 0xFF000000 : 0xFFFFFFFF;
                image.setPixels(row, 0, row.length, 0, y, row.length, 1);
            }
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            if (!image.compress(Bitmap.CompressFormat.PNG, 100, bytes)) throw new IllegalStateException();
            return "data:image/png;base64," + Base64.encodeToString(bytes.toByteArray(), Base64.NO_WRAP);
        } finally { image.recycle(); }
    }
}
