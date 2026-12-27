// Owns: what an agent's code brings back, as JSON text: values of the script as JSON.stringify writes them, and Java's own values
// in the nearest form JSON has (a list, a map, a Bundle, a date, bytes as base64; anything else as its own text).
// Never: a value the app cannot read again (no NaN, no nesting past what its parser takes, no circle), or more text than an answer
// can hold: it stops there, and the app cuts.
package com.teydralab.autark.android.code;

import android.os.BaseBundle;
import com.teydralab.autark.android.relay.Json;
import java.lang.reflect.Array;
import java.math.BigInteger;
import java.time.Instant;
import java.util.Base64;
import java.util.Collection;
import java.util.Collections;
import java.util.Date;
import java.util.IdentityHashMap;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;
import org.mozilla.javascript.Callable;
import org.mozilla.javascript.Context;
import org.mozilla.javascript.Function;
import org.mozilla.javascript.NativeArray;
import org.mozilla.javascript.Scriptable;
import org.mozilla.javascript.ScriptableObject;
import org.mozilla.javascript.Undefined;
import org.mozilla.javascript.Wrapper;
import org.mozilla.javascript.typedarrays.NativeTypedArrayView;

final class CodeJson {
    private static final int MOST = CodeWire.RESULT_BYTES + 1, DEEP = 24;

    /** More than an answer can hold is written already. */
    private static final class Enough extends RuntimeException {
        Enough() { super(null, null, false, false); }
    }

    private final Context cx;
    private final Scriptable scope;
    private final StringBuilder out = new StringBuilder();
    private final Set<Object> open = Collections.newSetFromMap(new IdentityHashMap<>());

    private CodeJson(Context cx, Scriptable scope) { this.cx = cx; this.scope = scope; }

    static String of(Context cx, Scriptable scope, Object value) {
        CodeJson json = new CodeJson(cx, scope);
        try { json.value(value, 0, true); } catch (Enough cut) { /* the app sees by its length that it is cut */ }
        return json.out.toString();
    }

    /** A value as a line of the log: text as it is, everything else as JSON. */
    static String shown(Context cx, Scriptable scope, Object value) {
        Object plain = value instanceof Wrapper ? ((Wrapper) value).unwrap() : value;
        if (plain instanceof CharSequence) return plain.toString();
        if (Undefined.isUndefined(value)) return "undefined";
        String json = of(cx, scope, value);
        return json.startsWith("\"") && json.length() < MOST ? String.valueOf(Json.parse(json)) : json;
    }

    /** A number as JSON writes it: 5, not 5.0. */
    static String number(double number) {
        if (Double.isNaN(number) || Double.isInfinite(number)) return "null";
        return number == Math.rint(number) && Math.abs(number) < 1L << 53 ? Long.toString((long) number) : Double.toString(number);
    }

    private void write(String text) {
        out.append(text);
        if (out.length() >= MOST) throw new Enough();
    }

    private void text(String text) { write(Json.write(text.length() > MOST ? text.substring(0, MOST) : text)); }

    private void value(Object value, int depth, boolean own) {
        if (value == null || Undefined.isUndefined(value) || value == Scriptable.NOT_FOUND) write("null");
        else if (value instanceof Wrapper) java(((Wrapper) value).unwrap(), depth);
        else if (!(value instanceof Scriptable)) java(value, depth);
        else if (value instanceof Callable) write("null");
        else within(value, depth, () -> script((Scriptable) value, depth, own));
    }

    /** Goes one level down, unless this very object is open above or the app's parser would not follow. */
    private void within(Object object, int depth, Runnable write) {
        if (depth >= DEEP) { text("[nested too deep]"); return; }
        if (!open.add(object)) { text("[circular]"); return; }
        try { write.run(); } finally { open.remove(object); }
    }

    private void script(Scriptable object, int depth, boolean own) {
        Object json = own ? ScriptableObject.getProperty(object, "toJSON") : null;
        if (json instanceof Function) { value(((Function) json).call(cx, scope, object, new Object[]{""}), depth + 1, false); return; }
        String kind = object.getClassName();
        if ("Error".equals(kind)) { text(Context.toString(object)); return; }
        if ("String".equals(kind) || "Number".equals(kind) || "Boolean".equals(kind) || "BigInt".equals(kind)) { value(object.getDefaultValue(null), depth + 1, false); return; }
        if (object instanceof NativeArray || object instanceof NativeTypedArrayView) {
            long length = object instanceof NativeArray ? ((NativeArray) object).getLength() : ((NativeTypedArrayView<?>) object).size();
            write("[");
            for (int i = 0; i < length; i++) {
                if (i > 0) write(",");
                value(ScriptableObject.getProperty(object, i), depth + 1, true);
            }
            write("]");
            return;
        }
        write("{");
        boolean more = false;
        for (Object id : object.getIds()) {
            Object member = id instanceof Number ? ScriptableObject.getProperty(object, ((Number) id).intValue()) : id instanceof String ? ScriptableObject.getProperty(object, (String) id) : null;
            if (member == null && !(id instanceof Number || id instanceof String) || Undefined.isUndefined(member) || member == Scriptable.NOT_FOUND
                || member instanceof Callable && !(member instanceof Wrapper)) continue;
            name(String.valueOf(id), more);
            more = true;
            value(member, depth + 1, true);
        }
        write("}");
    }

    private void name(String name, boolean more) {
        if (more) write(",");
        text(name);
        write(":");
    }

    private void java(Object value, int depth) {
        if (value == null || value == JSONObject.NULL) write("null");
        else if (value instanceof Scriptable) value(value, depth, true);
        else if (value instanceof CharSequence || value instanceof Character) text(value.toString());
        else if (value instanceof Boolean) write(value.toString());
        else if (value instanceof BigInteger && ((BigInteger) value).bitLength() > 53) text(value.toString());
        else if (value instanceof Long && Math.abs((Long) value) >= 1L << 53) write(value.toString());
        else if (value instanceof Number) write(number(value instanceof Float ? Double.parseDouble(value.toString()) : ((Number) value).doubleValue()));
        else if (value instanceof Date) text(Instant.ofEpochMilli(((Date) value).getTime()).toString());
        else if (value instanceof Enum) text(((Enum<?>) value).name());
        else if (value instanceof byte[]) text(Base64.getEncoder().encodeToString((byte[]) value));
        else if (value.getClass().isArray()) within(value, depth, () -> {
            write("[");
            for (int i = 0, length = Array.getLength(value); i < length; i++) {
                if (i > 0) write(",");
                value(Array.get(value, i), depth + 1, true);
            }
            write("]");
        });
        else if (value instanceof Collection || value instanceof JSONArray) within(value, depth, () -> {
            write("[");
            boolean more = false;
            if (value instanceof JSONArray) for (int i = 0; i < ((JSONArray) value).length(); i++) {
                if (i > 0) write(",");
                value(((JSONArray) value).opt(i), depth + 1, true);
            } else for (Object each : (Collection<?>) value) {
                if (more) write(",");
                more = true;
                value(each, depth + 1, true);
            }
            write("]");
        });
        else if (value instanceof Map || value instanceof BaseBundle || value instanceof JSONObject) within(value, depth, () -> {
            Iterator<?> names = value instanceof Map ? ((Map<?, ?>) value).keySet().iterator() : value instanceof JSONObject ? ((JSONObject) value).keys() : ((BaseBundle) value).keySet().iterator();
            write("{");
            for (boolean more = false; names.hasNext(); more = true) {
                Object name = names.next();
                name(String.valueOf(name), more);
                value(value instanceof Map ? ((Map<?, ?>) value).get(name) : value instanceof JSONObject ? ((JSONObject) value).opt((String) name) : held((BaseBundle) value, (String) name), depth + 1, true);
            }
            write("}");
        });
        else text(String.valueOf(value));
    }

    /** A Bundle can hold an object of another app's that this one cannot read. */
    @SuppressWarnings("deprecation")
    private static Object held(BaseBundle bundle, String name) {
        try { return bundle.get(name); } catch (RuntimeException unreadable) { return null; }
    }
}
