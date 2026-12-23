package com.teydralab.autark.android.phoneuse;

import android.content.Context;
import com.teydralab.autark.android.relay.Json;
import java.lang.reflect.Field;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/** THROWAWAY (task 8.1.8): the phone hears one silent second as a dictation does, and what it knows of a company's plan login. */
public final class TestLogin {
    private TestLogin() { }

    /** A dictation at the plan by the phone itself: the login comes from the PC and is kept. Not the main thread. */
    public static String hear() {
        UseLink link = UseLink.linked();
        if (link == null) return "failed: no link";
        String came;
        try { came = "heard " + link.hearing().hear(silence(), "audio/wav", null); }
        catch (PlanHearing.Missed missed) { came = "missed: " + missed.getMessage(); }
        catch (InterruptedException stopped) { came = "stopped"; }
        return Json.write(Json.map("place", link.origin(), "came", came));
    }

    /** `memory`: the places this process holds a login of; `reads`: the one of `place` can be read from the disk with the Keystore's key. */
    public static String known(Context context, String place) {
        try {
            Field held = PlanHearing.class.getDeclaredField("logins");
            held.setAccessible(true);
            List<Object> places;
            synchronized (PlanHearing.class) { places = new ArrayList<>(((Map<?, ?>) held.get(null)).keySet()); }
            return Json.write(Json.map("memory", places, "reads", KeptLogins.of(context).load(place) != null));
        } catch (ReflectiveOperationException | RuntimeException wrong) { return "failed: " + wrong; }
    }

    private static byte[] silence() {
        int bytes = 32_000;
        return ByteBuffer.allocate(44 + bytes).order(ByteOrder.LITTLE_ENDIAN).put(ascii("RIFF")).putInt(36 + bytes).put(ascii("WAVEfmt ")).putInt(16)
                .putShort((short) 1).putShort((short) 1).putInt(16_000).putInt(32_000).putShort((short) 2).putShort((short) 16).put(ascii("data")).putInt(bytes).array();
    }

    private static byte[] ascii(String text) { return text.getBytes(StandardCharsets.US_ASCII); }
}
