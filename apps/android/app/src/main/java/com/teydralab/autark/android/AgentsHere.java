// Owns: "May agents work on this phone?" (Stanislaus, 22.12.2026: one switch, on the phone itself, in one place with phone use): the
// stored choice, the one beneath it for the phone's screen and apps, and what follows from them. The phone refuses by itself (UseLink
// asks here before every step), so off holds with the PC gone or older; each company's PC is told and shows it (UseLink, phoneUse.agents).
// Off ends what runs: a step, a question, a recording, the phone's own agents (phonepc/PhonePc), what full access runs, code an agent wrote (code/AgentCode). What was on beneath it stays
// remembered and comes back with it. Only in the full version from the website: the Lite app and the Play builds have no such
// switch and go on as they were. Rules and words: AgentsRule.
// Never: turns anything on by itself (an update leaves the choice open and every part as it was), or stands in for Android's own rights.
package com.teydralab.autark.android;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import com.teydralab.autark.android.AgentsRule.Choice;
import com.teydralab.autark.android.code.AgentCode;
import com.teydralab.autark.android.phonepc.PhonePc;
import com.teydralab.autark.android.phoneuse.SharedFiles;
import com.teydralab.autark.android.phoneuse.UseConsent;
import com.teydralab.autark.android.phoneuse.UseDisclosure;
import com.teydralab.autark.android.phoneuse.UseService;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.shell.FullAccess;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CopyOnWriteArraySet;

public final class AgentsHere {
    private static final String CHOICE = "choice", TAPS = "taps", SCREEN = "screen", TOLD = "told:";
    private static final Handler MAIN = new Handler(Looper.getMainLooper());
    /** Every company's link: it tells its PC. */
    private static final Set<Runnable> LINKS = new CopyOnWriteArraySet<>();
    private static volatile Runnable ear;

    private AgentsHere() {}

    /** Whether this app has the switch: the full version from the website. */
    public static boolean built(Context context) { return SelfUpdate.BUILT && UseConsent.available(context); }

    /** Agents may do anything here at all. */
    public static boolean allowed(Context context) { return AgentsRule.allowed(built(context), choice(context)); }

    /** Agents may use the screen and the apps, as far as the person's choice goes (the agreement and Android's switch come on top). */
    public static boolean screen(Context context) { return AgentsRule.screen(built(context), choice(context), wanted(context)); }

    /** What an agent reads when the person said no. */
    public static String refusal(Context context) { return allowed(context) ? AgentsRule.SCREEN_OFF : AgentsRule.OFF; }

    /** For the open page's rows; null, so none, in an app without the switch. */
    static Map<String, Object> state(Context context) {
        if (!built(context)) return null;
        Choice choice = choice(context);
        boolean anything = UseConsent.agreed(context) || SharedFiles.any(context) || PhonePc.wanted(context);
        AgentsRule.Screen screen = AgentsRule.screenShown(choice, wanted(context), UseConsent.agreed(context), UseService.current() != null);
        return Json.map("t", "agentsHere", "on", AgentsRule.shown(choice, anything), "asks", AgentsRule.asks(choice, anything), "screen", screen.name().toLowerCase(Locale.ROOT),
            "screenAsks", AgentsRule.screenAsks(choice, wanted(context), UseConsent.agreed(context)));
    }

    /** The person's tap on the switch. */
    static void set(Activity activity, boolean on) {
        if (!built(activity)) return;
        SharedPreferences kept = prefs(activity);
        kept.edit().putString(CHOICE, (on ? Choice.ON : Choice.OFF).name()).putInt(TAPS, kept.getInt(TAPS, 0) + 1).commit();
        if (!on) end(activity);
        else {
            PhonePc.opened(activity);
            // Nothing beneath it is there yet: what the first of them needs is asked right away.
            if (!usable(activity) && !SharedFiles.any(activity) && !PhonePc.wanted(activity)) { setScreen(activity, true); return; }
        }
        changed();
    }

    /** The person's tap on "Use its screen and apps". On leads to what is still missing: the agreement, Android's switch. */
    static void setScreen(Activity activity, boolean on) {
        if (!built(activity) || !allowed(activity)) return;
        prefs(activity).edit().putBoolean(SCREEN, on).commit();
        if (!on) { UseService.halt(); PhoneUseAsk.cancel(activity); FullAccess.stopped(); }
        else if (!usable(activity)) activity.startActivity(new Intent(activity, UseDisclosure.class));
        changed();
    }

    /** The person's "Turn on" at Moonwalk's own screen (UseDisclosure), which says that agents get it back, too: both switches in one. */
    public static void allowMoon(Activity activity) {
        if (screen(activity)) return; // on, or an app without the switch
        SharedPreferences kept = prefs(activity);
        kept.edit().putString(CHOICE, Choice.ON.name()).putInt(TAPS, kept.getInt(TAPS, 0) + 1).putBoolean(SCREEN, true).commit();
        PhonePc.opened(activity);
        changed();
    }

    /** What a company's PC is told after each attach. */
    public static final class Word {
        public final boolean on, news;
        private final int taps;
        private Word(boolean on, boolean news, int taps) { this.on = on; this.news = news; this.taps = taps; }
    }

    /** `device`: this phone's id in that company. Null in an app without the switch: its PC keeps the one it has. */
    public static Word word(Context context, String device) {
        if (!built(context)) return null;
        SharedPreferences kept = prefs(context);
        int taps = kept.getInt(TAPS, 0);
        return new Word(allowed(context), AgentsRule.news(taps, kept.getInt(TOLD + device, 0)), taps);
    }

    /** The PC took `word` and says how it has this phone now. */
    public static void heard(Context context, String device, Word word, boolean pcOn) {
        SharedPreferences kept = prefs(context);
        kept.edit().putInt(TOLD + device, word.taps).commit();
        if (!AgentsRule.keepsOff(choice(context), word.news, word.taps, kept.getInt(TAPS, 0), pcOn)) return;
        kept.edit().putString(CHOICE, Choice.OFF.name()).commit();
        end(context);
        changed();
    }

    /** Off: what agents have open on this phone ends now. The person's own bubble and Android's rights stay. */
    private static void end(Context context) {
        UseService.halt();
        SharedFiles.cancel(context);
        PhoneUseAsk.cancel(context);
        PhonePc.halt(context);
        FullAccess.stopped();
        AgentCode.stopped();
    }

    public static void link(Runnable listener) { LINKS.add(listener); }
    public static void unlink(Runnable listener) { LINKS.remove(listener); }
    /** The open page's port, heard on the main thread. */
    static void listen(Runnable listener) { ear = listener; }
    static void unlisten(Runnable listener) { if (ear == listener) ear = null; }

    private static void changed() {
        for (Runnable link : LINKS) link.run();
        tell();
    }

    /** What the page's rows show changed elsewhere (phone use came or went, shared files). */
    public static void tell() { MAIN.post(() -> { Runnable now = ear; if (now != null) now.run(); }); }

    private static boolean usable(Context context) { return UseConsent.agreed(context) && UseService.current() != null; }
    private static boolean wanted(Context context) { return prefs(context).getBoolean(SCREEN, true); }

    private static Choice choice(Context context) {
        try { return Choice.valueOf(prefs(context).getString(CHOICE, Choice.NONE.name())); }
        catch (IllegalArgumentException unknown) { return Choice.OFF; } // a word this version does not know: rather no than yes
    }

    private static SharedPreferences prefs(Context context) { return context.getApplicationContext().getSharedPreferences("agents-here", Context.MODE_PRIVATE); }
}
