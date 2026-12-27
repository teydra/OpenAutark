// What it is: "Who joins this company?" over whatever is on screen, while a request with a Company ID waits for the answer (Pairing.whoJoins):
// one from the connect level, or one that "Add to this phone" started and no company here has a name for.
// Owns: which request asked, the answer to it, and the way back – from the field to the names, then the request ends.
// Never: names anybody by itself, or gives one request's answer to another.
import UIKit
import AutarkCore

extension AppModel {
    /// The request `run` needs a name; `note`: why the company did not take the one before.
    func askWho(_ run: Pairing?, note: String?) {
        guard let run = run else { return }
        // A link may open while the page is adding a company. Never replace the question on screen or
        // send an answer typed for the first company to the second one (including while a name is checked).
        if let current = asker, current.run !== run {
            if run === running { cancelPairing() }
            else if let tap = adding, tap.run === run {
                run.cancel()
                offerFailed(tap.key, CompanyOffers.notAdded)
            }
            return
        }
        let before = asker.flatMap { $0.run === run ? $0.said : nil }
        asker = (run, before)
        let german = Locale.preferredLanguages.first?.split(separator: "-").first == "de"
        let question = WhoJoins(accounts: companies.people, before: before, note: note, german: german)
        who = question
        if !question.note.isEmpty { UIAccessibility.post(notification: .announcement, argument: question.note) }
    }

    /// `fresh`: a new person there; else someone who is in the company already.
    func joinAs(_ name: String, fresh: Bool) {
        let name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard who != nil, WhoJoins.named(name), let run = asker?.run else { return }
        let said = Joiner(name: name, fresh: fresh)
        asker?.said = said
        who = nil
        run.joins(said)
    }

    func backFromWho() {
        guard var open = who else { return }
        if open.back() { who = open; return }
        guard let run = asker?.run else { who = nil; screen = .start; return } // a fixed level for a screenshot
        noWho(run)
        if run === running { backFromLevel(); return }
        guard let tap = adding, tap.run === run else { return }
        run.cancel()
        offerFailed(tap.key, "Cancelled.")
    }

    /// The request `run` is over: its question goes with it.
    func noWho(_ run: Pairing?) {
        guard let run = run, asker?.run === run else { return }
        asker = nil
        who = nil
    }
}
