package com.teydralab.autark.android.phoneuse;

import java.lang.reflect.Field;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;

/**
 * The floating bubble's own recording, step by step, for the proof on a phone (tools/phonepc/real-phone.mjs; build type phonepc): what a
 * finger would tap over another app, where no page's DevTools reach and a look at the screen (uiautomator) would switch the bubble's
 * service off for that moment.
 * Runs on the main thread. Never: takes a picture of the screen (the recording goes out without one).
 */
public final class TestBubble {
    private TestBubble() { }

    /** One step; the answer begins with "failed" when it did not come to what it is for. */
    public static String step(String to) {
        UseService service = UseService.current();
        TodoButton bubble = service == null ? null : service.todo();
        if (bubble == null) return "failed: no bubble (service " + (service == null ? "off" : "on") + ")";
        try {
            switch (to) {
                case "there": return "there, " + field(bubble, "look");
                case "open": call(bubble, "open"); return field(bubble, "look").toString().equals("PANEL") ? "open" : "failed: " + field(bubble, "look");
                case "record": call(bubble, "recordAudio"); return field(bubble, "recording") != null ? "records" : "failed: it does not record";
                case "stop": {
                    Method stop = TodoButton.class.getDeclaredMethod("stopAudio", boolean.class);
                    stop.setAccessible(true);
                    return Boolean.TRUE.equals(stop.invoke(bubble, true)) ? "attached" : "failed: nothing was attached";
                }
                case "send": {
                    ((TodoPost) field(bubble, "post")).missingPage(true); // as after a picture that did not come: the line may go without one
                    Method send = TodoButton.class.getDeclaredMethod("submit", boolean.class);
                    send.setAccessible(true);
                    send.invoke(bubble, true);
                    return "sent";
                }
                case "close": call(bubble, "collapse"); return "closed";
                default: return "failed: unknown";
            }
        } catch (InvocationTargetException error) { return "failed: " + error.getCause();
        } catch (ReflectiveOperationException | RuntimeException error) { return "failed: " + error; }
    }

    private static void call(TodoButton bubble, String name) throws ReflectiveOperationException {
        Method method = TodoButton.class.getDeclaredMethod(name);
        method.setAccessible(true);
        method.invoke(bubble);
    }

    private static Object field(TodoButton bubble, String name) throws ReflectiveOperationException {
        Field field = TodoButton.class.getDeclaredField(name);
        field.setAccessible(true);
        return field.get(bubble);
    }
}
