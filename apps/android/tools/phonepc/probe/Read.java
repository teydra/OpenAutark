// What stands on the screen, as `uiautomator dump` prints it – but with the phone's accessibility services left alone.
// `uiautomator dump` connects with flags 0, and Android then suspends every accessibility service until it is gone: Autark's own
// phone use reads as off at each look, and it is bound anew at the moment of the next tap. Runs as shell:
//   CLASSPATH=/data/local/tmp/read.jar app_process /data/local/tmp Read
import android.app.UiAutomation;
import android.graphics.Rect;
import android.os.HandlerThread;
import android.os.Looper;
import android.view.accessibility.AccessibilityNodeInfo;
import java.util.Arrays;
import java.util.concurrent.TimeoutException;

public class Read {
    static final StringBuilder out = new StringBuilder();

    /** Android's own answers may come over the main looper (37 asks for it), so that one runs and the reading has a thread of its own. */
    public static void main(String[] args) { Looper.prepareMainLooper(); new Thread(Read::read).start(); Looper.loop(); }

    static void read() {
        int exit = 0;
        try {
            HandlerThread thread = new HandlerThread("read"); thread.start();
            Class<?> remote = Class.forName("android.app.IUiAutomationConnection");
            Object own = Class.forName("android.app.UiAutomationConnection").getDeclaredConstructor().newInstance();
            UiAutomation ui;
            try {
                ui = UiAutomation.class.getDeclaredConstructor(Looper.class, remote).newInstance(thread.getLooper(), own);
                UiAutomation.class.getMethod("connect", int.class).invoke(ui, UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
            } catch (NoSuchMethodException other) {
                throw new IllegalStateException(Arrays.toString(UiAutomation.class.getDeclaredConstructors()) + Arrays.toString(UiAutomation.class.getDeclaredMethods()), other);
            }
            try { ui.waitForIdle(400, 3000); } catch (TimeoutException busy) { /* a page that keeps moving is read as it stands */ }
            AccessibilityNodeInfo root = null;
            for (int i = 0; i < 10 && root == null; i++) { root = ui.getRootInActiveWindow(); if (root == null) Thread.sleep(200); }
            if (root == null) System.err.println("no active window");
            else { Rect screen = new Rect(); root.getBoundsInScreen(screen); walk(root, screen); }
            System.out.print(out);
            UiAutomation.class.getMethod("disconnect").invoke(ui);
        } catch (Throwable error) { error.printStackTrace(); exit = 1; }
        System.out.flush(); System.exit(exit);
    }

    static void walk(AccessibilityNodeInfo node, Rect screen) {
        Rect box = new Rect(); node.getBoundsInScreen(box);
        if (!box.intersect(screen)) box.set(0, 0, 0, 0);
        out.append("<node text=\"").append(plain(node.getText())).append("\" resource-id=\"").append(plain(node.getViewIdResourceName()))
            .append("\" class=\"").append(plain(node.getClassName())).append("\" package=\"").append(plain(node.getPackageName()))
            .append("\" content-desc=\"").append(plain(node.getContentDescription())).append("\" clickable=\"").append(node.isClickable())
            .append("\" enabled=\"").append(node.isEnabled()).append("\" password=\"").append(node.isPassword())
            .append("\" bounds=\"").append("[" + box.left + "," + box.top + "][" + box.right + "," + box.bottom + "]").append("\" />\n");
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null && child.isVisibleToUser()) walk(child, screen);
        }
    }

    static String plain(CharSequence text) {
        return text == null ? "" : text.toString().replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("\n", "&#10;");
    }
}
