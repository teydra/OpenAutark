// Das Bedienungshilfen-Recht (TCC „Accessibility“): ohne AXIsProcessTrusted() liefert AX keine Daten und
// CGEvent-Eingaben werden still verworfen. Der Helfer scheitert deshalb laut: eine Meldung im Protokollformat, an deren Code
// Autark das fehlende Recht erkennt. Fragen tut nur Autarks eigenes Fenster (main/mac-rights/rights.ts): Bis 22.12.2026 fragte hier
// jeder neue Helfer-Prozess macOS einmal, also nach jeder Pause wieder, auch wenn der Schalter schon an war.
// Besitzt: die Rechteprüfung. Nie: macOS nach dem Recht fragen oder Rechte vergeben.
//
// AUTARK_MAC_SKIP_TRUST=1 lässt Operationen trotz fehlendem Recht durch (nur für den Selbsttest: zeigt, ob CGEvent-Eingaben
// ohne Recht ankommen).

import ApplicationServices
import Foundation

public enum Permission {
    public static var skipCheck: Bool { ProcessInfo.processInfo.environment["AUTARK_MAC_SKIP_TRUST"] == "1" }

    public static var trusted: Bool { AXIsProcessTrusted() }

    /// Ohne den Namen der Liste in den Systemeinstellungen: macOS 27 hat ihn zweimal geändert, das Fenster kennt den richtigen.
    public static let missing = "macOS does not let Autark control this Mac yet. Autark shows the person which switch to turn on; "
        + "go on with work that needs no mouse or keyboard and try again once it is on. "
        + "If it already stands on there, it belongs to an older Autark and does not count: turning it off and on does not help, "
        + "the Turn on button in Autark's own window (also under Settings › General) renews it."

    /// Wirft `no_permission`, wenn das Recht fehlt.
    public static func require() throws {
        if skipCheck || AXIsProcessTrusted() { return }
        throw HelperError("no_permission", missing)
    }
}