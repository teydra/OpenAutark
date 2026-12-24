// "Code from agents": an agent on a linked PC sends a small program, the app runs it here with its own rights and Android's own
// questions, and the PC hears the result (op `code` of phoneUse.request; the contract is in apps/desktop/src/shared/api/methods-phone.ts).
// Owns: the door: who may, one code at a time on this phone, and every way a run ends from outside.
// Never: works while agents may not use this phone (AgentsHere) or without this company's switch (CodeSwitch); both are looked at on
// every request. It needs neither the screen nor phone use, so it also works while the phone lies dark.
package com.teydralab.autark.android.code;

import android.app.Activity;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import com.teydralab.autark.android.AgentsHere;
import com.teydralab.autark.android.PhoneUseAsk;
import com.teydralab.autark.android.UpdatePhoneGate;
import com.teydralab.autark.android.phoneuse.UseConsent;
import com.teydralab.autark.android.relay.Json;
import com.teydralab.autark.android.relay.PageLink;
import java.util.Map;
import java.util.Objects;

public final class AgentCode {
    private static final int NOTICE = 4116;
    private static CodeRun current;

    private AgentCode() { }

    /** Not in the Lite app: it has no switch "Agents may work on this phone" to stand in front. */
    public static boolean available(Context context) { return UseConsent.available(context); }

    public static void open(Activity activity, String device) { if (available(activity) && device != null) activity.startActivity(CodeSetup.intent(activity, device)); }

    /** One request (the link's thread, so nothing here waits). */
    public static void request(Context context, String device, Map<String, Object> request, PageLink.Reply reply) {
        Context app = context.getApplicationContext();
        if (!available(app)) { reply.error("unavailable", "The Lite edition of the Autark app has no code field; the full one from openautark.com has it."); return; }
        if (!CodeGate.possible()) { reply.error("unavailable", CodeGate.NEEDS_64); return; }
        if (!CodeSwitch.on(app, device)) {
            if (CodeSwitch.asks(app, device)) ask(app, device);
            reply.error("off", CodeSwitch.OFF);
            return;
        }
        Object input = request.get("args");
        @SuppressWarnings("unchecked") Map<String, Object> args = input instanceof Map ? (Map<String, Object>) input : Json.map();
        CodeRules.Asked asked = CodeRules.asked(args);
        if (asked.wrong != null) { reply.error("bad_request", asked.wrong); return; }
        CodeRun run;
        synchronized (AgentCode.class) {
            if (current != null) { reply.error("conflict", "Another piece of code is still running on this phone. Try again when it has ended."); return; }
            if (!UpdatePhoneGate.beginStep()) { reply.error("unavailable", "Autark is installing its update. Try again when the phone reconnects."); return; }
            current = run = new CodeRun(app, device, Json.str(request, "job"), Json.str(request, "by"), asked, reply, AgentCode::free);
        }
        // A switch that went off in between has ended nothing yet, because there was nothing.
        if (!AgentsHere.allowed(app)) run.stop("off", AgentsHere.refusal(app));
        else if (!CodeSwitch.on(app, device)) run.stop("off", CodeSwitch.OFF);
        new Thread(run, "agent-code-run").start();
    }

    private static void free() {
        synchronized (AgentCode.class) { current = null; }
        UpdatePhoneGate.endStep();
    }

    /** Agents wait for the switch: the person can open its page from here. Told once per company; after that the agent asks in its chat. */
    private static void ask(Context context, String device) {
        PendingIntent open = PendingIntent.getActivity(context, NOTICE, CodeSetup.intent(context, device).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        PhoneUseAsk.post(context, NOTICE, PhoneUseAsk.builder(context).setOngoing(false).setContentTitle("An AI agent wants to run code on this phone")
            .setContentText("Tap to read what that means and to allow it.").setContentIntent(open).build());
    }

    static void settled(Context context) {
        NotificationManager notices = context.getSystemService(NotificationManager.class);
        if (notices != null) notices.cancel(NOTICE);
    }

    private static CodeRun running(String device) {
        synchronized (AgentCode.class) { return current != null && (device == null || device.equals(current.device)) ? current : null; }
    }

    /** The PC's job is over, whatever its code still does. */
    public static void finished(String device, String job) {
        CodeRun run = running(device);
        if (run != null && Objects.equals(job, run.job)) run.stop("cancelled", "The job that started the code has ended.");
    }

    /** This company's link has ended, or its switch went off. */
    public static void end(String device) {
        CodeRun run = device == null ? null : running(device);
        if (run != null) run.stop("cancelled", "The code was stopped on the phone.");
    }

    /** A switch moved: what runs goes on only while its own company is allowed. */
    static void recheck(Context context) {
        CodeRun run = running(null);
        if (run != null && !CodeSwitch.on(context, run.device)) end(run.device);
    }

    /** Agents may not work on this phone any more. */
    public static void stopped() {
        CodeRun run = running(null);
        if (run != null) run.stop("cancelled", "Work by agents was stopped on the phone.");
    }

    /** The company leaves this phone: its yes and what its code kept go. */
    public static void off(Context context, String device) {
        if (device == null) return;
        Context app = context.getApplicationContext();
        CodeSwitch.forget(app, device);
        end(device);
        CodeContext.forget(app, CodeContext.folder(device));
    }
}
