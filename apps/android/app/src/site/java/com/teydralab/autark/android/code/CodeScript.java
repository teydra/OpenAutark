// Owns: one run of an agent's code, from its text to its result as JSON: the script engine (Mozilla Rhino, interpreted, because
// Android runs no Java code made at run time), the thread the code has for itself, how it waits for Android's callbacks, and what
// its own mistakes look like to the agent who wrote it. One run per process.
// One lock makes the engine safe: whoever enters the engine holds it, so a callback on another thread waits until the code itself
// waits. autark.until, sleep and every question to the person leave the engine first (away) and come back after.
// Never: a limit of time (the app ends the process, CodeRun), or a word of the code in Android's log.
package com.teydralab.autark.android.code;

import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.lang.reflect.Proxy;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.mozilla.javascript.Callable;
import org.mozilla.javascript.Context;
import org.mozilla.javascript.ContextFactory;
import org.mozilla.javascript.EvaluatorException;
import org.mozilla.javascript.Function;
import org.mozilla.javascript.JavaScriptException;
import org.mozilla.javascript.LambdaFunction;
import org.mozilla.javascript.NativePromise;
import org.mozilla.javascript.RhinoException;
import org.mozilla.javascript.ScriptRuntime;
import org.mozilla.javascript.Scriptable;
import org.mozilla.javascript.ScriptableObject;
import org.mozilla.javascript.SerializableCallable;
import org.mozilla.javascript.Undefined;
import org.mozilla.javascript.WrappedException;
import org.mozilla.javascript.Wrapper;

final class CodeScript {
    /** The code's own name in an error's position. Its first line is line 1. */
    private static final String NAME = "code";
    private static final Pattern PLACE = Pattern.compile("\\b" + NAME + ":(\\d+)"), NEWER = Pattern.compile("\\b(async|await|class|import)\\b|\\.\\.\\.");

    /** Something went wrong outside the engine; the code gets it as an error of its own once it is back inside. */
    static final class Problem extends RuntimeException {
        Problem(String message) { super(message, null, false, false); }
    }

    /** What the agent hears of a failure. */
    static final class Told {
        final String message;
        final int line;

        Told(String message, int line) { this.message = message; this.line = line; }
    }

    /** Ends Looper.loop(), which has no other way out that leaves the looper usable. */
    private static final class Leave extends RuntimeException {
        Leave() { super(null, null, false, false); }
    }

    /** One thing the code waits for. */
    private final class Wait {
        private boolean over, bad;
        private Object value;

        void end(Object with, boolean wrong) {
            if (over) return;
            over = true;
            bad = wrong;
            value = with;
            handler.post(leave);
        }
    }

    private final class Engine extends ContextFactory {
        @Override protected Context makeContext() {
            Context cx = super.makeContext();
            cx.setLanguageVersion(Context.VERSION_ES6);
            cx.setInterpretedMode(true);
            cx.setMaximumInterpreterStackDepth(4000);
            cx.setClassShutter(guard);
            cx.setWrapFactory(guard);
            cx.setTrackUnhandledPromiseRejections(true);
            return cx;
        }

        @Override protected boolean hasFeature(Context cx, int feature) {
            if (feature == Context.FEATURE_ENABLE_JAVA_MAP_ACCESS) return true;
            return feature != Context.FEATURE_E4X && super.hasFeature(cx, feature);
        }

        @Override protected void onContextCreated(Context cx) { lock.lock(); super.onContextCreated(cx); }
        @Override protected void onContextReleased(Context cx) {
            if (closing) return;
            // A promise settled straight from a callback of Android's: what waits for it runs now, in the context it was settled in.
            if (cx != main && !over && !ScriptRuntime.hasTopCall(cx)) {
                closing = true;
                enterContext(cx);
                try { ScriptRuntime.doTopCall((c, s, self, args) -> Undefined.instance, cx, scope, scope, ScriptRuntime.emptyArgs, false); }
                finally { Context.exit(); closing = false; }
            }
            super.onContextReleased(cx);
            lock.unlock();
        }

        /** A callback of Android's begins here. What goes wrong in it goes to the code that waits, not to Android, which would end the process. */
        @Override protected Object doTopCall(Callable callable, Context cx, Scriptable within, Scriptable self, Object[] args) {
            if (cx == main) return super.doTopCall(callable, cx, within, self, args);
            if (over) return Undefined.instance;
            try {
                List<?> items = oneByOne(self, args);
                Callable called = items == null ? callable : (c, s, me, all) -> {
                    for (Object item : items) callable.call(c, s, me, new Object[]{guard.received(c, scope, item)});
                    return Undefined.instance;
                };
                Object result = super.doTopCall(called, cx, within, self, args);
                cx.processMicrotasks();
                return result;
            } catch (Throwable wrong) {
                fail(wrong);
                return Undefined.instance;
            }
        }
    }

    private final CodeWire.Host host;
    private final CodeContext context;
    private final CodeGuard guard;
    private final Engine engine = new Engine();
    private final ReentrantLock lock = new ReentrantLock();
    private final Thread thread = Thread.currentThread();
    private final Handler handler;
    private final Runnable leave = () -> { throw new Leave(); };
    private Scriptable scope;
    private volatile Context main;
    private volatile boolean over;
    private Throwable failure;
    private boolean closing;
    private int waits;

    /** On the code's own thread, which has a looper. */
    CodeScript(android.content.Context app, CodeContext context, CodeWire.Host host) {
        this.host = host;
        this.context = context;
        handler = new Handler(Looper.myLooper());
        guard = new CodeGuard(app, context, new CodeAdapters(this), this);
        engine.initApplicationClassLoader(CodeScript.class.getClassLoader());
        ContextFactory.initGlobal(engine);
    }

    // ---- The run

    /** Runs the code and tells the app what came of it. */
    void run(String code) {
        String[] result = {null};
        Told[] wrong = {null};
        engine.call(cx -> {
            main = cx;
            try {
                scope = cx.initStandardObjects();
                ScriptableObject.deleteProperty(scope, "JavaAdapter"); // makes Java code at run time, which no phone runs
                Callable whole = (c, s, self, args) -> CodeJson.of(c, scope, whole(c, code));
                result[0] = (String) ScriptRuntime.doTopCall(whole, cx, scope, scope, ScriptRuntime.emptyArgs, false);
            } catch (Throwable error) { wrong[0] = told(error); }
            over = true;
            if (wrong[0] == null) {
                if (failure != null) late("A callback failed", failure);
                for (Object value : cx.getUnhandledPromiseTracker().enumerate()) late("A promise failed and nothing handled it", refused(value));
            }
            return null;
        });
        if (wrong[0] == null) host.done(result[0]); else host.failed(wrong[0].message, wrong[0].line);
    }

    /** What went wrong beside a run that ended well: the agent finds it in the log. */
    private void late(String what, Throwable error) {
        Told told = told(error);
        host.log(what + (told.line > 0 ? ", line " + told.line : "") + ": " + told.message);
    }

    private Object whole(Context cx, String code) {
        ScriptableObject.putProperty(scope, "android", ScriptableObject.getProperty((Scriptable) ScriptableObject.getProperty(scope, "Packages"), "android"));
        CodeHelper helper = new CodeHelper(this, host, context);
        Scriptable autark = helper.make(cx, scope);
        Function body;
        try { body = cx.compileFunction(scope, "function(context, autark) {" + CodeWords.read(code) + "\n}", NAME, 1, null); }
        catch (EvaluatorException unread) {
            String hint = NEWER.matcher(code).find() ? " (This JavaScript has no async, await, class or import, and no ... in a call, in an arrow function's names or in a pattern of names; autark.until waits for a callback.)" : "";
            throw new EvaluatorException("SyntaxError: " + unread.details() + hint, unread.sourceName(), unread.lineNumber());
        }
        Object result = body.call(cx, scope, scope, new Object[]{Context.javaToJS(context, scope), autark});
        cx.processMicrotasks();
        return result instanceof NativePromise ? settled(cx, (NativePromise) result) : result;
    }

    /** The value a promise comes to; what it was refused with is thrown. */
    private Object settled(Context cx, NativePromise promise) {
        Wait wait = new Wait();
        Function then = (Function) ScriptableObject.getProperty(promise, "then");
        then.call(cx, scope, promise, new Object[]{
            function("", 1, (c, s, self, args) -> { wait.end(first(args), false); return Undefined.instance; }),
            function("", 1, (c, s, self, args) -> { wait.end(first(args), true); return Undefined.instance; })});
        pump(cx, wait, 0);
        if (wait.bad) throw refused(wait.value);
        return wait.value;
    }

    /** What a promise was refused with, as the error it would have been; its place stands in the error itself. */
    private static JavaScriptException refused(Object value) {
        Object stack = value instanceof Scriptable ? ScriptableObject.getProperty((Scriptable) value, "stack") : null;
        Matcher place = PLACE.matcher(stack instanceof CharSequence ? (CharSequence) stack : "");
        return new JavaScriptException(value, NAME, place.find() ? Integer.parseInt(place.group(1)) : 0);
    }

    // ---- Waiting

    /** Calls begin(done) and waits until done(value) was called, from any callback; 0 seconds: as long as the run may last. */
    Object until(Context cx, Function begin, double seconds) {
        own("until");
        Wait wait = new Wait();
        begin.call(cx, scope, scope, new Object[]{function("done", 1, (c, s, self, args) -> { wait.end(first(args), false); return Undefined.instance; })});
        pump(cx, wait, seconds > 0 ? Math.round(seconds * 1000) : 0);
        if (!wait.over) throw error("Nothing came within " + CodeJson.number(seconds) + " seconds.");
        return wait.value;
    }

    void sleep(Context cx, long ms) {
        own("sleep");
        pump(cx, new Wait(), Math.max(1, ms));
    }

    /** Leaves the engine and lets this thread's callbacks run until the wait is over, a callback failed or the time is up (0: none). */
    private void pump(Context cx, Wait wait, long ms) {
        cx.processMicrotasks();
        long end = SystemClock.uptimeMillis() + ms;
        if (!wait.over && failure == null) {
            waits++;
            if (ms > 0) handler.postAtTime(leave, end);
            away(() -> {
                while (true) {
                    lock.lock(); // what a callback on another thread wrote
                    try { if (wait.over || failure != null || ms > 0 && SystemClock.uptimeMillis() >= end) return null; }
                    finally { lock.unlock(); }
                    try { Looper.loop(); return null; } // it returns only when the code ended its looper itself
                    catch (Leave again) { /* something came: look */ }
                }
            });
            // An outer wait may have been over meanwhile and its message spent in here.
            if (--waits > 0) handler.post(leave);
        }
        if (failure != null) {
            Throwable wrong = failure;
            failure = null;
            if (wrong instanceof Error) throw (Error) wrong;
            throw wrong instanceof RuntimeException ? (RuntimeException) wrong : new WrappedException(wrong);
        }
    }

    /** Does something outside the engine, so callbacks on other threads go on meanwhile. work touches nothing of the script. */
    <T> T away(Supplier<T> work) {
        Context cx = Context.getCurrentContext();
        int depth = 0;
        boolean last = closing;
        closing = false;
        for (; Context.getCurrentContext() != null; depth++) Context.exit();
        T result = null;
        Problem problem = null;
        try { result = work.get(); }
        catch (Problem told) { problem = told; }
        finally {
            lock.lock(); // a new context takes the lock by itself, one that comes back does not
            closing = last;
            engine.enterContext(cx);
            for (int i = 1; i < depth; i++) engine.enterContext();
        }
        if (problem != null) throw error(problem.getMessage());
        return result;
    }

    /** A Java call that itself waits, such as a latch: callbacks on other threads go on meanwhile, as they would in an app. */
    <T> T open(Supplier<T> call) {
        int held = lock.getHoldCount();
        for (int i = 0; i < held; i++) lock.unlock();
        try { return call.get(); }
        finally { for (int i = 0; i < held; i++) lock.lock(); }
    }

    /** Waiting and asking belong to the code's own thread; on another it would hold up Android itself. */
    void own(String name) {
        if (Thread.currentThread() != thread) throw error("autark." + name + " works only in the code itself, not in a callback on another thread.");
    }

    // ---- Callbacks

    /**
     * Newer Androids hand some callbacks a list by a second method of the same name, which an app need not write: Java's own version of
     * it calls the first method for each item (LocationListener.onLocationChanged since Android 12). A function stands for both methods,
     * so it gets the items the same way. The items, or null where the call is to go through as it is.
     */
    private static List<?> oneByOne(Scriptable self, Object[] args) {
        Object given = args.length == 1 && args[0] instanceof Wrapper ? ((Wrapper) args[0]).unwrap() : null;
        Object listener = self instanceof Wrapper ? ((Wrapper) self).unwrap() : null;
        if (!(given instanceof List) || listener == null || !Proxy.isProxyClass(listener.getClass())) return null;
        String name = null;
        Set<String> single = new HashSet<>();
        for (Class<?> type : listener.getClass().getInterfaces()) for (Method method : type.getMethods()) {
            if (method.getParameterCount() != 1) continue;
            if (!method.getParameterTypes()[0].isAssignableFrom(List.class)) { if (Modifier.isAbstract(method.getModifiers())) single.add(method.getName()); }
            else if (name == null && method.isDefault()) name = method.getName();
            else return null; // a list this interface asks for by itself
        }
        return single.contains(name) ? (List<?>) given : null;
    }

    /** Calls a method of the code's object from an adapter, if the object has it. */
    void invoke(Scriptable object, String name, Object... args) {
        engine.call(cx -> {
            if (over) return null;
            Object member = ScriptableObject.getProperty(object, name);
            if (!(member instanceof Function)) return null;
            Object[] given = new Object[args.length];
            try { for (int i = 0; i < args.length; i++) given[i] = guard.received(cx, scope, args[i]); }
            catch (RuntimeException wrong) { fail(wrong); return null; }
            return ((Function) member).call(cx, scope, object, given);
        });
    }

    /** Holds the lock: called inside the engine. */
    private void fail(Throwable wrong) {
        if (over || failure != null) return;
        failure = wrong;
        handler.post(leave);
    }

    // ---- Errors

    /** An error as the code itself would throw it: it can catch it, and it carries the line it was in. */
    static RuntimeException error(String message) { return ScriptRuntime.constructError("Error", message); }

    static LambdaFunction function(Scriptable scope, String name, int length, SerializableCallable body) { return new LambdaFunction(scope, name, length, body); }
    private LambdaFunction function(String name, int length, SerializableCallable body) { return function(scope, name, length, body); }

    private static Object first(Object[] args) { return args.length == 0 ? Undefined.instance : args[0]; }

    /** The process is about to end by an error nobody caught: the code's own failure before it says more. */
    Told last(Throwable uncaught) {
        Throwable known = failure;
        return told(known != null ? known : uncaught);
    }

    static Told told(Throwable error) {
        if (error instanceof StackOverflowError) return new Told("The code called itself too often (stack overflow).", 0);
        if (error instanceof OutOfMemoryError) return new Told("The code ran out of memory.", 0);
        if (!(error instanceof RhinoException)) return new Told(java(error), 0);
        RhinoException at = (RhinoException) error;
        int line = NAME.equals(at.sourceName()) ? at.lineNumber() : 0;
        Throwable cause = at instanceof WrappedException ? ((WrappedException) at).getWrappedException() : at instanceof JavaScriptException ? at.getCause() : null;
        if (cause instanceof RhinoException || cause instanceof StackOverflowError || cause instanceof OutOfMemoryError) {
            Told inner = told(cause);
            return new Told(inner.message, inner.line > 0 ? inner.line : line);
        }
        if (cause != null) return new Told(java(cause), line);
        String message = String.valueOf(at.details());
        return new Told(message.startsWith("Error: ") ? message.substring(7) : message, line);
    }

    /** A Java failure: its name says what kind it is. */
    private static String java(Throwable error) {
        if (error instanceof Problem) return error.getMessage();
        String message = error.getMessage(), name = error.getClass().getSimpleName();
        if (message == null || message.isEmpty()) return name;
        return name + ": " + message + (message.contains("EACCES") ? " (Autark's own files are closed to an agent's code; its own folder is context.getFilesDir().)" : "");
    }
}
