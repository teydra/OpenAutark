// Owns: host checks of the person's line from the use bubble (owner 08.12.2026, exact holder 10.12.2026): it goes as one
// phoneUse.line {job, id, text} to the run the bubble showed – through the outbox's resend loop with the same id, never a
// task and never a chat line; `not_found` there is final; an entry of an older app still goes as its messages.send, and so does a line for a PC that answers "Unknown method."; the
// bubbles stack downward like a tiny chat (UseStack, the four cases of the owner's picture); and the passive read of exactly
// that run hears once that the person wrote (UseState). Never: a phone or a PC.
package com.teydralab.autark.android.phoneuse;

import com.teydralab.autark.android.relay.Json;
import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

public final class UseLineTest {
    private static int assertions;

    private static void check(boolean ok, String what) {
        assertions++;
        if (!ok) throw new AssertionError(what);
    }

    public static void main(String[] args) throws Exception {
        send();
        gone();
        legacy();
        olderPc();
        stack();
        heard();
        asked();
        System.out.println(assertions + " use-bubble line assertions passed.");
    }

    private static void send() throws Exception {
        File root = Files.createTempDirectory("line").toFile();
        String here = "http://127.0.0.1:47920";
        Outbox.Entry saved = new Outbox(root).putLine(here, "run_a", "ch_agent_a", "take the second link", 5L);
        Outbox restarted = new Outbox(root); // a dead link and a restarted service lose nothing
        check(restarted.entries().get(0).clientId.equals(saved.clientId) && "run_a".equals(restarted.entries().get(0).fields.get("job")), "the line survives a restart with its holder and its id");
        check(restarted.round((method, params) -> { throw new Outbox.Waiting(); }, here).waiting && restarted.size() == 1, "an unsent line waits");
        List<String> calls = new ArrayList<>();
        List<Object> ids = new ArrayList<>();
        // The PC took the first one but its answer was lost: the line waits again and goes once more, with the same id.
        Outbox.Round lost = restarted.round((method, params) -> {
            calls.add(method);
            ids.add(params.get("id"));
            throw new Outbox.Waiting();
        }, here);
        check(lost.waiting && restarted.size() == 1, "a lost answer leaves the line waiting");
        Outbox.Round round = new Outbox(root).round((method, params) -> {
            calls.add(method);
            ids.add(params.get("id"));
            check(params.keySet().equals(new java.util.TreeSet<>(List.of("job", "id", "text"))) && !params.containsKey("conversationId"), "exactly {job, id, text}, no chat");
            check("run_a".equals(params.get("job")), "to the run the bubble showed");
            check("take the second link".equals(params.get("text")), "their words");
            return Json.map("ok", true, "input", "in_1");
        }, here);
        check(calls.equals(List.of("phoneUse.line", "phoneUse.line")), "only phoneUse.line, never messages.send or a task: " + calls);
        check(ids.equals(List.of(saved.clientId, saved.clientId)), "a resend carries the same id: the PC delivers once");
        check(round.sent.size() == 1 && "line".equals(round.sent.get(0).kind) && new Outbox(root).isEmpty(), "delivered and gone");
        Map<String, Object> hold = BubbleChat.holdLine("run_a", "  words \n", "cid");
        check("words".equals(hold.get("text")) && "cid".equals(hold.get("id")) && "run_a".equals(hold.get("job")), "the text goes trimmed");
        check(((String) BubbleChat.holdLine("run_a", "x".repeat(42_442), "id").get("text")).length() == 42_442, "a long dictated line goes whole (12.12.2026): the PC's one limit decides, not a cut here");
        check("To: Agent A".equals(BubbleChat.destination(false, "Agent A")) && "An: Agent A".equals(BubbleChat.destination(true, "Agent A")), "the empty field names who reads");
        Map<String, Object> longest = BubbleChat.line("ch_a", "x".repeat(200_000), "id");
        check(((String) longest.get("body")).length() == 200_000, "the words go whole: a PC that takes less refuses, and the words come back into the field");
    }

    /** The wire as TodoButton.wire builds it: a refused code is final only where Outbox.forGood(method, code) says so. */
    private static Outbox.Wire answering(String code, List<String> calls) {
        return (method, params) -> {
            calls.add(method);
            if (Outbox.forGood(method, code)) throw new Outbox.Refused("That run no longer has the phone.");
            throw new Outbox.Waiting();
        };
    }

    private static void gone() throws Exception {
        String here = "http://127.0.0.1:47920";
        File root = Files.createTempDirectory("line-gone").toFile();
        Outbox outbox = new Outbox(root);
        outbox.putLine(here, "run_a", "ch_agent_a", "too late", 5L);
        List<String> calls = new ArrayList<>();
        Outbox.Round round = outbox.round(answering("not_found", calls), here);
        check(calls.equals(List.of("phoneUse.line")) && !round.waiting && round.refused.size() == 1 && outbox.isEmpty(), "not_found on phoneUse.line is final: the entry leaves");
        check("line".equals(round.refused.get(0).kind) && "too late".equals(round.refused.get(0).text) && round.why.get(0).contains("no longer"), "listed as refused with its words and why (the bubble returns them)");
        check(Outbox.forGood("phoneUse.line", "bad_request") && Outbox.forGood("phoneUse.line", "forbidden"), "bad_request and forbidden stay final");
        for (String code : new String[] { "rate_limited", "conflict", "unavailable", null }) check(!Outbox.forGood("phoneUse.line", code), "other codes wait: " + code);
        check(!Outbox.forGood("messages.send", "not_found") && !Outbox.forGood("tasks.addLine", "not_found") && !Outbox.forGood("files.uploadChunk", "not_found") && !Outbox.forGood("not_found"), "not_found is final nowhere else");
        // Not final: the same line waits for its next round.
        outbox.putLine(here, "run_a", "ch_agent_a", "wait", 6L);
        round = outbox.round(answering("unavailable", calls), here);
        check(round.waiting && round.refused.isEmpty() && outbox.size() == 1, "a passing refusal waits");
        // The wire's own rule: not_found for another method still waits (a chat line of an older app, a task).
        Outbox other = new Outbox(Files.createTempDirectory("line-other").toFile());
        other.put(here, "a task", List.of(), 1);
        round = other.round(answering("not_found", calls), here);
        check(round.waiting && round.refused.isEmpty() && other.size() == 1, "not_found on tasks.addLine still waits");
    }

    /** An entry written by an older app (fields {chat}) is still readable and still goes as the messages.send it was written for. */
    private static void legacy() throws Exception {
        String here = "http://127.0.0.1:47920";
        File root = Files.createTempDirectory("line-legacy").toFile();
        File dir = new File(root, "e1-legacy");
        check(dir.mkdirs(), "a folder");
        Files.write(new File(dir, "entry.json").toPath(), Json.write(Json.map("place", here, "clientId", "cid-old", "text", "old words", "at", 1,
                "files", new ArrayList<>(), "kind", "line", "fields", Json.map("chat", "ch_agent_a"))).getBytes(java.nio.charset.StandardCharsets.UTF_8));
        File neither = new File(root, "e2-neither");
        check(neither.mkdirs(), "a folder");
        Files.write(new File(neither, "entry.json").toPath(), Json.write(Json.map("place", here, "clientId", "cid-none", "text", "x", "at", 2,
                "files", new ArrayList<>(), "kind", "line", "fields", Json.map("other", "x"))).getBytes(java.nio.charset.StandardCharsets.UTF_8));
        Outbox outbox = new Outbox(root);
        check(outbox.size() == 1 && "ch_agent_a".equals(outbox.entries().get(0).fields.get("chat")), "the chat entry is readable; one with neither chat nor job is no entry");
        List<String> calls = new ArrayList<>();
        Outbox.Round round = outbox.round((method, params) -> {
            calls.add(method);
            check("ch_agent_a".equals(params.get("conversationId")) && "old words".equals(params.get("body")) && "bubble:cid-old".equals(params.get("clientId")) && "phone".equals(params.get("via")), "as before");
            return Json.map();
        }, here);
        check(calls.equals(List.of("messages.send")) && round.sent.size() == 1 && outbox.isEmpty(), "an older app's line goes as messages.send");
    }

    /** 3.4.13: a typed line is one phoneUse.line for its run; a PC from before it ("Unknown method.") gets the same words as the messages.send into `chat`. */
    private static void olderPc() throws Exception {
        final class Pc implements Outbox.Wire {
            final String lineAnswer;
            final List<String> calls = new ArrayList<>();
            final List<Object> chats = new ArrayList<>();
            Pc(String lineAnswer) { this.lineAnswer = lineAnswer; }
            @Override public Object call(String method, Map<String, Object> params) throws Outbox.Waiting, Outbox.Refused {
                calls.add(method);
                if (method.equals("phoneUse.line") && lineAnswer != null) throw new Outbox.Refused(lineAnswer);
                if (method.equals("messages.send")) chats.add(params.get("conversationId"));
                return null;
            }
        }
        String here = "http://127.0.0.1:47920";
        Outbox outbox = new Outbox(Files.createTempDirectory("line-older").toFile());
        outbox.putLine(here, "run_1", "ch_1to1", "hello", 1);
        Pc current = new Pc(null);
        check(outbox.round(current, here).sent.size() == 1 && current.calls.equals(List.of("phoneUse.line")), "a new PC gets one phoneUse.line and no chat line: " + current.calls);
        outbox.putLine(here, "run_1", "ch_1to1", "hello", 2);
        Pc older = new Pc("Unknown method.");
        Outbox.Round viaChat = outbox.round(older, here);
        check(older.calls.equals(List.of("phoneUse.line", "messages.send")) && older.chats.equals(List.of("ch_1to1")) && viaChat.sent.size() == 1 && outbox.isEmpty(), "an older PC: the line goes into the 1:1 chat instead: " + older.calls);
        outbox.putLine(here, "run_1", "ch_1to1", "hello", 3);
        Pc finished = new Pc("The AI that was using the phone is finished, so the line did not go to it.");
        Outbox.Round refused = outbox.round(finished, here);
        check(finished.calls.equals(List.of("phoneUse.line")) && refused.refused.size() == 1 && outbox.isEmpty(), "a run that is finished is final: no chat line, the bubble says not sent: " + finished.calls);
        outbox.putLine(here, "run_1", null, "hello", 4);
        Pc noChat = new Pc("Unknown method.");
        check(outbox.round(noChat, here).refused.size() == 1 && noChat.calls.equals(List.of("phoneUse.line")), "an older PC without a known 1:1: refused, not lost silently");
    }

    private static String shown(UseStack stack) {
        StringBuilder out = new StringBuilder();
        for (UseStack.Bubble one : stack.bubbles()) {
            out.append('[').append(one.field() ? "field" : (one.mine ? "me: " : "ai: ") + one.text).append(one.asks ? " ?" : "").append(']');
        }
        return out.toString();
    }

    private static void stack() {
        UseStack stack = new UseStack();
        stack.ai("Opening the link", false);
        check(stack.empty(), "before the person writes the pill shows the AI's line as always");

        stack.type(null, false); // the pill only said who has the phone
        check("[field]".equals(shown(stack)), "the field stands where the AI's text stands");
        stack.ai("Which link?", true);
        check("[field][ai: Which link? ?]".equals(shown(stack)), "an AI ask arriving while they type comes below");
        stack.sent("the second one");
        stack.answered(true);
        check("[me: the second one][ai: Which link?]".equals(shown(stack)), "answered by writing, the question's words stay");

        stack.clear();
        stack.type("Opening the first link", false);
        check("[ai: Opening the first link][field]".equals(shown(stack)), "the AI's line was there first: the field comes below");
        stack.sent("take the second");
        check("[ai: Opening the first link][me: take the second]".equals(shown(stack)), "their line stands under it");
        stack.ai("Taking the second", false);
        check("[ai: Opening the first link][me: take the second][ai: Taking the second]".equals(shown(stack)), "the AI's next line comes below theirs");
        stack.ai("Done with the link", false);
        check("[ai: Opening the first link][me: take the second][ai: Done with the link]".equals(shown(stack)), "a newer line replaces the AI's newest");
        stack.ai("Send it?", true);
        stack.ai("still here", false);
        check(shown(stack).endsWith("[ai: Send it? ?]"), "an open question stays until it is answered");
        stack.type(null, false);
        check(stack.bubbles().size() == UseStack.MAX && stack.typing() && shown(stack).endsWith("[field]"), "a short stack, the oldest goes");
        stack.answered(false);
        stack.closed();
        check("[me: take the second]".equals(shown(stack)), "closed with nothing sent: the field goes");
        stack.clear();
        stack.type("Opening", false);
        stack.closed();
        check(stack.empty(), "without anything of theirs the pill is as before");
        stack.type("Opening the first link", false);
        stack.sent("take the second");
        stack.ai("Taking the second", false);
        stack.unsent("take the second");
        check(stack.empty(), "a line that did not go out leaves the stack (its words go back into the field)");
        stack.type("Opening the first link", false);
        stack.sent("one");
        stack.type(null, false);
        stack.sent("two");
        stack.unsent("two");
        check("[ai: Opening the first link][me: one]".equals(shown(stack)), "only the line that did not go out goes");
    }

    private static void asked() {
        check(Json.map("wrote", true).equals(SayChoices.reply(null)), "an open question ended by a typed line says `wrote` and carries none of the words");
        check(Json.map("answer", "yes").equals(SayChoices.reply(SayChoices.YES)), "a tap stays an answer");
        check(Json.map("answer", "Later").equals(SayChoices.reply("Later")), "a tapped label answers itself");
    }

    private static void heard() {
        Object pc = new Object();
        UseState state = new UseState();
        UseState.Run first = new UseState.Run(pc, "run_a");
        check(state.step(first) == null, "the agent's step");
        state.present(first, same -> { });
        check(!state.takeWrote(new UseState.Run(pc, "run_a")), "nothing written yet");
        state.wrote(first);
        check(!state.takeWrote(new UseState.Run(pc, "run_b")), "another job's wait goes on");
        check(!state.takeWrote(new UseState.Run(new Object(), "run_a")), "the same job id on another link is another run");
        check(state.takeWrote(new UseState.Run(pc, "run_a")), "the holder's wait hears it");
        check(!state.takeWrote(new UseState.Run(pc, "run_a")), "once");
        state.wrote(first);
        state.step(new UseState.Run(pc, "run_a"));
        check(!state.takeWrote(new UseState.Run(pc, "run_a")), "a later step of theirs is past it: no later wait ends for it");
        // The line was for A; B holds the bubble by the time a waiting line is taken: only A hears it, B never.
        UseState.Run a = new UseState.Run(pc, "run_a");
        UseState.Run b = new UseState.Run(pc, "run_b");
        state.step(b);
        state.present(b, same -> { });
        state.wrote(a);
        check(!state.takeWrote(b), "the run that holds the bubble now is not the one the line was for");
        check(state.takeWrote(a) && !state.takeWrote(a), "the line's own run hears it, once");
        state.wrote(a);
        state.wrote(b);
        check(state.takeWrote(a) && state.takeWrote(b), "two lines for two runs are heard by each");
    }
}
