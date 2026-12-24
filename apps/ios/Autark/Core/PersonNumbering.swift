// How this person gets a number (My ID), as the desktop's runtime/person/number.ts. `take` = "I take this number", `have` = "I have it, I am
// set up"; it is shown after the second yes, and `have` is said again on every new connection, because by it other devices find this one.
// - A no: somebody else has this number. A new root and again, five times at most; that is counted on the disk, so an app that is ended in
//   the middle neither counts anew nor makes a second one.
// - No connection, a busy or a resting server, a lost answer: neither yes nor no. The same question is asked again later.
// Owns: these steps and what they wait for. Never: the connection (PersonMeeting), anything on a screen, the number in a log.
import Foundation

/// What the number needs of the Speaker.
protocol PersonNumbered: AnyObject {
    func proof() throws -> PersonProof?
    func begin(another: Bool) throws
}
extension PersonSpeaker: PersonNumbered {}

struct PersonNumbering {
    enum Command: String { case take, have }
    enum Why: String { case offline, soon }

    enum Took: Equatable {
        /// The server knows this device under the number.
        case have
        /// A new root and key, so the connection has to begin anew.
        case other
        case wait(Why, Int64)
    }

    static let most = 5
    /// Something failed here, or the server named no time.
    static let later = Took.wait(.soon, laterMs)
    private static let day: Int64 = 86_400_000
    private static let laterMs: Int64 = 30_000
    private static let offlineMs: Int64 = 5_000
    private static let longestMs: Int64 = 3_600_000
    private static let longest = Took.wait(.soon, longestMs)

    let look: () throws -> PersonLook
    let speaker: PersonNumbered
    let notes: PersonNotes
    let clock: () -> Int64
    /// nil: no answer came.
    let ask: (Command, PersonProof, @escaping (PersonAnswer?) -> Void) -> Void

    /// One round on a connection that stands. nil: this device is in no My ID, so there is nothing to ask.
    func round(_ done: @escaping (Took?) -> Void) {
        do { try first(done) } catch { done(PersonNumbering.later) } // the record cannot be read right now, or this device is not in any more
    }

    private func first(_ done: @escaping (Took?) -> Void) throws {
        let now = try look()
        guard let person = try speaker.proof(), let root = now.root, let me = now.me, let list = now.list else { done(nil); return }
        let kept = notes.read()
        if kept.number == root || list.standing.first != me { have(root, person, done); return }
        let count = kept.taken.map { abs(clock() - $0.at) < PersonNumbering.day ? $0.count : 0 } ?? 0
        if count >= PersonNumbering.most { done(PersonNumbering.longest); return }
        ask(.take, person) { answer in
            switch Said(answer) {
            case .wait(let took): done(took)
            case .yes: self.have(root, person, done)
            case .no: done(self.belongsToAnother(count + 1, alone: list.entries.count == 1))
            }
        }
    }

    private func have(_ root: PersonKey, _ person: PersonProof, _ done: @escaping (Took?) -> Void) {
        ask(.have, person) { answer in
            switch Said(answer) {
            case .wait(let took): done(took)
            case .no: done(PersonNumbering.longest)
            case .yes:
                self.notes.change { kept in
                    kept.number = root
                    kept.taken = nil
                }
                done(.have)
            }
        }
    }

    /// Another device is in: its My ID is not thrown away. And nothing is begun anew that could not be counted before.
    private func belongsToAnother(_ count: Int, alone: Bool) -> Took {
        guard notes.change({ $0.taken = PersonNotes.Taken(count: count, at: clock()) }) else { return PersonNumbering.later }
        if count >= PersonNumbering.most || !alone { return PersonNumbering.longest }
        do { try speaker.begin(another: true) } catch { return PersonNumbering.later }
        return .other
    }

    private enum Said {
        case yes, no, wait(Took)

        init(_ answer: PersonAnswer?) {
            guard let answer = answer else { self = .wait(.wait(.offline, offlineMs)); return }
            if let yes = answer.yes { self = yes ? .yes : .no; return }
            let asked = (answer.wait ?? 0) * 1_000
            let ms = min(Double(longestMs), max(1_000, asked == 0 ? Double(laterMs) : asked))
            self = .wait(.wait(.soon, Int64(ms)))
        }
    }
}
