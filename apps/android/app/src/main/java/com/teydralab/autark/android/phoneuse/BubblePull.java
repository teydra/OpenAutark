// Owns: the way back to the hidden to-do bubble (owner 19.11.2026: "dass man die dann noch ganz schnell wieder anbekommt"
// – the round icon left of the title in the app's top row, ui/pwa/bubble-handle.tsx): the page's pull, its moves and its
// drop (NativePort, screen px) bring the bubble out under the finger and let it follow (TodoButton.comeOut / follow);
// while the bubble is out a pull does nothing (one bubble) and a tap on the icon puts it back in (back). Phone use off (the service not running, the disclosure not
// agreed): the pull opens the way to turn it on (UseDisclosure, which goes on to Android's Accessibility settings –
// agreed before, straight there with a toast that says what to switch; never a silent jump); a
// build without phone use offers its phone-use build (PhoneUseUpgrade), except where the bubble floats without it: the website's
// Lite asks for "Display over other apps" instead (FloatBubble). The page hears the state – whether this build
// has a bubble at all, whether the bubble is out – through the one listener (NativePort: 'bubble.state').
// Also the header's moon (29.12.2026, moon): Moonwalk's live session starts from the app as from the dot's panel, whether the dot is out or
// not, and the app steps back once it listens. Something still off: the one screen that turns it on (UseDisclosure, MOON), and then
// the session starts by itself (moonGoes) – for MOON_WAITS_MS, then nobody expects it any more.
// Never: turns phone use on by itself, or keeps any state but whether the current gesture brought the bubble out and that a moon waits.
package com.teydralab.autark.android.phoneuse;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import com.teydralab.autark.android.AgentsHere;
import com.teydralab.autark.android.MainActivity;
import com.teydralab.autark.android.PhoneUseUpgrade;

public final class BubblePull {
    /** The bubble's state for the page (main thread): `available` – this build has a bubble; `out` – it is on the screen. */
    public interface State { void changed(boolean available, boolean out); }

    private static State listener;
    /** The current gesture brought the bubble out: its moves and its drop place it. */
    private static boolean pulling;

    private BubblePull() {}

    /** `state` hears every change from now on (null: nobody); it hears the current state at once. Main thread. */
    public static void listen(Context context, State state) {
        listener = state;
        if (state != null) state.changed(available(context), out());
    }

    /** Stops `state` – only while it is still the one. */
    public static void unlisten(State state) { if (listener == state) listener = null; }

    /** The bubble came or went (TodoButton). Main thread. */
    static void changed(Context context) {
        State state = listener;
        if (state != null) state.changed(available(context), out());
    }

    private static boolean available(Context context) { return UseConsent.available(context) || BubbleHost.floats(context); }

    private static boolean out() {
        TodoButton todo = BubbleHost.todo();
        return todo != null && todo.out();
    }

    /** Settings → Moonwalk links to the existing switches; the page cannot change them. */
    public static void gear(Activity activity) {
        UseService service = UseService.current();
        if (FloatBubble.button() == null && (service == null || !UseConsent.agreed(activity))) { enable(activity); return; }
        TodoButton todo = BubbleHost.todo();
        if (todo != null) todo.openGear();
    }

    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    private static final long MOON_WAITS_MS = 10 * 60_000L;
    /** After the switch in Android's settings, or the tap on its screen: that window goes first. */
    private static final long MOON_AFTER_MS = 600;
    /** Until when a moon tapped while something was off still starts by itself; 0: none waits. */
    private static long moonUntil;

    /** The moon in the app's header: the bubble listens, and the app steps back; one that runs already is shown. Main thread. */
    public static void moon(Activity activity) {
        if (!UseConsent.available(activity)) { PhoneUseUpgrade.prompt(activity); return; }
        UseService service = UseService.current();
        TodoButton todo = service == null ? null : service.todo();
        if (todo == null || !UseConsent.agreed(activity)) { askMoon(activity); return; }
        todo.moonwalk(MainActivity::stepBehind);
    }

    /** Opens the one screen that turns on what Moonwalk needs; the moon waits for it. */
    static void askMoon(Context context) {
        moonUntil = SystemClock.elapsedRealtime() + MOON_WAITS_MS;
        Intent screen = new Intent(context, UseDisclosure.class).putExtra(UseDisclosure.MOON, true);
        if (!(context instanceof Activity)) screen.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { context.startActivity(screen); } catch (RuntimeException error) { moonUntil = 0; EnablePrompt.show(context); }
    }

    /** "Not now", or its screen closed. */
    static void moonStays() { moonUntil = 0; }

    /** Something was turned on (UseService): a waiting moon starts now, unless something is still off. */
    static void moonGoes() {
        if (moonUntil == 0) return;
        MAIN.postDelayed(() -> {
            UseService service = UseService.current();
            TodoButton todo = service == null ? null : service.todo();
            if (moonUntil == 0 || todo == null || !AgentsHere.screen(service)) return;
            boolean late = SystemClock.elapsedRealtime() > moonUntil;
            moonUntil = 0;
            if (!late) todo.moonOn(MainActivity::stepBehind);
        }, MOON_AFTER_MS);
    }

    /** The page's pull at (x, y) screen px (x < 0: no place, e.g. a keyboard press – the bubble's last place). Main thread. */
    public static void pull(Activity activity, int x, int y) {
        pulling = false;
        UseService service = UseService.current();
        if (FloatBubble.button() == null && (service == null || !UseConsent.agreed(activity))) { enable(activity); return; }
        TodoButton todo = BubbleHost.todo();
        if (todo == null || todo.out()) return; // one bubble: the page shows that it is out
        todo.comeOut(x, y);
        pulling = todo.out();
    }

    /** The finger moved on (screen px); `drop` ends the gesture with the bubble there. Main thread. */
    public static void move(int x, int y, boolean drop) {
        if (!pulling) return;
        TodoButton todo = BubbleHost.todo();
        if (todo != null) todo.follow(x, y, drop);
        if (drop) pulling = false;
    }

    /** The finger lifted on the icon's own place (owner 26.11.2026: pushed back exactly it clicks in): the bubble goes, like with the ✕. Main thread. */
    public static void park() {
        android.util.Log.i("Autark", "bubble park heard, pulling=" + pulling);
        if (!pulling) return;
        pulling = false;
        TodoButton todo = BubbleHost.todo();
        if (todo != null) todo.park();
    }

    /** The icon tapped while the bubble is out (S9 16.12.2026: a second tap did nothing): it goes back in – the icon is its one switch. Main thread. */
    public static void back() {
        pulling = false;
        TodoButton todo = BubbleHost.todo();
        if (todo != null && todo.out()) todo.goBack();
    }

    /** Where the app's header icon sits (its middle, screen px; x < 0: not shown). The page says it when the icon appears, moves or goes. Main thread. */
    private static int homeX = -1, homeY = -1;
    public static void home(int x, int y) { homeX = x; homeY = y; }

    /** The icon's middle when the finger (x, y) or the bubble's own middle (dotX, dotY) lies within `radius` of it (TodoPlace.home) – the bubble's own drag clicks it in there (owner 26.11.2026); else null. */
    static int[] homeNear(int x, int y, int dotX, int dotY, int radius) {
        if (!TodoPlace.home(x, y, dotX, dotY, homeX, homeY, radius)) return null;
        return new int[] { homeX, homeY };
    }

    /** The way to the bubble's service where it is off (also "Hey Autark", Hotword.asked): its disclosure, Lite's one question, or the full app. */
    static void enable(Activity activity) {
        if (BubbleHost.floats(activity)) { FloatBubble.ask(activity); return; }
        if (!UseConsent.available(activity)) { PhoneUseUpgrade.prompt(activity); return; }
        try { activity.startActivity(new Intent(activity, UseDisclosure.class)); } catch (RuntimeException error) { EnablePrompt.show(activity); }
    }
}
