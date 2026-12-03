// Owns: the one line the bubble says when the link to every device of the company ends during its call (Konrad 03.12.2026, S9: the
// bubble said "Die Verbindung zu Autark ist weg – Anruf beendet" – a claim about the call it cannot know). The bubble can no longer
// listen (its lines cannot go out), but what became of the call on the PC is unknown until the link is back: the line says "Verbindung
// verloren", says the bubble stopped listening, and says the PC's state is unknown – never "Anruf beendet". The call's end
// (calls.end, endedAt) belongs to the PC. Pure Java, so a host test pins it; BubbleCall.closed() says it.
// Never: ends a call, writes an end of its own, or claims what the PC did with the call.
package com.teydralab.autark.android.phoneuse;

final class CallLost {
    private CallLost() {}

    static String line(boolean german) {
        return german
                ? "Verbindung verloren – die Bubble hört nicht mehr zu. Ob der Anruf am PC noch läuft, ist unbekannt."
                : "Connection lost – the bubble no longer listens. Whether the call still runs on the PC is unknown.";
    }
}
