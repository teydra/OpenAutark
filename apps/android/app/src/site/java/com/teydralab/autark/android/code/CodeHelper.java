// Owns: the object "autark" an agent's code gets: log, ask, until, sleep, location, trash and restore, what each takes and gives
// back in the script's own values, and console.log and its kin as other names of log.
// Never: a call that goes around Android's own question to the person; how a position is measured (CodeLocation) or something is
// moved to the trash (CodeTrash).
package com.teydralab.autark.android.code;

import android.location.Location;
import android.net.Uri;
import android.os.SystemClock;
import java.lang.reflect.Array;
import java.util.ArrayList;
import java.util.List;
import org.mozilla.javascript.Context;
import org.mozilla.javascript.Function;
import org.mozilla.javascript.ScriptRuntime;
import org.mozilla.javascript.Scriptable;
import org.mozilla.javascript.ScriptableObject;
import org.mozilla.javascript.SerializableCallable;
import org.mozilla.javascript.Undefined;
import org.mozilla.javascript.Wrapper;

final class CodeHelper {
    private final CodeScript script;
    private final CodeWire.Host host;
    private final CodeContext context;
    private volatile boolean full;

    CodeHelper(CodeScript script, CodeWire.Host host, CodeContext context) { this.script = script; this.host = host; this.context = context; }

    Scriptable make(Context cx, Scriptable scope) {
        Scriptable autark = cx.newObject(scope), console = cx.newObject(scope);
        SerializableCallable log = (c, s, self, args) -> { log(c, scope, args); return Undefined.instance; };
        put(scope, autark, "log", 1, log);
        for (String name : new String[]{"log", "info", "warn", "error", "debug"}) put(scope, console, name, 1, log);
        put(scope, autark, "ask", 1, (c, s, self, args) -> ask(args));
        put(scope, autark, "until", 2, (c, s, self, args) -> {
            if (args.length == 0 || !(args[0] instanceof Function)) throw CodeScript.error("autark.until takes a function: autark.until(function (done) { … done(value) … }, seconds).");
            return script.until(c, (Function) args[0], seconds(args, 1));
        });
        put(scope, autark, "sleep", 1, (c, s, self, args) -> { script.sleep(c, Math.round(number(args.length == 0 ? null : args[0], 0))); return Undefined.instance; });
        put(scope, autark, "location", 1, (c, s, self, args) -> location(c, scope, args));
        put(scope, autark, "trash", 1, (c, s, self, args) -> move(c, scope, args, true));
        put(scope, autark, "restore", 1, (c, s, self, args) -> move(c, scope, args, false));
        ScriptableObject.putProperty(scope, "console", console);
        return autark;
    }

    private static void put(Scriptable scope, Scriptable on, String name, int length, SerializableCallable body) {
        ScriptableObject.putProperty(on, name, CodeScript.function(scope, name, length, body));
    }

    private void log(Context cx, Scriptable scope, Object[] args) {
        if (full) return;
        StringBuilder line = new StringBuilder();
        for (Object arg : args) line.append(line.length() == 0 ? "" : " ").append(CodeJson.shown(cx, scope, arg));
        full = !host.log(line.toString());
    }

    private String ask(Object[] args) {
        script.own("ask");
        List<Object> given = list(args);
        if (given.isEmpty()) throw CodeScript.error("autark.ask takes a permission, for example autark.ask('READ_CALENDAR').");
        String[] names = new String[given.size()];
        for (int i = 0; i < names.length; i++) {
            names[i] = CodeRules.permission(String.valueOf(given.get(i)));
            if (names[i] == null) throw CodeScript.error("\"" + given.get(i) + "\" is not the name of a permission.");
        }
        return script.away(() -> host.ask(names));
    }

    private Object location(Context cx, Scriptable scope, Object[] args) {
        script.own("location");
        double asked = args.length == 0 ? 0 : args[0] instanceof Number ? ((Number) args[0]).doubleValue()
            : args[0] instanceof Scriptable ? seconds(new Object[]{ScriptableObject.getProperty((Scriptable) args[0], "seconds")}, 0) : 0;
        int seconds = asked > 0 ? (int) Math.ceil(Math.min(asked, CodeRules.SECONDS_MOST)) : CodeLocation.SECONDS;
        Location place = script.away(() -> CodeLocation.now(context, host, seconds));
        Scriptable result = cx.newObject(scope);
        ScriptableObject.putProperty(result, "lat", place.getLatitude());
        ScriptableObject.putProperty(result, "lon", place.getLongitude());
        ScriptableObject.putProperty(result, "accuracyM", place.hasAccuracy() ? Math.round(place.getAccuracy() * 10) / 10.0 : null);
        ScriptableObject.putProperty(result, "provider", place.getProvider());
        ScriptableObject.putProperty(result, "ageMs", (double) Math.max(0, (SystemClock.elapsedRealtimeNanos() - place.getElapsedRealtimeNanos()) / 1_000_000));
        return result;
    }

    private Object move(Context cx, Scriptable scope, Object[] args, boolean trash) {
        String name = trash ? "trash" : "restore";
        script.own(name);
        List<Uri> places = new ArrayList<>();
        for (Object each : list(args)) places.add(each instanceof Uri ? (Uri) each : Uri.parse(String.valueOf(each)));
        CodeTrash.Moved moved = script.away(() -> CodeTrash.move(context, host, places, trash));
        Scriptable result = cx.newObject(scope);
        ScriptableObject.putProperty(result, "done", cx.newArray(scope, moved.done.toArray()));
        ScriptableObject.putProperty(result, "left", cx.newArray(scope, moved.left.toArray()));
        ScriptableObject.putProperty(result, "asked", moved.asked);
        return result;
    }

    /** One value, several, or a list of either world, as plain Java values. */
    private static List<Object> list(Object[] args) {
        List<Object> all = new ArrayList<>();
        for (Object arg : args) {
            Object value = arg instanceof Wrapper ? ((Wrapper) arg).unwrap() : arg;
            if (value == null || Undefined.isUndefined(value)) continue;
            if (value instanceof List) all.addAll(list(((List<?>) value).toArray()));
            else if (value.getClass().isArray()) for (int i = 0; i < Array.getLength(value); i++) all.addAll(list(new Object[]{Array.get(value, i)}));
            else all.add(value);
        }
        return all;
    }

    private static double seconds(Object[] args, int at) {
        Object value = args.length > at ? args[at] : null;
        return value == Scriptable.NOT_FOUND ? 0 : number(value, 0);
    }

    private static double number(Object value, double otherwise) {
        if (value == null || Undefined.isUndefined(value)) return otherwise;
        double number = ScriptRuntime.toNumber(value);
        return Double.isNaN(number) ? otherwise : number;
    }
}
