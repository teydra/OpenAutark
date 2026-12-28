// Every window on the screen with its nodes, the bubble's overlay among them (probe/Read.java reads the active window alone, and the
// bubble is never that). Accessibility services stay on, as there. Runs as shell:
//   CLASSPATH=/data/local/tmp/windows.jar app_process /data/local/tmp Windows
import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.UiAutomation;
import android.graphics.Rect;
import android.os.HandlerThread;
import android.os.Looper;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import java.util.List;
import java.util.concurrent.TimeoutException;

public class Windows {
    static final StringBuilder out = new StringBuilder();

    public static void main(String[] args) { Looper.prepareMainLooper(); new Thread(Windows::read).start(); Looper.loop(); }

    static void read() {
        int exit = 0;
        try {
            HandlerThread thread = new HandlerThread("read"); thread.start();
            Class<?> remote = Class.forName("android.app.IUiAutomationConnection");
            Object own = Class.forName("android.app.UiAutomationConnection").getDeclaredConstructor().newInstance();
            UiAutomation ui = UiAutomation.class.getDeclaredConstructor(Looper.class, remote).newInstance(thread.getLooper(), own);
            UiAutomation.class.getMethod("connect", int.class).invoke(ui, UiAutomation.FLAG_DONT_SUPPRESS_ACCESSIBILITY_SERVICES);
            AccessibilityServiceInfo info = ui.getServiceInfo();
            info.flags |= AccessibilityServiceInfo.FLAG_RETRIEVE_INTERACTIVE_WINDOWS;
            ui.setServiceInfo(info);
            try { ui.waitForIdle(300, 2000); } catch (TimeoutException busy) { /* read as it stands */ }
            List<AccessibilityWindowInfo> windows = ui.getWindows();
            for (int i = 0; i < 10 && windows.isEmpty(); i++) { Thread.sleep(200); windows = ui.getWindows(); }
            for (AccessibilityWindowInfo window : windows) {
                Rect box = new Rect(); window.getBoundsInScreen(box);
                out.append("<window type=\"").append(window.getType()).append("\" bounds=\"").append(box(box)).append("\" />\n");
                AccessibilityNodeInfo root = window.getRoot();
                if (root != null) walk(root);
            }
            System.out.print(out);
            UiAutomation.class.getMethod("disconnect").invoke(ui);
        } catch (Throwable error) { error.printStackTrace(); exit = 1; }
        System.out.flush(); System.exit(exit);
    }

    static void walk(AccessibilityNodeInfo node) {
        Rect box = new Rect(); node.getBoundsInScreen(box);
        out.append("<node text=\"").append(plain(node.getText())).append("\" resource-id=\"").append(plain(node.getViewIdResourceName()))
            .append("\" class=\"").append(plain(node.getClassName())).append("\" package=\"").append(plain(node.getPackageName()))
            .append("\" content-desc=\"").append(plain(node.getContentDescription())).append("\" hint=\"").append(plain(node.getHintText()))
            .append("\" bounds=\"").append(box(box)).append("\" />\n");
        for (int i = 0; i < node.getChildCount(); i++) {
            AccessibilityNodeInfo child = node.getChild(i);
            if (child != null && child.isVisibleToUser()) walk(child);
        }
    }

    static String box(Rect box) { return "[" + box.left + "," + box.top + "][" + box.right + "," + box.bottom + "]"; }

    static String plain(CharSequence text) {
        return text == null ? "" : text.toString().replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("\n", "&#10;");
    }
}
