// Owns: host checks of the person's line from the use bubble (owner 08.12.2026): it goes as one messages.send into the
// 1:1 the step named, marked via 'phone', through the outbox's resend loop and never as a task; the bubbles stack
// downward like a tiny chat (UseStack, the four cases of the owner's picture); and the agent's passive read hears once that
// the person wrote (UseState). Never: a phone or a PC.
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
        stack();
        heard();
        asked();
        System.out.println(assertions + " use-bubble line assertions passed.");
    }

    private static void send() throws Exception {
        File root = Files.createTempDirectory("line").toFile();
        String here = "http://127.0.0.1:47920";
        Outbox.Entry saved = new Outbox(root).putLine(here, "ch_agent_a", "take the second link", 5L);
        Outbox restarted = new Outbox(root); // a dead link and a restarted service lose nothing
        check(restarted.round((method, params) -> { throw new Outbox.Waiting(); }, here).waiting && restarted.size() == 1, "an unsent line waits");
        List<String> calls = new ArrayList<>();
        Outbox.Round round = restarted.round((method, params) -> {
            calls.add(method);
            check("ch_agent_a".equals(params.get("conversationId")), "into the step's 1:1");
            check("take the second link".equals(params.get("body")) && "phone".equals(params.get("via")), "their words, from the phone");
            check(("bubble:" + saved.clientId).equals(params.get("clientId")), "a resend makes nothing twice");
            return Json.map();
        }, here);
        check(calls.size() == 1 && "messages.send".equals(calls.get(0)), "one message, no task");
        check(round.sent.size() == 1 && "line".equals(round.sent.get(0).kind) && restarted.isEmpty(), "delivered and gone");
        check("To: Agent A".equals(BubbleChat.destination(false, "Agent A")) && "An: Agent A".equals(BubbleChat.destination(true, "Agent A")), "the empty field names who reads");
        Map<String, Object> longest = BubbleChat.line("ch_a", "x".repeat(200_000), "id");
        check(((String) longest.get("body")).length() < 200_000, "never more than a send takes");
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
        state.wrote();
        check(!state.takeWrote(new UseState.Run(pc, "run_b")), "another job's wait goes on");
        check(state.takeWrote(new UseState.Run(pc, "run_a")), "the holder's wait hears it");
        check(!state.takeWrote(new UseState.Run(pc, "run_a")), "once");
        state.wrote();
        state.step(new UseState.Run(pc, "run_a"));
        check(!state.takeWrote(new UseState.Run(pc, "run_a")), "a later step of theirs is past it: no later wait ends for it");
    }
}
