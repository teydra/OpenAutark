// Owns: what carries the to-do bubble (TodoButton), and what the bubble may do there. One bubble, one code path, two carriers:
// - the background service (KeepAlive) with Android's "Display over other apps" (FloatBubble): the app's own way. Nothing about the apps
//   below is known: no picture of the page, no keyboard, no agent's bubble to dodge;
// - phone use (UseService), while the control add-on's switch is on and the person agreed: what stands below is known then.
// Never: asks for anything.
package com.teydralab.autark.android.phoneuse;

import android.app.Service;
import android.content.Context;
import android.content.ContextWrapper;
import android.graphics.Bitmap;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.view.Display;
import android.view.WindowManager;
import java.util.Collections;
import java.util.List;

final class BubbleHost extends ContextWrapper {
    /** Phone use's service; null where the bubble floats by permission. */
    private final UseService whole;

    private BubbleHost(Context base, UseService whole) {
        super(base);
        this.whole = whole;
    }

    static BubbleHost of(UseService service) { return new BubbleHost(service, service); }

    /** By permission. From Android 11 a window's measures come from a context made for its type; a service's own knows no screen. */
    static BubbleHost floating(Service carrier) {
        return new BubbleHost(screen(carrier), null);
    }

    /** What a window over other apps is made and measured with. */
    static Context screen(Service carrier) {
        Context base = carrier;
        if (Build.VERSION.SDK_INT >= 30) {
            Display screen = carrier.getSystemService(DisplayManager.class).getDisplay(Display.DEFAULT_DISPLAY);
            if (screen != null) base = carrier.createDisplayContext(screen).createWindowContext(WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, null);
        }
        return base;
    }

    /** The bubble that lives now, whoever carries it; null without one. */
    static TodoButton todo() {
        UseService service = UseService.current();
        return service != null ? service.todo() : FloatBubble.button();
    }

    /** The bubble floats by permission: phone use does not carry it now. */
    static boolean floats(Context context) {
        UseService service = UseService.current();
        return service == null || service.todo() == null;
    }

    /** Whether a picture of the page is possible at all; without it Send goes out with the words alone. */
    boolean takesPictures() { return whole != null && Build.VERSION.SDK_INT >= 30; }

    Bitmap capture(BubbleCapture.Session session, long deadline, boolean waitForKeyboard) throws InterruptedException, ShotFail {
        if (whole == null) throw ShotFail.of(ShotFail.Why.BLIND);
        return whole.capture(session, deadline, waitForKeyboard);
    }

    /** What an agent does on this phone: only phone use lets one. */
    boolean agentHolds() { return whole != null && whole.agentHolds(); }
    boolean agentShows() { return whole != null && whole.agentShows(); }
    boolean dark() { return whole != null && whole.dark(); }
    int agentBottom() { return whole == null ? 0 : whole.agentBottom(); }
    int agentTop() { return whole == null ? 0 : whole.agentTop(); }
    UseBubble agentBubble() { return whole == null ? null : whole.agentBubble(); }

    /** What stands below the bubble: only the accessibility service sees it. */
    List<UiWindow> getWindows() { return whole == null ? Collections.emptyList() : whole.getWindows(); }
    UiNode getRootInActiveWindow() { return whole == null ? null : whole.getRootInActiveWindow(); }
    boolean keyboardVisible() { return whole != null && whole.keyboardVisible(); }
    int keyboardTop() { return whole == null ? -1 : whole.keyboardTop(); }
    void hearAnswers(boolean on) { if (whole != null) whole.hearAnswers(on); }

    String homePackage() { return UseService.homePackage(this); }
}
